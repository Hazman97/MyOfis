<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { AlertTriangle, Check, ChevronDown, Clock, ExternalLink, Link2, LoaderCircle, Plus, RefreshCw, Repeat, Trash2, X } from "lucide-vue-next";
import { QUEUE_PRESETS, linkResultMessage, type Project, type QueueConfig, type QueueSlot } from "@agent-office/shared";
import ConfirmButton from "../components/ConfirmButton.vue";
import PageHeader from "../components/PageHeader.vue";
import SettingsTabs from "../components/SettingsTabs.vue";
import { api, type SocialTarget, type ZernioConnection, type ZernioPlatform } from "../api/http.ts";
import { fmtDateTime } from "../format.ts";

/**
 * Settings → Social accounts (Tasks 042 & 047):
 * - 3-step onboarding card when no Zernio key exists: 1. Zernio key -> 2. Link akaun -> 3. Pilih projek
 * - One-click OAuth Link / Reconnect per platform (TikTok, Instagram, Facebook, Threads, YouTube)
 * - Safe BM toast on OAuth return (?linked= / ?link=failed&reason=)
 * - Collapsed "add another key" for advanced multi-key use
 */
const PLATFORMS: { id: ZernioPlatform; label: string }[] = [
  { id: "tiktok", label: "TikTok" },
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "threads", label: "Threads" },
  { id: "youtube", label: "YouTube" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "twitter", label: "X (Twitter)" },
  { id: "bluesky", label: "Bluesky" },
  { id: "pinterest", label: "Pinterest" },
];
const PLAT_LABEL = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.label])) as Record<ZernioPlatform, string>;

const route = useRoute();
const router = useRouter();

const connections = ref<ZernioConnection[]>([]);
const targets = ref<SocialTarget[]>([]);
const projects = ref<Project[]>([]);
const projectMap = reactive<Record<string, Partial<Record<ZernioPlatform, string>>>>({});
const savedProj = ref<string | null>(null);
const error = ref("");
const busy = ref<string | null>(null);
const form = reactive({ label: "Zernio Utama", api_key: "" });
const addingAnother = ref(false);
const toastDismissed = ref(false);

// Queue slots editor per account (Task 048)
const DAY_LABELS: { value: QueueSlot["day"]; label: string }[] = [
  { value: "daily", label: "Setiap hari" },
  { value: 1, label: "Isn" },
  { value: 2, label: "Sel" },
  { value: 3, label: "Rab" },
  { value: 4, label: "Kha" },
  { value: 5, label: "Jum" },
  { value: 6, label: "Sab" },
  { value: 0, label: "Ahd" },
];
const openQueueId = ref<string | null>(null);
const queues = reactive<Record<string, { config: QueueConfig; next: string[]; taken: string[] }>>({});
const newSlotDay = reactive<Record<string, QueueSlot["day"]>>({});
const newSlotTime = reactive<Record<string, string>>({});
const queueFeedback = ref<string>("");

// Evergreen "Repost auto" settings per account (Task 050)
const openEvergreenId = ref<string | null>(null);
const evergreens = reactive<
  Record<string, { config: { enabled: boolean; min_age_days: number; top_percent: number; max_per_week: number; require_approval: boolean }; can_auto_approve: boolean }>
>({});
const evergreenFeedback = ref("");

// Account signature editor (Task 056)
const openSigId = ref<string | null>(null);
const sigDraft = reactive<Record<string, string>>({});
const sigFeedback = ref("");

function openSignature(accId: string, current: string) {
  if (openSigId.value === accId) {
    openSigId.value = null;
    return;
  }
  openSigId.value = accId;
  sigDraft[accId] = current;
  sigFeedback.value = "";
}

async function saveSignature(c: ZernioConnection, accId: string) {
  const text = (sigDraft[accId] ?? "").trim();
  await run(`sig:${accId}`, () =>
    api.patchZernio(c.id, {
      accounts: { [accId]: { signature: text ? { text, position: "end" } : null } },
    }),
  );
  sigFeedback.value = text ? "Tandatangan disimpan (ditambah semasa siar)." : "Tandatangan dipadam.";
}

async function openEvergreen(accId: string) {
  if (openEvergreenId.value === accId) {
    openEvergreenId.value = null;
    return;
  }
  openEvergreenId.value = accId;
  evergreenFeedback.value = "";
  try {
    const res = await api.getEvergreen(accId);
    evergreens[accId] = { config: { ...res.config }, can_auto_approve: res.can_auto_approve };
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function saveEvergreen(accId: string) {
  const item = evergreens[accId];
  if (!item) return;
  busy.value = `eg:${accId}`;
  error.value = "";
  evergreenFeedback.value = "";
  try {
    const res = await api.saveEvergreen(accId, item.config);
    evergreens[accId] = { config: { ...res.config }, can_auto_approve: res.can_auto_approve };
    evergreenFeedback.value = "Tetapan Repost auto disimpan.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = null;
  }
}

function dayName(d: QueueSlot["day"]): string {
  return DAY_LABELS.find((x) => x.value === d)?.label ?? String(d);
}

async function openQueue(accId: string) {
  if (openQueueId.value === accId) {
    openQueueId.value = null;
    return;
  }
  openQueueId.value = accId;
  queueFeedback.value = "";
  if (!newSlotDay[accId]) newSlotDay[accId] = "daily";
  if (!newSlotTime[accId]) newSlotTime[accId] = "20:00";
  try {
    const res = await api.getQueue(accId);
    queues[accId] = { config: { ...res.queue, slots: [...res.queue.slots] }, next: res.next, taken: res.taken };
  } catch (e) {
    error.value = (e as Error).message;
  }
}

function addSlot(accId: string) {
  const q = queues[accId];
  if (!q) return;
  const day = newSlotDay[accId] ?? "daily";
  const time = newSlotTime[accId] ?? "20:00";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return;
  if (q.config.slots.some((s) => s.day === day && s.time === time)) return;
  q.config.slots.push({ day, time });
}

function removeSlot(accId: string, idx: number) {
  queues[accId]?.config.slots.splice(idx, 1);
}

function applyPreset(accId: string, slots: QueueSlot[]) {
  const q = queues[accId];
  if (!q) return;
  q.config.slots = slots.map((s) => ({ ...s }));
}

async function saveQueue(accId: string) {
  const q = queues[accId];
  if (!q) return;
  busy.value = `queue:${accId}`;
  error.value = "";
  queueFeedback.value = "";
  try {
    const res = await api.saveQueue(accId, q.config);
    queues[accId] = { config: { ...res.queue, slots: [...res.queue.slots] }, next: res.next, taken: res.taken };
    queueFeedback.value = "Waktu post disimpan.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = null;
  }
}

async function compactAccountQueue(accId: string) {
  busy.value = `compact:${accId}`;
  error.value = "";
  queueFeedback.value = "";
  try {
    const res = await api.compactQueue(accId);
    const refreshed = await api.getQueue(accId);
    queues[accId] = { config: { ...refreshed.queue, slots: [...refreshed.queue.slots] }, next: refreshed.next, taken: refreshed.taken };
    queueFeedback.value = res.moved > 0 ? `Queue dirapatkan (${res.moved} draf dialihkan ke slot lebih awal).` : "Queue sudah rapat — tiada ruang kosong.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = null;
  }
}

const allAccounts = computed(() => connections.value.flatMap((c) => c.accounts));
const toast = computed(() => {
  if (toastDismissed.value) return null;
  const q = route.query;
  return linkResultMessage(
    {
      linked: typeof q.linked === "string" ? q.linked : null,
      link: typeof q.link === "string" ? q.link : null,
      reason: typeof q.reason === "string" ? q.reason : null,
    },
    allAccounts.value,
  );
});

const targetsByPlatform = computed(() => {
  const m: Record<ZernioPlatform, SocialTarget[]> = {
    tiktok: [],
    instagram: [],
    facebook: [],
    threads: [],
    youtube: [],
    linkedin: [],
    twitter: [],
    bluesky: [],
    pinterest: [],
  };
  for (const t of targets.value) m[t.platform]?.push(t);
  return m;
});

function dismissToast() {
  toastDismissed.value = true;
  if (route.query.linked || route.query.link || route.query.reason) {
    void router.replace({ path: route.path, query: {} });
  }
}

async function load() {
  const [sa, pr] = await Promise.all([api.socialAccounts(), api.projects()]);
  connections.value = sa.connections;
  targets.value = sa.targets ?? sa.tiktok ?? [];
  projects.value = pr.projects;
  await Promise.all(
    pr.projects.map(async (p) => {
      const r = await api.projectSocialAccounts(p.id).catch(() => ({ accounts: {} }));
      projectMap[p.id] = { ...r.accounts };
    }),
  );
}
onMounted(() => load().catch((e) => (error.value = (e as Error).message)));

async function run(key: string, fn: () => Promise<unknown>) {
  busy.value = key;
  error.value = "";
  try {
    await fn();
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = null;
  }
}

const add = () =>
  run("add", async () => {
    await api.addZernio(form.label.trim() || "Zernio Utama", form.api_key.trim());
    form.label = "";
    form.api_key = "";
    addingAnother.value = false;
  });
const refresh = (c: ZernioConnection) => run(`refresh:${c.id}`, () => api.refreshZernio(c.id));
const remove = (c: ZernioConnection) => run(`remove:${c.id}`, () => api.removeZernio(c.id));
const rename = (c: ZernioConnection, accId: string, label: string) =>
  run(`acc:${accId}`, () => api.patchZernio(c.id, { accounts: { [accId]: { label: label.trim() } } }));
const toggle = (c: ZernioConnection, accId: string, enabled: boolean) =>
  run(`acc:${accId}`, () => api.patchZernio(c.id, { accounts: { [accId]: { enabled } } }));

async function linkPlatform(c: ZernioConnection, platform: ZernioPlatform) {
  busy.value = `link:${c.id}:${platform}`;
  error.value = "";
  try {
    const { url } = await api.linkZernio(c.id, platform);
    window.location.assign(url);
  } catch (e) {
    error.value = (e as Error).message;
    busy.value = null;
  }
}

async function saveProject(projectId: string) {
  busy.value = `proj:${projectId}`;
  error.value = "";
  try {
    const raw = projectMap[projectId] ?? {};
    const payload: Partial<Record<ZernioPlatform, string | null>> = {};
    for (const p of PLATFORMS) payload[p.id] = raw[p.id] || null;
    await api.saveProjectSocialAccounts(projectId, payload);
    savedProj.value = projectId;
    setTimeout(() => {
      if (savedProj.value === projectId) savedProj.value = null;
    }, 2000);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = null;
  }
}
</script>

<template>
  <div class="mx-auto max-w-4xl pb-10">
    <PageHeader sign="System" title="Settings" />
    <SettingsTabs class="mb-5" />

    <div class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-fg">Akaun sosial</h2>
          <p class="text-xs text-muted mt-0.5 leading-relaxed">
            Sambung TikTok, Instagram, Facebook, Threads dan YouTube terus dari MyOfis melalui
            <a href="https://zernio.com" target="_blank" rel="noopener" class="text-accent hover:underline">Zernio</a>.
          </p>
        </div>
        <RouterLink v-if="targetsByPlatform.tiktok.length" to="/post" class="btn btn-primary btn-sm min-h-10 self-start sm:self-auto gap-1.5">
          Buka Quick Post
        </RouterLink>
      </div>

      <!-- OAuth Return Toast -->
      <div
        v-if="toast"
        class="flex items-start justify-between gap-3 rounded-xl border p-3.5 text-sm"
        :class="toast.kind === 'success' ? 'border-accent/40 bg-accent-soft text-accent' : 'border-danger/30 bg-danger-soft text-danger'"
        role="status"
      >
        <div class="flex items-center gap-2 font-medium">
          <Check v-if="toast.kind === 'success'" :size="16" class="shrink-0" />
          <AlertTriangle v-else :size="16" class="shrink-0" />
          <span>{{ toast.text }}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm p-1" aria-label="Tutup" @click="dismissToast">
          <X :size="14" />
        </button>
      </div>

      <div v-if="error" class="rounded-xl border border-danger/30 bg-danger-soft p-3.5 text-sm text-danger" role="alert">
        {{ error }}
      </div>

      <!-- 3-Step Onboarding Card (shown when no Zernio connection exists yet) -->
      <section v-if="!connections.length" class="card p-5 space-y-5">
        <div>
          <h3 class="text-sm font-semibold text-fg">Sambung akaun sosial dalam 3 langkah</h3>
          <p class="text-xs text-muted mt-0.5">Tampal kunci Zernio sekali sahaja, kemudian tekan Link untuk log masuk TikTok atau platform lain.</p>
        </div>

        <ol class="space-y-4">
          <!-- Step 1 -->
          <li class="rounded-xl border border-line bg-surface-2/30 p-4 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">1</span>
                <span class="text-sm font-semibold text-fg">Kunci API Zernio</span>
              </div>
              <a
                href="https://zernio.com/dashboard"
                target="_blank"
                rel="noopener"
                class="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                Buka Zernio → API keys <ExternalLink :size="12" />
              </a>
            </div>
            <form class="space-y-3" @submit.prevent="add">
              <div class="grid gap-3 sm:grid-cols-2">
                <div>
                  <label class="label text-xs" for="zr-label-onboard">Label sambungan</label>
                  <input id="zr-label-onboard" v-model="form.label" class="input text-sm" required maxlength="60" placeholder="cth. Zernio Utama" />
                </div>
                <div>
                  <label class="label text-xs" for="zr-key-onboard">Kunci API Zernio</label>
                  <input id="zr-key-onboard" v-model="form.api_key" class="input font-mono text-sm" type="password" autocomplete="off" required minlength="8" placeholder="sk_…" />
                </div>
              </div>
              <p class="text-xs text-muted">Kunci disulitkan di hub dan tidak pernah dihantar semula ke pelayar.</p>
              <button class="btn btn-primary min-h-10 px-4" :disabled="busy === 'add'">
                <LoaderCircle v-if="busy === 'add'" :size="14" class="motion-safe:animate-spin" />
                Simpan &amp; Uji kunci
              </button>
            </form>
          </li>

          <!-- Step 2 (preview until Step 1 done) -->
          <li class="rounded-xl border border-line/70 bg-surface p-4 opacity-60 space-y-2">
            <div class="flex items-center gap-2">
              <span class="flex size-6 items-center justify-center rounded-full bg-surface-2 border border-line text-xs font-bold text-muted">2</span>
              <span class="text-sm font-semibold text-fg">Link akaun</span>
            </div>
            <p class="text-xs text-muted">Selepas kunci disimpan, tekan butang platform di bawah untuk log masuk terus dari MyOfis:</p>
            <div class="flex flex-wrap gap-2 pt-1">
              <button v-for="p in PLATFORMS" :key="p.id" type="button" disabled class="btn btn-sm min-h-9 gap-1.5">
                <Link2 :size="13" /> Link {{ p.label }}
              </button>
            </div>
          </li>

          <!-- Step 3 (preview until Step 2 done) -->
          <li class="rounded-xl border border-line/70 bg-surface p-4 opacity-60 space-y-1">
            <div class="flex items-center gap-2">
              <span class="flex size-6 items-center justify-center rounded-full bg-surface-2 border border-line text-xs font-bold text-muted">3</span>
              <span class="text-sm font-semibold text-fg">Pilih projek</span>
            </div>
            <p class="text-xs text-muted">Padankan akaun yang baru disambung ke projek anda (atau terus guna di Quick Post).</p>
          </li>
        </ol>
      </section>

      <!-- Connections list (once Step 1 is done) -->
      <div v-if="connections.length" class="space-y-4">
        <section v-for="c in connections" :key="c.id" class="card overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-2/30 px-4 py-3">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-semibold text-sm text-fg truncate">{{ c.label }}</span>
                <span class="chip chip-sm font-mono text-[10px] text-muted">key {{ c.key_hint }}</span>
              </div>
              <div class="mt-0.5 text-xs text-muted">Disemak {{ fmtDateTime(c.checked_at) }}</div>
            </div>
            <div class="flex items-center gap-2">
              <button
                class="btn btn-sm min-h-9 gap-1.5"
                :disabled="busy === `refresh:${c.id}`"
                title="Semak semula senarai akaun dari Zernio"
                @click="refresh(c)"
              >
                <LoaderCircle v-if="busy === `refresh:${c.id}`" :size="13" class="motion-safe:animate-spin" />
                <RefreshCw v-else :size="13" />
                <span>Refresh</span>
              </button>
              <ConfirmButton small class="min-h-9" confirm-label="Buang kunci?" @confirm="remove(c)">
                <Trash2 :size="13" /> Remove
              </ConfirmButton>
            </div>
          </div>

          <!-- Step 2: Direct Link buttons per platform -->
          <div class="border-b border-line bg-surface px-4 py-3 space-y-2">
            <div class="text-xs font-medium text-muted">Link akaun baru terus melalui Zernio:</div>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="p in PLATFORMS"
                :key="p.id"
                type="button"
                class="btn btn-sm min-h-9 gap-1.5"
                :class="p.id === 'tiktok' ? 'btn-primary' : ''"
                :disabled="busy === `link:${c.id}:${p.id}`"
                @click="linkPlatform(c, p.id)"
              >
                <LoaderCircle v-if="busy === `link:${c.id}:${p.id}`" :size="13" class="motion-safe:animate-spin" />
                <Link2 v-else :size="13" />
                <span>Link {{ p.label }}</span>
              </button>
            </div>
          </div>

          <ul class="divide-y divide-line">
            <li
              v-for="a in c.accounts"
              :key="a.id"
              class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 transition-colors"
              :class="!a.enabled ? 'opacity-60 bg-surface/50' : 'bg-surface'"
            >
              <div class="min-w-0 flex-1 space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="chip chip-sm text-[11px] font-semibold">{{ PLAT_LABEL[a.platform] ?? a.platform }}</span>
                  <input
                    :value="a.label"
                    class="input h-9 text-sm font-medium w-full sm:max-w-xs"
                    maxlength="60"
                    :aria-label="`Name for @${a.username}`"
                    @change="rename(c, a.id, ($event.target as HTMLInputElement).value)"
                  />
                  <span v-if="a.needs_reconnection" class="chip chip-sm bg-signal-soft text-signal border border-signal/30 gap-1 text-[11px] font-medium">
                    <AlertTriangle :size="12" /> Perlu sambung semula
                  </span>
                  <button
                    v-if="a.needs_reconnection"
                    type="button"
                    class="btn btn-sm btn-signal min-h-8 gap-1"
                    :disabled="busy === `link:${c.id}:${a.platform}`"
                    @click="linkPlatform(c, a.platform)"
                  >
                    <Link2 :size="12" /> Reconnect
                  </button>
                </div>
                <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span class="font-medium text-fg">{{ PLAT_LABEL[a.platform] ?? a.platform }} @{{ a.username }}</span>
                  <span v-if="a.followers !== null" class="text-faint">·</span>
                  <span v-if="a.followers !== null">{{ a.followers.toLocaleString() }} pengikut</span>
                </div>
              </div>

              <div class="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-line/60 shrink-0">
                <button
                  type="button"
                  class="btn btn-sm min-h-9 gap-1.5"
                  :class="openQueueId === a.id ? 'btn-primary' : ''"
                  @click="openQueue(a.id)"
                >
                  <Clock :size="13" /> Waktu post
                </button>
                <button
                  type="button"
                  class="btn btn-sm min-h-9 gap-1.5"
                  :class="openEvergreenId === a.id ? 'btn-primary' : ''"
                  @click="openEvergreen(a.id)"
                >
                  <Repeat :size="13" /> Repost auto
                </button>
                <button
                  type="button"
                  class="btn btn-sm min-h-9 gap-1.5"
                  :class="openSigId === a.id ? 'btn-primary' : ''"
                  @click="openSignature(a.id, a.signature?.text ?? '')"
                >
                  Tandatangan
                </button>
                <span class="text-xs font-medium text-muted sm:text-right">Aktif untuk post</span>
                <label class="relative inline-flex items-center cursor-pointer select-none" :aria-label="`Enable @${a.username}`">
                  <input
                    type="checkbox"
                    class="sr-only peer"
                    :checked="a.enabled"
                    :disabled="busy === `acc:${a.id}`"
                    @change="toggle(c, a.id, ($event.target as HTMLInputElement).checked)"
                  />
                  <div class="h-5 w-9 rounded-full bg-surface-2 border border-line peer-checked:bg-accent peer-checked:border-accent transition-colors duration-200" />
                  <div class="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-fg peer-checked:bg-accent-ink peer-checked:translate-x-4 transition-transform duration-200 shadow-sm" />
                </label>
              </div>
            </li>
            <!-- Inline Waktu post (Queue) editor for the selected account -->
            <li v-if="openQueueId && c.accounts.some((x) => x.id === openQueueId) && queues[openQueueId]" class="bg-surface-2/30 p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="text-xs font-semibold text-fg">
                    Waktu post (Queue) · {{ c.accounts.find((x) => x.id === openQueueId)?.label }}
                  </div>
                  <div class="text-[11px] text-muted">Zon masa: Asia/Kuala_Lumpur (maksimum 6 slot sehari, 42 seminggu)</div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    v-for="pr in QUEUE_PRESETS"
                    :key="pr.id"
                    type="button"
                    class="btn btn-sm text-xs"
                    @click="applyPreset(openQueueId, pr.slots)"
                  >
                    {{ pr.label }}
                  </button>
                </div>
              </div>

              <!-- Add slot row -->
              <div class="space-y-2">
                <div class="flex flex-wrap gap-1.5">
                  <button
                    v-for="d in DAY_LABELS"
                    :key="String(d.value)"
                    type="button"
                    class="rounded-full border px-2.5 py-1 text-xs font-medium transition-colors"
                    :class="newSlotDay[openQueueId] === d.value ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-fg hover:bg-surface-2'"
                    @click="newSlotDay[openQueueId] = d.value"
                  >
                    {{ d.label }}
                  </button>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <input v-model="newSlotTime[openQueueId]" type="time" class="input h-9 w-36 text-xs font-mono" />
                  <button type="button" class="btn btn-sm min-h-9 gap-1" @click="addSlot(openQueueId)">
                    <Plus :size="13" /> Tambah slot
                  </button>
                  <label class="inline-flex items-center gap-1.5 text-xs text-muted ml-2 cursor-pointer">
                    <input v-model="queues[openQueueId]!.config.paused" type="checkbox" class="size-3.5 accent-accent" />
                    Jeda queue
                  </label>
                </div>
              </div>

              <!-- Configured slots -->
              <div v-if="queues[openQueueId]!.config.slots.length" class="flex flex-wrap gap-1.5">
                <span
                  v-for="(s, idx) in queues[openQueueId]!.config.slots"
                  :key="`${s.day}-${s.time}-${idx}`"
                  class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-medium text-fg"
                >
                  <span>{{ dayName(s.day) }}</span>
                  <span class="font-mono text-accent">{{ s.time }}</span>
                  <button type="button" class="text-muted hover:text-danger" aria-label="Buang slot" @click="removeSlot(openQueueId, idx)">
                    <X :size="12" />
                  </button>
                </span>
              </div>
              <div v-else class="text-xs text-muted">Belum ada slot ditetapkan. Pilih preset di atas atau tambah slot baru.</div>

              <div v-if="queues[openQueueId]!.next.length" class="text-[11px] text-muted">
                Slot kosong seterusnya: <span class="font-mono text-fg">{{ fmtDateTime(queues[openQueueId]!.next[0]!) }}</span>
                <span v-if="queues[openQueueId]!.taken.length"> · {{ queues[openQueueId]!.taken.length }} draf sedang menunggu</span>
              </div>

              <div v-if="queueFeedback" class="text-xs font-medium text-accent">{{ queueFeedback }}</div>

              <div class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="btn btn-primary btn-sm min-h-9 gap-1.5"
                  :disabled="busy === `queue:${openQueueId}`"
                  @click="saveQueue(openQueueId)"
                >
                  <LoaderCircle v-if="busy === `queue:${openQueueId}`" :size="13" class="motion-safe:animate-spin" />
                  Simpan waktu post
                </button>
                <button
                  type="button"
                  class="btn btn-sm min-h-9 gap-1.5"
                  :disabled="busy === `compact:${openQueueId}` || !queues[openQueueId]!.config.slots.length"
                  @click="compactAccountQueue(openQueueId)"
                >
                  <LoaderCircle v-if="busy === `compact:${openQueueId}`" :size="13" class="motion-safe:animate-spin" />
                  Rapatkan queue
                </button>
              </div>
            </li>

            <!-- Inline Tandatangan (Signature) editor (Task 056) -->
            <li v-if="openSigId && c.accounts.some((x) => x.id === openSigId)" class="bg-surface-2/30 p-4 space-y-3">
              <div>
                <div class="text-xs font-semibold text-fg">
                  Tandatangan automatik · {{ c.accounts.find((x) => x.id === openSigId)?.label }}
                </div>
                <div class="text-[11px] text-muted">
                  Ditambah di hujung kapsyen semasa siar (maks 300 aksara). Mengubah tandatangan turut memberi kesan kepada pos dalam queue.
                </div>
              </div>
              <textarea
                v-model="sigDraft[openSigId]"
                rows="3"
                maxlength="300"
                class="input text-xs"
                placeholder="cth. Tempah sekarang di https://contoh.my/l/jenama"
              />
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono text-[11px] text-muted">{{ (sigDraft[openSigId] ?? '').length }} / 300</span>
                <button
                  type="button"
                  class="btn btn-primary btn-sm min-h-9 gap-1.5"
                  :disabled="busy === `sig:${openSigId}`"
                  @click="saveSignature(c, openSigId!)"
                >
                  <LoaderCircle v-if="busy === `sig:${openSigId}`" :size="13" class="motion-safe:animate-spin" />
                  Simpan tandatangan
                </button>
              </div>
              <div v-if="sigFeedback" class="text-xs font-medium text-accent">{{ sigFeedback }}</div>
            </li>

            <!-- Inline Repost auto (Evergreen) editor (Task 050) -->
            <li v-if="openEvergreenId && c.accounts.some((x) => x.id === openEvergreenId) && evergreens[openEvergreenId]" class="bg-surface-2/30 p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="text-xs font-semibold text-fg">
                    Repost auto (Evergreen) · {{ c.accounts.find((x) => x.id === openEvergreenId)?.label }}
                  </div>
                  <div class="text-[11px] text-muted">Setiap Ahad 21:30 KL — pilih pos prestasi terbaik dengan kapsyen baharu.</div>
                </div>
                <label class="inline-flex items-center gap-2 text-xs font-semibold text-fg cursor-pointer">
                  <input v-model="evergreens[openEvergreenId]!.config.enabled" type="checkbox" class="size-4 accent-accent rounded" />
                  <span>Aktifkan Repost auto</span>
                </label>
              </div>

              <div class="grid gap-3 sm:grid-cols-3">
                <div>
                  <label class="label text-xs">Umur minimum (hari, 30–365)</label>
                  <input v-model.number="evergreens[openEvergreenId]!.config.min_age_days" type="number" min="30" max="365" class="input h-9 text-xs font-mono" />
                </div>
                <div>
                  <label class="label text-xs">Teratas (%)</label>
                  <input v-model.number="evergreens[openEvergreenId]!.config.top_percent" type="number" min="1" max="100" class="input h-9 text-xs font-mono" />
                </div>
                <div>
                  <label class="label text-xs">Maksimum seminggu</label>
                  <input v-model.number="evergreens[openEvergreenId]!.config.max_per_week" type="number" min="1" max="14" class="input h-9 text-xs font-mono" />
                </div>
              </div>

              <label class="inline-flex items-center gap-2 text-xs text-fg cursor-pointer" :class="!evergreens[openEvergreenId]!.can_auto_approve ? 'opacity-70' : ''">
                <input
                  v-model="evergreens[openEvergreenId]!.config.require_approval"
                  type="checkbox"
                  class="size-3.5 accent-accent"
                  :disabled="!evergreens[openEvergreenId]!.can_auto_approve"
                />
                <span>Perlu kelulusan pemilik (hanya boleh dimatikan untuk akaun auto_publish)</span>
              </label>

              <div v-if="evergreenFeedback" class="text-xs font-medium text-accent">{{ evergreenFeedback }}</div>

              <div>
                <button
                  type="button"
                  class="btn btn-primary btn-sm min-h-9 gap-1.5"
                  :disabled="busy === `eg:${openEvergreenId}`"
                  @click="saveEvergreen(openEvergreenId)"
                >
                  <LoaderCircle v-if="busy === `eg:${openEvergreenId}`" :size="13" class="motion-safe:animate-spin" />
                  Simpan Repost auto
                </button>
              </div>
            </li>
            <li v-if="!c.accounts.length" class="p-6 text-center text-xs text-muted">
              Belum ada akaun disambung. Tekan butang <strong>Link TikTok</strong> (atau platform lain) di atas.
            </li>
          </ul>
        </section>

        <!-- Collapsed advanced "Add another Zernio key" -->
        <div class="card overflow-hidden">
          <button
            type="button"
            class="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-muted hover:text-fg transition-colors"
            @click="addingAnother = !addingAnother"
          >
            <span class="inline-flex items-center gap-1.5"><Plus :size="14" /> Tambah kunci Zernio lain (lanjutan)</span>
            <ChevronDown :size="14" class="transition-transform" :class="addingAnother ? 'rotate-180' : ''" />
          </button>
          <form v-if="addingAnother" class="border-t border-line p-4 space-y-3" @submit.prevent="add">
            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="label text-xs" for="zr-label-extra">Label sambungan</label>
                <input id="zr-label-extra" v-model="form.label" class="input text-sm" required maxlength="60" placeholder="cth. Zernio Kedai 2" />
              </div>
              <div>
                <label class="label text-xs" for="zr-key-extra">Kunci API Zernio</label>
                <input id="zr-key-extra" v-model="form.api_key" class="input font-mono text-sm" type="password" autocomplete="off" required minlength="8" placeholder="sk_…" />
              </div>
            </div>
            <div class="flex gap-2">
              <button class="btn btn-primary btn-sm min-h-9 px-4" :disabled="busy === 'add'">
                <LoaderCircle v-if="busy === 'add'" :size="13" class="motion-safe:animate-spin" /> Tambah kunci
              </button>
              <button type="button" class="btn btn-sm min-h-9" @click="addingAnother = false">Batal</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Step 3: Per-project default accounts -->
      <section v-if="projects.length && targets.length" class="card p-5 space-y-4">
        <div>
          <h3 class="text-sm font-semibold text-fg">Langkah 3 · Pilih akaun mengikut projek</h3>
          <p class="text-xs text-muted mt-0.5">
            Pilih akaun Zernio bagi setiap platform untuk setiap projek. Jika dibiarkan lalai, sistem menggunakan satu-satunya akaun aktif platform tersebut (atau sambungan Meta lama untuk foto/teks tunggal). Setiap akaun yang disambung dikira dalam pelan Zernio.
          </p>
        </div>

        <div class="space-y-4 divide-y divide-line">
          <div v-for="p in projects" :key="p.id" class="pt-4 first:pt-0 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-sm text-fg">{{ p.name }}</span>
              <button
                type="button"
                class="btn btn-sm btn-primary min-h-9 gap-1.5"
                :disabled="busy === `proj:${p.id}`"
                @click="saveProject(p.id)"
              >
                <LoaderCircle v-if="busy === `proj:${p.id}`" :size="13" class="animate-spin" />
                <Check v-else-if="savedProj === p.id" :size="13" />
                {{ savedProj === p.id ? "Disimpan" : "Simpan projek" }}
              </button>
            </div>
            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div v-for="plat in PLATFORMS" :key="plat.id">
                <label class="label text-xs" :for="`pa-${p.id}-${plat.id}`">{{ plat.label }}</label>
                <select
                  :id="`pa-${p.id}-${plat.id}`"
                  :value="projectMap[p.id]?.[plat.id] ?? ''"
                  class="input h-9 text-xs"
                  :disabled="!targetsByPlatform[plat.id].length"
                  @change="projectMap[p.id] = { ...(projectMap[p.id] ?? {}), [plat.id]: ($event.target as HTMLSelectElement).value || undefined }"
                >
                  <option value="">{{ targetsByPlatform[plat.id].length === 1 ? `Lalai (${targetsByPlatform[plat.id][0]!.label})` : "Tiada pilihan / lalai" }}</option>
                  <option v-for="t in targetsByPlatform[plat.id]" :key="t.id" :value="t.id">
                    {{ t.label }} (@{{ t.username }})
                  </option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
