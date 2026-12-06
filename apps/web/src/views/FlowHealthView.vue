<script setup lang="ts">
import { onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { ArrowLeft, Play, RefreshCw } from "lucide-vue-next";
import PageHeader from "../components/PageHeader.vue";
import StatusBadge from "../components/StatusBadge.vue";
import { api, type CanaryGridCell, type FlowHealthView } from "../api/http.ts";
import { fmtDateTime, fmtTokens } from "../format.ts";
import { isOwner } from "../me.ts";

const data = ref<FlowHealthView | null>(null);
const loading = ref(true);
const runningNow = ref(false);
const savingToggle = ref(false);
const error = ref("");
const notice = ref("");

async function load() {
  loading.value = true;
  error.value = "";
  try {
    data.value = await api.flowHealth();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function runCanaryNow() {
  runningNow.value = true;
  error.value = "";
  notice.value = "";
  try {
    await api.runCanaryNow();
    notice.value = "Ujian canary dimulakan di latar belakang. Tekan Muat semula selepas beberapa saat untuk lihat keputusan.";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    runningNow.value = false;
  }
}

async function toggleCanaryEnabled() {
  if (!data.value) return;
  savingToggle.value = true;
  error.value = "";
  try {
    const next = !data.value.canaries.enabled;
    await api.setCanaryEnabled(next);
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    savingToggle.value = false;
  }
}

function cellClass(cell: CanaryGridCell): string {
  if (cell.status === "pass") return "bg-accent border-accent/60";
  if (cell.status === "fail") return "bg-danger border-danger/60";
  if (cell.status === "skipped") return "bg-signal border-signal/60";
  return "bg-surface-2 border-line";
}

function cellTitle(cell: CanaryGridCell): string {
  if (!cell.status) return `${cell.day}: tiada larian`;
  const statusLabel = cell.status === "pass" ? "Lulus" : cell.status === "fail" ? "Gagal" : "Dilangkau";
  return `${cell.day}: ${statusLabel}${cell.reason ? ` — ${cell.reason}` : ""}`;
}

function stoppedBreakdown(s: FlowHealthView["agents"][number]["stopped"]): string {
  const parts: string[] = [];
  if (s.step_limit) parts.push(`${s.step_limit} had langkah`);
  if (s.token_limit) parts.push(`${s.token_limit} had token`);
  if (s.time_limit) parts.push(`${s.time_limit} had masa`);
  if (s.stuck) parts.push(`${s.stuck} tersangkut`);
  if (s.cancelled) parts.push(`${s.cancelled} batal`);
  return parts.length ? parts.join(" · ") : "—";
}

onMounted(() => {
  if (isOwner.value) void load();
  else loading.value = false;
});
</script>

<template>
  <div class="space-y-6 pb-16">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <RouterLink to="/health" class="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft :size="15" /> Kesihatan Sistem
      </RouterLink>
    </div>

    <PageHeader sign="Kesihatan" title="Aliran Ejen & Canary">
      <button type="button" class="btn min-h-10" :disabled="loading" @click="load">
        <RefreshCw :size="14" :class="loading && 'animate-spin'" /> Muat semula
      </button>
    </PageHeader>

    <div v-if="!isOwner" class="card p-6 text-sm text-muted">
      Halaman ini hanya untuk pemilik (bilik HQ).
    </div>

    <template v-else>
      <div v-if="error" class="rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger">
        {{ error }}
      </div>
      <div v-if="notice" class="rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-accent">
        {{ notice }}
      </div>

      <div v-if="loading && !data" class="card p-6 text-sm text-muted">Memuatkan data kesihatan aliran…</div>

      <template v-else-if="data">
        <!-- Section 1: Daily Canary 14-day Grid -->
        <section class="card space-y-4 p-4 sm:p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="space-y-1">
              <div class="sign">Ujian Harian (04:30 KL)</div>
              <h2 class="text-base font-semibold text-fg">Canary Model Sebenar (14 hari)</h2>
              <p class="text-xs text-muted">
                Dijalankan dalam bilik tersembunyi tanpa menerbitkan atau menghantar apa-apa. Telegram hanya dihantar apabila gagal atau pulih.
                <span v-if="data.canaries.next_run_at" class="block sm:inline sm:ml-1 font-mono text-[11px]">
                  Seterusnya: {{ fmtDateTime(data.canaries.next_run_at) }}
                </span>
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="min-h-10 rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs font-medium text-fg disabled:opacity-50"
                :disabled="savingToggle"
                @click="toggleCanaryEnabled"
              >
                Jadual: {{ data.canaries.enabled ? "Aktif" : "Dimatikan" }}
              </button>
              <button
                type="button"
                class="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
                :disabled="runningNow || data.canaries.running"
                @click="runCanaryNow"
              >
                <Play :size="13" />
                {{ runningNow || data.canaries.running ? "Sedang berjalan…" : "Jalankan sekarang" }}
              </button>
            </div>
          </div>

          <div class="space-y-3">
            <div
              v-for="item in data.canaries.items"
              :key="item.id"
              class="rounded-xl border border-line bg-surface-2 p-3 space-y-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-fg">
                    {{ item.short_id }}
                  </span>
                  <span class="text-sm font-medium text-fg">{{ item.label }}</span>
                </div>
                <div class="flex items-center gap-2 text-xs">
                  <span
                    v-if="item.latest"
                    class="rounded-full px-2 py-0.5 text-[11px] font-medium"
                    :class="
                      item.latest.status === 'pass'
                        ? 'bg-accent-soft text-accent'
                        : item.latest.status === 'fail'
                          ? 'bg-danger-soft text-danger'
                          : 'bg-signal-soft text-signal'
                    "
                  >
                    {{ item.latest.status === "pass" ? "Lulus" : item.latest.status === "fail" ? "Gagal" : "Dilangkau" }}
                  </span>
                  <span v-else class="text-muted">Belum dijalankan</span>
                  <RouterLink
                    v-if="item.latest?.run_id"
                    :to="{ name: 'run', params: { id: item.latest.run_id } }"
                    class="text-xs text-accent hover:underline"
                  >
                    Lihat larian
                  </RouterLink>
                </div>
              </div>

              <div v-if="item.latest?.reason" class="text-xs text-muted wrap-break-word">
                {{ item.latest.reason }}
                <span v-if="item.latest.tokens > 0" class="font-mono text-[11px]"> · {{ fmtTokens(item.latest.tokens) }} tok</span>
              </div>

              <!-- 14-day square grid -->
              <div class="grid grid-cols-14 gap-1 pt-1" role="list" :aria-label="`Sejarah 14 hari ${item.label}`">
                <div
                  v-for="cell in item.cells"
                  :key="cell.day"
                  class="h-4 rounded-sm border transition-opacity hover:opacity-80"
                  :class="cellClass(cell)"
                  :title="cellTitle(cell)"
                />
              </div>
              <div class="flex justify-between font-mono text-[10px] text-muted">
                <span>{{ data.canaries.days[0]?.slice(5) }}</span>
                <span>Hari ini ({{ data.canaries.days[data.canaries.days.length - 1]?.slice(5) }})</span>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3 text-[11px] text-muted">
            <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-xs bg-accent" /> Lulus</span>
            <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-xs bg-danger" /> Gagal</span>
            <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-xs bg-signal" /> Dilangkau (bajet)</span>
            <span class="inline-flex items-center gap-1.5"><span class="inline-block size-2.5 rounded-xs border border-line bg-surface-2" /> Tiada larian</span>
          </div>
        </section>

        <!-- Section 2: Per-agent 14-day health -->
        <section class="card space-y-3 p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="sign">14 Hari Lepas</div>
              <h2 class="text-base font-semibold text-fg">Prestasi Ejen</h2>
            </div>
            <span class="text-xs text-muted">Titik merah: 0 siap daripada ≥ 3 larian</span>
          </div>

          <div class="space-y-2">
            <div
              v-for="a in data.agents"
              :key="a.agent_id"
              class="rounded-xl border border-line bg-surface-2 p-3"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <span
                    v-if="a.red_dot"
                    class="inline-block size-2.5 shrink-0 rounded-full bg-danger shadow-[0_0_8px_rgba(239,68,68,0.6)]"
                    title="0 larian siap daripada sekurang-kurangnya 3 larian"
                  />
                  <span class="font-medium text-sm text-fg truncate">{{ a.name }}</span>
                  <span class="text-xs text-muted truncate">{{ a.role }}</span>
                </div>
                <div class="flex flex-wrap items-center gap-1.5 text-xs">
                  <span class="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-fg">
                    {{ a.total }} larian
                  </span>
                  <span class="rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] text-accent">
                    {{ a.completed }} siap
                  </span>
                  <span v-if="a.stopped.total > 0" class="rounded-full bg-signal-soft px-2 py-0.5 font-mono text-[11px] text-signal">
                    {{ a.stopped.total }} berhenti
                  </span>
                  <span v-if="a.failed > 0" class="rounded-full bg-danger-soft px-2 py-0.5 font-mono text-[11px] text-danger">
                    {{ a.failed }} gagal
                  </span>
                  <span class="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
                    {{ a.drafts }} draf
                  </span>
                </div>
              </div>
              <div v-if="a.stopped.total > 0" class="mt-1.5 text-xs text-signal">
                Sebab berhenti: {{ stoppedBreakdown(a.stopped) }}
              </div>
            </div>
          </div>
        </section>

        <!-- Section 3: Last 5 problem runs -->
        <section class="card space-y-3 p-4 sm:p-5">
          <div>
            <div class="sign">Semakan Pantas</div>
            <h2 class="text-base font-semibold text-fg">5 Larian Bermasalah Terkini</h2>
          </div>

          <div v-if="!data.problem_runs.length" class="rounded-xl border border-dashed border-line p-5 text-center text-sm text-muted">
            Tiada larian bermasalah dalam 14 hari lepas.
          </div>

          <div v-else class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface-2">
            <RouterLink
              v-for="r in data.problem_runs"
              :key="r.id"
              :to="{ name: 'run', params: { id: r.id } }"
              class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 hover:bg-surface"
            >
              <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                  <StatusBadge :status="r.status" :outcome="r.outcome" />
                  <span class="text-sm font-medium text-fg truncate">{{ r.title }}</span>
                </div>
                <div class="text-xs text-muted">
                  {{ r.agent_name }} · {{ fmtDateTime(r.started_at) }}
                  <span v-if="r.tokens > 0" class="font-mono text-[11px]"> · {{ fmtTokens(r.tokens) }} tok</span>
                </div>
              </div>
              <span class="shrink-0 text-xs font-medium text-accent">Lihat →</span>
            </RouterLink>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
