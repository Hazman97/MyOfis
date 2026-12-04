<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ExternalLink, FileText, Play, RefreshCw, RotateCw, Settings, Square, X } from "lucide-vue-next";
import PageHeader from "../components/PageHeader.vue";
import { api, type ServicesListView } from "../api/http.ts";
import { isOwner } from "../me.ts";

const data = ref<ServicesListView | null>(null);
const loading = ref(true);
const error = ref("");
const notice = ref("");
const busyApp = ref<string | null>(null);
const confirmKey = ref<string | null>(null);
const prevRestarts = ref<Record<string, number>>({});
const climbedApps = ref<Record<string, boolean>>({});

// Log drawer state
const logApp = ref<string | null>(null);
const logStream = ref<"out" | "err">("out");
const logLines = ref<string[]>([]);
const logLoading = ref(false);

// Settings drawer state
const settingsOpen = ref(false);
const editAllow = ref<Record<string, boolean>>({});
const editUrls = ref<Record<string, string>>({});
const editLabels = ref<Record<string, string>>({});
const savingConfig = ref(false);

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const next = await api.services();
    const climbed: Record<string, boolean> = {};
    const nextPrev: Record<string, number> = { ...prevRestarts.value };
    for (const s of next.services) {
      const prev = prevRestarts.value[s.name];
      if (prev !== undefined && s.restarts > prev) climbed[s.name] = true;
      nextPrev[s.name] = s.restarts;
    }
    climbedApps.value = climbed;
    prevRestarts.value = nextPrev;
    data.value = next;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (isOwner.value) void load();
});

const allowedSet = computed(() => new Set(data.value?.config.allow ?? []));

function fmtMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtUptime(ms: number): string {
  if (!ms || ms <= 0) return "—";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function statusDot(status: string): string {
  if (status === "online") return "bg-accent shadow-[0_0_8px_rgba(16,185,129,0.5)]";
  if (status === "launching" || status === "stopping") return "bg-signal animate-pulse";
  return "bg-danger";
}

async function runAction(name: string, action: "start" | "stop" | "restart") {
  const key = `${name}:${action}`;
  if ((action === "stop" || action === "restart") && confirmKey.value !== key) {
    confirmKey.value = key;
    setTimeout(() => {
      if (confirmKey.value === key) confirmKey.value = null;
    }, 4500);
    return;
  }
  confirmKey.value = null;
  busyApp.value = name;
  error.value = "";
  notice.value = "";
  try {
    const res = await api.serviceAction(name, action);
    if (!res.ok) {
      error.value = res.error ?? `Failed to ${action} ${name}`;
    } else {
      notice.value = res.self_restart ? `Restarting ${name}…` : `${action} ${name}: OK`;
      await load();
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busyApp.value = null;
  }
}

async function openLogs(name: string, stream: "out" | "err" = "out") {
  logApp.value = name;
  logStream.value = stream;
  await fetchLogs();
}

async function fetchLogs() {
  if (!logApp.value) return;
  logLoading.value = true;
  try {
    const res = await api.serviceLogs(logApp.value, logStream.value, 200);
    logLines.value = res.lines;
  } catch (e) {
    logLines.value = [`Error: ${(e as Error).message}`];
  } finally {
    logLoading.value = false;
  }
}

function openSettings() {
  if (!data.value) return;
  const allow: Record<string, boolean> = {};
  const urls: Record<string, string> = {};
  const labels: Record<string, string> = {};
  for (const s of data.value.services) {
    allow[s.name] = data.value.config.allow.includes(s.name);
    urls[s.name] = data.value.config.urls[s.name] ?? "";
    labels[s.name] = data.value.config.labels[s.name] ?? "";
  }
  editAllow.value = allow;
  editUrls.value = urls;
  editLabels.value = labels;
  settingsOpen.value = true;
}

async function saveSettings() {
  savingConfig.value = true;
  error.value = "";
  try {
    const allow = Object.entries(editAllow.value).filter(([, v]) => v).map(([k]) => k);
    const urls = Object.fromEntries(Object.entries(editUrls.value).filter(([, v]) => v.trim()));
    const labels = Object.fromEntries(Object.entries(editLabels.value).filter(([, v]) => v.trim()));
    await api.updateServicesConfig({ allow, urls, labels });
    settingsOpen.value = false;
    await load();
    notice.value = "Settings saved.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    savingConfig.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader sign="System" title="Services (PM2)">
      <div class="flex items-center gap-2">
        <button v-if="isOwner && data" type="button" class="btn" @click="openSettings">
          <Settings :size="14" /> Settings
        </button>
        <button type="button" class="btn" :disabled="loading" @click="load">
          <RefreshCw :size="14" :class="loading && 'animate-spin'" /> Refresh
        </button>
      </div>
    </PageHeader>

    <div v-if="!isOwner" class="card p-6 text-sm text-muted">Owner only.</div>

    <template v-else>
      <div v-if="error" class="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
        {{ error }}
      </div>
      <div v-if="notice" class="rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm text-accent">
        {{ notice }}
      </div>

      <div v-if="data && !data.pm2_available" class="card p-6 text-sm text-muted">
        PM2 is not available on this host.
      </div>

      <div v-else-if="data" class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
        <article v-for="s in data.services" :key="s.name" class="card flex flex-col justify-between gap-3 p-4">
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <span class="size-2.5 shrink-0 rounded-full" :class="statusDot(s.status)" />
                <div class="min-w-0">
                  <h2 class="truncate text-sm font-semibold text-fg">
                    {{ data.config.labels[s.name] || s.name }}
                  </h2>
                  <p v-if="data.config.labels[s.name]" class="truncate font-mono text-[10px] text-faint">{{ s.name }}</p>
                </div>
              </div>
              <a
                v-if="data.config.urls[s.name]"
                :href="data.config.urls[s.name]"
                target="_blank"
                rel="noopener noreferrer"
                class="btn btn-sm btn-ghost shrink-0 text-accent"
              >
                Open <ExternalLink :size="12" />
              </a>
            </div>

            <dl class="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface-2/40 p-2.5 text-xs">
              <div>
                <dt class="text-[10px] text-faint uppercase">CPU / RAM</dt>
                <dd class="font-mono font-medium tabular-nums text-fg">{{ s.cpu.toFixed(1) }}% · {{ fmtMb(s.memory) }}</dd>
              </div>
              <div>
                <dt class="text-[10px] text-faint uppercase">Uptime</dt>
                <dd class="font-mono font-medium tabular-nums text-fg">{{ fmtUptime(s.uptime_ms) }}</dd>
              </div>
              <div>
                <dt class="text-[10px] text-faint uppercase">Status</dt>
                <dd class="font-mono font-medium capitalize text-fg">{{ s.status }}</dd>
              </div>
              <div>
                <dt class="text-[10px] text-faint uppercase">Restarts</dt>
                <dd class="font-mono font-semibold tabular-nums" :class="climbedApps[s.name] ? 'text-danger' : 'text-fg'">
                  {{ s.restarts }}
                </dd>
              </div>
            </dl>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2.5">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="!allowedSet.has(s.name) || busyApp === s.name"
              @click="runAction(s.name, 'start')"
            >
              <Play :size="12" /> Start
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="confirmKey === `${s.name}:stop` ? 'btn-danger' : ''"
              :disabled="!allowedSet.has(s.name) || busyApp === s.name || s.name === 'myofis-hub'"
              @click="runAction(s.name, 'stop')"
            >
              <Square :size="12" /> {{ confirmKey === `${s.name}:stop` ? "Confirm stop" : "Stop" }}
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="confirmKey === `${s.name}:restart` ? 'btn-signal' : ''"
              :disabled="!allowedSet.has(s.name) || busyApp === s.name"
              @click="runAction(s.name, 'restart')"
            >
              <RotateCw :size="12" /> {{ confirmKey === `${s.name}:restart` ? "Confirm" : "Restart" }}
            </button>
            <button type="button" class="btn btn-sm btn-ghost ml-auto" @click="openLogs(s.name, 'out')">
              <FileText :size="12" /> Logs
            </button>
          </div>
        </article>
      </div>

      <!-- Log drawer -->
      <div v-if="logApp" class="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs" @click.self="logApp = null">
        <div class="flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-2xl">
          <div class="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div class="min-w-0">
              <h3 class="truncate text-sm font-semibold text-fg">{{ logApp }} — Logs</h3>
              <p class="text-[11px] text-muted">Last 200 lines (redacted)</p>
            </div>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="btn btn-sm"
                :class="logStream === 'out' ? 'btn-primary' : ''"
                @click="logStream = 'out'; fetchLogs()"
              >
                out
              </button>
              <button
                type="button"
                class="btn btn-sm"
                :class="logStream === 'err' ? 'btn-danger' : ''"
                @click="logStream = 'err'; fetchLogs()"
              >
                err
              </button>
              <button type="button" class="btn btn-sm" :disabled="logLoading" @click="fetchLogs">
                <RefreshCw :size="13" :class="logLoading && 'animate-spin'" />
              </button>
              <button type="button" class="btn btn-sm btn-ghost" aria-label="Close logs" @click="logApp = null">
                <X :size="15" />
              </button>
            </div>
          </div>
          <pre class="min-h-0 flex-1 overflow-auto bg-sunken p-4 font-mono text-xs leading-relaxed text-fg whitespace-pre-wrap break-all">{{ logLines.length ? logLines.join("\n") : "(empty log)" }}</pre>
        </div>
      </div>

      <!-- Settings drawer -->
      <div v-if="settingsOpen && data" class="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs" @click.self="settingsOpen = false">
        <div class="flex h-full w-full max-w-xl flex-col border-l border-line bg-surface shadow-2xl">
          <div class="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <h3 class="text-sm font-semibold text-fg">Services settings</h3>
              <p class="text-xs text-muted">Every app starts read-only until you tick Allow control.</p>
            </div>
            <button type="button" class="btn btn-sm btn-ghost" aria-label="Close settings" @click="settingsOpen = false">
              <X :size="15" />
            </button>
          </div>
          <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            <div v-for="s in data.services" :key="s.name" class="rounded-lg border border-line p-3 space-y-2">
              <label class="flex items-center justify-between gap-2 text-xs font-semibold text-fg">
                <span class="font-mono">{{ s.name }}</span>
                <span class="inline-flex items-center gap-2">
                  <input v-model="editAllow[s.name]" type="checkbox" class="size-4 accent-emerald-600" />
                  Allow control
                </span>
              </label>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input v-model="editLabels[s.name]" type="text" class="input text-xs" placeholder="Display label (optional)" />
                <input v-model="editUrls[s.name]" type="url" class="input text-xs" placeholder="http://127.0.0.1:…" />
              </div>
            </div>
          </div>
          <div class="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
            <button type="button" class="btn" @click="settingsOpen = false">Cancel</button>
            <button type="button" class="btn btn-primary" :disabled="savingConfig" @click="saveSettings">Save</button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
