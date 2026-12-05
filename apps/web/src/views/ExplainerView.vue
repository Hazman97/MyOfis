<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Film,
  HelpCircle,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-vue-next";
import {
  RESEARCH_KINDS,
  RESEARCH_LENGTHS,
  researchPrompt,
  type Project,
  type ResearchKind,
} from "@agent-office/shared";
import {
  api,
  ApiError,
  type ExplainerImportResult,
  type ExplainerRequestItem,
  type ExplainerStep,
  type SocialTarget,
  type TtsSettings,
} from "../api/http.ts";
import { isOwner } from "../me.ts";

const KIND_LABELS: Record<ResearchKind, string> = {
  isu: "Isu",
  teknologi: "Teknologi",
  umum: "Umum",
};

const STEP_NODES = [
  { key: "research", label: "Research" },
  { key: "script", label: "Skrip" },
  { key: "approve_script", label: "Lulus skrip" },
  { key: "render", label: "Render" },
  { key: "approve_video", label: "Lulus video" },
  { key: "done", label: "Siap" },
] as const;

function stepIndex(step: ExplainerStep): number {
  switch (step) {
    case "research":
      return 0;
    case "script_review":
      return 2;
    case "rendering":
      return 3;
    case "video_review":
      return 4;
    case "done":
      return 5;
    case "failed":
    case "stopped":
      return -1;
  }
}

// ---------- Card 1: Prompt research ----------
const promptTopic = ref("");
const promptKind = ref<ResearchKind>("isu");
const promptSeconds = ref<number>(60);
const copiedPrompt = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | null = null;

const generatedPrompt = computed(() =>
  researchPrompt({
    topic: promptTopic.value,
    seconds: promptSeconds.value,
    kind: promptKind.value,
  }),
);

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(generatedPrompt.value);
    copiedPrompt.value = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copiedPrompt.value = false), 2500);
  } catch {
    errorBanner.value = "Tak dapat salin automatik — sila pilih teks prompt dan salin secara manual.";
  }
}

// ---------- Card 2: Tampal hasil research ----------
const pasteText = ref("");
const importLength = ref<30 | 45 | 60 | 75 | 90>(60);
const importVoice = ref("");
const importProject = ref("");
const importAccount = ref("");
const importing = ref(false);
const importResult = ref<ExplainerImportResult | null>(null);
const importError = ref("");

watch(promptSeconds, (s) => {
  if (s === 45 || s === 60 || s === 75 || s === 90) importLength.value = s;
});

async function submitImport() {
  importError.value = "";
  importResult.value = null;
  if (!pasteText.value.trim()) {
    importError.value = "Sila tampal jawapan JSON hasil research dulu.";
    return;
  }
  importing.value = true;
  try {
    const res = await api.explainerImport({
      text: pasteText.value,
      length_s: importLength.value,
      voice: importVoice.value || undefined,
      project_id: importProject.value || null,
      tiktok_account: importAccount.value || null,
    });
    importResult.value = res;
    if (res.status === 422) {
      importError.value = res.error || "Kurang daripada 2 fakta berjaya disahkan. Semak sumber di bawah dan cuba lagi.";
      // Keep pasteText so owner can fix and retry
      return;
    }
    pasteText.value = "";
    await loadRequests();
  } catch (err) {
    importError.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    importing.value = false;
  }
}

// ---------- Secondary collapsed form: Biar Cikgu cari sendiri ----------
const autoOpen = ref(false);
const autoTopic = ref("");
const autoTrending = ref(false);
const autoLength = ref<30 | 60 | 90>(60);
const autoVoice = ref("");
const autoProject = ref("");
const autoAccount = ref("");
const autoNotes = ref("");
const startingAuto = ref(false);
const autoError = ref("");

async function submitAuto() {
  autoError.value = "";
  if (!autoTrending.value && !autoTopic.value.trim()) {
    autoError.value = "Sila isi topik atau hidupkan 'Cari topik trending'.";
    return;
  }
  startingAuto.value = true;
  try {
    await api.explainerStart({
      topic: autoTrending.value ? undefined : autoTopic.value.trim(),
      trending: autoTrending.value || undefined,
      length_s: autoLength.value,
      style: "2d",
      voice: autoVoice.value || undefined,
      project_id: autoProject.value || null,
      tiktok_account: autoAccount.value || null,
      notes: autoNotes.value.trim() || undefined,
    });
    autoTopic.value = "";
    autoNotes.value = "";
    await loadRequests();
  } catch (err) {
    autoError.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    startingAuto.value = false;
  }
}

// ---------- Shared dropdown data (TTS, projects, TikTok accounts) ----------
const projects = ref<Project[]>([]);
const tiktokAccounts = ref<SocialTarget[]>([]);
const ttsVoices = ref<string[]>([]);

async function loadOptions() {
  const [projRes, socialRes, intRes] = await Promise.all([
    api.projects().catch(() => ({ projects: [] as Project[] })),
    api.socialAccounts().catch(() => ({ connections: [], targets: [] as SocialTarget[], tiktok: [] as SocialTarget[] })),
    isOwner.value ? api.integrations().catch(() => null) : Promise.resolve(null),
  ]);
  projects.value = projRes.projects;
  tiktokAccounts.value = socialRes.tiktok?.length
    ? socialRes.tiktok
    : socialRes.targets.filter((t) => t.platform === "tiktok");
  const tts: TtsSettings | undefined = intRes?.tts;
  const voices: string[] = [];
  if (tts?.voice) voices.push(tts.voice);
  for (const preset of ["alloy", "nova", "shimmer", "echo", "onyx", "fable"]) {
    if (!voices.includes(preset)) voices.push(preset);
  }
  ttsVoices.value = tts?.base_url || tts?.has_key ? voices : tts?.voice ? [tts.voice] : [];
  if (tts?.voice) {
    if (!importVoice.value) importVoice.value = tts.voice;
    if (!autoVoice.value) autoVoice.value = tts.voice;
  }
}

// ---------- Requests list + 10 s smart polling ----------
const requests = ref<ExplainerRequestItem[]>([]);
const loadingList = ref(true);
const errorBanner = ref("");
const busyId = ref<string | null>(null);

// Inline script edit & reject state keyed by draft id
const editingDraftId = ref<string | null>(null);
const editTitle = ref("");
const editBody = ref("");
const rejectingDraftId = ref<string | null>(null);
const rejectFeedback = ref("");

let pollTimer: ReturnType<typeof setInterval> | null = null;

const hasActiveWork = computed(() =>
  requests.value.some((r) => r.step === "research" || r.step === "rendering"),
);

function syncPolling() {
  if (hasActiveWork.value) {
    if (!pollTimer) {
      pollTimer = setInterval(() => void loadRequests(true), 10_000);
    }
  } else if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function loadRequests(silent = false) {
  if (!silent) loadingList.value = true;
  try {
    const res = await api.explainerRequests();
    requests.value = res.requests;
    syncPolling();
  } catch (err) {
    if (!silent) errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    if (!silent) loadingList.value = false;
  }
}

function startEditScript(item: ExplainerRequestItem) {
  if (!item.script_draft) return;
  rejectingDraftId.value = null;
  editingDraftId.value = item.script_draft.id;
  editTitle.value = item.script_draft.title;
  editBody.value = item.script_draft.meta?.caption || item.script_draft.body;
}

function startRejectScript(item: ExplainerRequestItem) {
  if (!item.script_draft) return;
  editingDraftId.value = null;
  rejectingDraftId.value = item.script_draft.id;
  rejectFeedback.value = "";
}

async function approveDraft(draftId: string, edited?: { title: string; body: string }) {
  errorBanner.value = "";
  busyId.value = draftId;
  try {
    await api.decideDraft(draftId, {
      decision: "approve",
      ...(edited ? { title: edited.title.trim() || undefined, body: edited.body.trim() || undefined } : {}),
    });
    editingDraftId.value = null;
    await loadRequests();
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    busyId.value = null;
  }
}

async function rejectDraft(draftId: string, feedback?: string) {
  errorBanner.value = "";
  busyId.value = draftId;
  try {
    await api.decideDraft(draftId, {
      decision: "reject",
      ...(feedback?.trim() ? { feedback: feedback.trim() } : {}),
    });
    rejectingDraftId.value = null;
    rejectFeedback.value = "";
    await loadRequests();
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    busyId.value = null;
  }
}

async function retryRequest(item: ExplainerRequestItem) {
  errorBanner.value = "";
  busyId.value = item.job_id;
  try {
    // If a script draft was already approved and only rendering failed, retry render directly
    if (item.script_draft && item.script_draft.status === "approved" && !item.video_draft) {
      await api.retryRenderDraft(item.script_draft.id);
      await loadRequests();
      return;
    }
    const req = item.request;
    const len = req?.length_s === 30 || req?.length_s === 90 ? req.length_s : 60;
    await api.explainerStart({
      topic: req?.trending ? undefined : (req?.topic || item.topic).slice(0, 200),
      trending: req?.trending || undefined,
      length_s: len,
      style: "2d",
      voice: req?.voice || undefined,
      project_id: req?.project_id || null,
      tiktok_account: req?.tiktok_account || null,
      notes: req?.notes || undefined,
    });
    await loadRequests();
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    busyId.value = null;
  }
}

function stepBadge(step: ExplainerStep): { label: string; cls: string } {
  switch (step) {
    case "research":
      return { label: "Sedang research", cls: "bg-accent-soft text-accent" };
    case "script_review":
      return { label: "Tunggu lulus skrip", cls: "bg-signal-soft text-signal" };
    case "rendering":
      return { label: "Sedang render", cls: "bg-accent-soft text-accent" };
    case "video_review":
      return { label: "Tunggu lulus video", cls: "bg-signal-soft text-signal" };
    case "done":
      return { label: "Siap", cls: "bg-accent-soft text-accent" };
    case "stopped":
      return { label: "Dihentikan", cls: "bg-signal-soft text-signal" };
    case "failed":
      return { label: "Gagal", cls: "bg-danger-soft text-danger" };
  }
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ms-MY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

onMounted(async () => {
  await Promise.all([loadOptions(), loadRequests()]);
});

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer);
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6 pb-10 overflow-x-hidden">
    <!-- Header -->
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <Film class="h-5 w-5 text-accent shrink-0" />
          <h1 class="text-xl font-semibold tracking-tight text-fg">Video Infografik</h1>
        </div>
        <p class="mt-1 text-sm text-muted">
          Buat video infografik dari hasil research yang disemak fakta, atau biar Cikgu Tech cari topik sendiri.
        </p>
      </div>
      <button
        type="button"
        class="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-fg hover:bg-surface-2 transition-colors"
        :disabled="loadingList"
        @click="loadRequests()"
      >
        <RefreshCw class="h-4 w-4" :class="loadingList && 'animate-spin'" />
        Muat semula
      </button>
    </header>

    <div
      v-if="errorBanner"
      class="flex items-start justify-between gap-3 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger"
    >
      <span class="break-words">{{ errorBanner }}</span>
      <button type="button" class="shrink-0 p-1 hover:opacity-75" @click="errorBanner = ''">
        <X class="h-4 w-4" />
      </button>
    </div>

    <!-- CARD 1: Prompt research -->
    <section class="rounded-2xl border border-line bg-surface p-4 sm:p-5 space-y-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-fg">1. Prompt research</h2>
        <span class="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent">Cara utama</span>
      </div>

      <div class="space-y-3">
        <div>
          <label class="block text-xs font-medium text-muted mb-1.5" for="exp-prompt-topic">Topik video</label>
          <input
            id="exp-prompt-topic"
            v-model="promptTopic"
            type="text"
            maxlength="200"
            placeholder="Contoh: Kenapa Selangor selalu banjir?"
            class="w-full min-h-[44px] rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-fg placeholder:text-muted focus:border-accent focus:outline-none"
          />
        </div>

        <div class="flex flex-wrap items-center gap-4">
          <div class="space-y-1.5">
            <div class="text-xs font-medium text-muted">Jenis topik</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="k in RESEARCH_KINDS"
                :key="k"
                type="button"
                class="min-h-[40px] rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-colors"
                :class="
                  promptKind === k
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-surface-2 text-fg hover:border-accent/60'
                "
                @click="promptKind = k"
              >
                {{ KIND_LABELS[k] }}
              </button>
            </div>
          </div>

          <div class="space-y-1.5">
            <div class="text-xs font-medium text-muted">Tempoh</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="sec in RESEARCH_LENGTHS"
                :key="sec"
                type="button"
                class="min-h-[40px] rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors"
                :class="
                  promptSeconds === sec
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-surface-2 text-fg hover:border-accent/60'
                "
                @click="promptSeconds = sec"
              >
                {{ sec }}s
              </button>
            </div>
          </div>
        </div>

        <div>
          <div class="text-xs font-medium text-muted mb-1.5">Pratonton prompt (baca sahaja)</div>
          <pre
            class="max-h-56 overflow-auto rounded-xl border border-line bg-surface-2 p-3 text-xs leading-relaxed text-fg whitespace-pre-wrap break-words font-mono"
          >{{ generatedPrompt }}</pre>
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center gap-3">
          <button
            type="button"
            class="inline-flex min-h-[46px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink hover:opacity-95 transition-opacity"
            @click="copyPrompt"
          >
            <Check v-if="copiedPrompt" class="h-4 w-4" />
            <Copy v-else class="h-4 w-4" />
            {{ copiedPrompt ? "Disalin ✓" : "Salin prompt" }}
          </button>
          <p class="text-xs text-muted leading-relaxed">
            Tampal dalam Gemini / ChatGPT / Perplexity (yang ada carian web), kemudian salin jawapan JSON dia.
          </p>
        </div>
      </div>
    </section>

    <!-- CARD 2: Tampal hasil research -->
    <section class="rounded-2xl border border-line bg-surface p-4 sm:p-5 space-y-4">
      <h2 class="text-base font-semibold text-fg">2. Tampal hasil research</h2>

      <div>
        <label class="sr-only" for="exp-paste-json">Hasil research JSON</label>
        <textarea
          id="exp-paste-json"
          v-model="pasteText"
          rows="7"
          placeholder="Tampal blok JSON jawapan dari Gemini / ChatGPT / Perplexity di sini..."
          class="w-full rounded-xl border border-line bg-surface-2 p-3.5 text-sm font-mono text-fg placeholder:text-muted focus:border-accent focus:outline-none"
        />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div v-if="ttsVoices.length">
          <label class="block text-xs font-medium text-muted mb-1" for="exp-imp-voice">Suara (TTS)</label>
          <select
            id="exp-imp-voice"
            v-model="importVoice"
            class="w-full min-h-[42px] rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg"
          >
            <option value="">Lalai</option>
            <option v-for="v in ttsVoices" :key="v" :value="v">{{ v }}</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-medium text-muted mb-1" for="exp-imp-proj">Projek (pilihan)</label>
          <select
            id="exp-imp-proj"
            v-model="importProject"
            class="w-full min-h-[42px] rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg"
          >
            <option value="">Umum</option>
            <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-medium text-muted mb-1" for="exp-imp-acc">Akaun TikTok (pilihan)</label>
          <select
            id="exp-imp-acc"
            v-model="importAccount"
            class="w-full min-h-[42px] rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg"
          >
            <option value="">Lalai ejen</option>
            <option v-for="a in tiktokAccounts" :key="a.id" :value="a.id">{{ a.label }}</option>
          </select>
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center gap-3">
        <button
          type="button"
          class="inline-flex min-h-[46px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 transition-opacity"
          :disabled="importing"
          @click="submitImport"
        >
          <Loader2 v-if="importing" class="h-4 w-4 animate-spin" />
          <CheckCircle2 v-else class="h-4 w-4" />
          {{ importing ? "Menyemak sumber..." : "Semak & Buat" }}
        </button>
      </div>

      <div
        v-if="importError"
        class="rounded-xl border border-danger/40 bg-danger-soft px-3.5 py-2.5 text-sm text-danger break-words"
      >
        {{ importError }}
      </div>

      <!-- Per-fact verification result -->
      <div v-if="importResult?.facts.length" class="space-y-2 rounded-xl border border-line bg-surface-2 p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
          <span class="text-fg">
            Hasil semakan sumber: {{ importResult.verified }} / {{ importResult.facts.length }} disahkan
          </span>
          <span v-if="importResult.job_id" class="text-accent">Kerja dimulakan ✓</span>
        </div>
        <ul class="space-y-2">
          <li
            v-for="f in importResult.facts"
            :key="f.index"
            class="flex items-start gap-2.5 rounded-lg border border-line/70 bg-surface px-3 py-2 text-xs"
          >
            <span class="shrink-0 text-sm leading-none mt-0.5" :aria-label="f.verified ? 'Disahkan' : 'Tidak disahkan'">
              {{ f.verified ? "✅" : "❓" }}
            </span>
            <div class="min-w-0 flex-1 space-y-0.5">
              <div class="font-medium text-fg break-words">
                {{ f.claim }} <span class="text-muted">({{ f.value }})</span>
              </div>
              <div v-if="!f.verified && f.reason" class="text-signal">{{ f.reason }}</div>
              <a
                :href="f.source_url"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-accent hover:underline break-all"
              >
                {{ f.source_url }}
                <ExternalLink class="h-3 w-3 shrink-0" />
              </a>
            </div>
          </li>
        </ul>
      </div>
    </section>

    <!-- COLLAPSIBLE SECONDARY FORM: Biar Cikgu cari sendiri -->
    <section class="rounded-2xl border border-line bg-surface overflow-hidden">
      <button
        type="button"
        class="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-left hover:bg-surface-2/60 transition-colors"
        :aria-expanded="autoOpen"
        @click="autoOpen = !autoOpen"
      >
        <div class="flex items-center gap-2 min-w-0">
          <Sparkles class="h-4 w-4 text-accent shrink-0" />
          <span class="text-sm font-semibold text-fg">Atau: biar Cikgu cari sendiri</span>
        </div>
        <ChevronUp v-if="autoOpen" class="h-4 w-4 text-muted shrink-0" />
        <ChevronDown v-else class="h-4 w-4 text-muted shrink-0" />
      </button>

      <div v-if="autoOpen" class="border-t border-line p-4 sm:p-5 space-y-4">
        <label class="inline-flex min-h-[40px] items-center gap-2.5 cursor-pointer select-none">
          <input
            v-model="autoTrending"
            type="checkbox"
            class="h-4 w-4 rounded border-line text-accent focus:ring-accent"
          />
          <span class="text-sm font-medium text-fg">Cari topik trending (7 hari lepas)</span>
        </label>

        <div v-if="!autoTrending">
          <label class="block text-xs font-medium text-muted mb-1.5" for="exp-auto-topic">Topik</label>
          <input
            id="exp-auto-topic"
            v-model="autoTopic"
            type="text"
            maxlength="200"
            placeholder="Contoh: Kenapa Selangor selalu banjir?"
            class="w-full min-h-[44px] rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-fg placeholder:text-muted focus:border-accent focus:outline-none"
          />
        </div>

        <div class="flex flex-wrap gap-5">
          <div class="space-y-1.5">
            <div class="text-xs font-medium text-muted">Tempoh</div>
            <div class="flex gap-1.5">
              <button
                v-for="sec in ([30, 60, 90] as const)"
                :key="sec"
                type="button"
                class="min-h-[40px] rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-colors"
                :class="
                  autoLength === sec
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-line bg-surface-2 text-fg hover:border-accent/60'
                "
                @click="autoLength = sec"
              >
                {{ sec }}s
              </button>
            </div>
          </div>

          <div class="space-y-1.5">
            <div class="text-xs font-medium text-muted">Gaya</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                type="button"
                class="min-h-[40px] rounded-lg border border-accent bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-ink"
              >
                2D
              </button>
              <button
                type="button"
                disabled
                class="min-h-[40px] rounded-lg border border-line bg-surface-2 px-3.5 py-1.5 text-sm font-medium text-muted opacity-60 cursor-not-allowed"
              >
                3D (lepas task 080)
              </button>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div v-if="ttsVoices.length">
            <label class="block text-xs font-medium text-muted mb-1" for="exp-auto-voice">Suara (TTS)</label>
            <select
              id="exp-auto-voice"
              v-model="autoVoice"
              class="w-full min-h-[42px] rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg"
            >
              <option value="">Lalai</option>
              <option v-for="v in ttsVoices" :key="v" :value="v">{{ v }}</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-muted mb-1" for="exp-auto-proj">Projek (pilihan)</label>
            <select
              id="exp-auto-proj"
              v-model="autoProject"
              class="w-full min-h-[42px] rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg"
            >
              <option value="">Umum</option>
              <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-muted mb-1" for="exp-auto-acc">Akaun TikTok (pilihan)</label>
            <select
              id="exp-auto-acc"
              v-model="autoAccount"
              class="w-full min-h-[42px] rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg"
            >
              <option value="">Lalai ejen</option>
              <option v-for="a in tiktokAccounts" :key="a.id" :value="a.id">{{ a.label }}</option>
            </select>
          </div>
        </div>

        <div>
          <label class="block text-xs font-medium text-muted mb-1" for="exp-auto-notes">Nota tambahan (pilihan)</label>
          <textarea
            id="exp-auto-notes"
            v-model="autoNotes"
            rows="2"
            maxlength="500"
            placeholder="Contoh: Fokus kepada kesan untuk keluarga di Lembah Klang."
            class="w-full rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-fg placeholder:text-muted focus:border-accent focus:outline-none"
          />
        </div>

        <div v-if="autoError" class="rounded-xl border border-danger/40 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
          {{ autoError }}
        </div>

        <button
          type="button"
          class="inline-flex min-h-[46px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-accent px-6 py-2.5 text-sm font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
          :disabled="startingAuto"
          @click="submitAuto"
        >
          <Loader2 v-if="startingAuto" class="h-4 w-4 animate-spin" />
          {{ startingAuto ? "Memulakan..." : "Buat" }}
        </button>
      </div>
    </section>

    <!-- REQUESTS LIST -->
    <section class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-fg">Senarai permintaan video</h2>
        <span v-if="hasActiveWork" class="inline-flex items-center gap-1.5 text-xs text-accent">
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
          Kemas kini automatik setiap 10s
        </span>
      </div>

      <div
        v-if="!loadingList && !requests.length"
        class="rounded-2xl border border-dashed border-line bg-surface p-8 text-center text-sm text-muted"
      >
        Belum ada permintaan video infografik. Salin prompt di atas atau buka "biar Cikgu cari sendiri" untuk mula.
      </div>

      <article
        v-for="item in requests"
        :key="item.job_id"
        class="rounded-2xl border border-line bg-surface p-4 sm:p-5 space-y-4"
      >
        <!-- Card header -->
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <h3 class="text-base font-semibold text-fg break-words">{{ item.topic }}</h3>
            <div class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>{{ fmtTime(item.created_at) }}</span>
              <RouterLink
                v-if="item.run_id"
                :to="`/runs/${item.run_id}`"
                class="text-accent hover:underline font-medium"
              >
                lihat log
              </RouterLink>
            </div>
          </div>
          <span
            class="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold"
            :class="stepBadge(item.step).cls"
          >
            {{ stepBadge(item.step).label }}
          </span>
        </div>

        <!-- Step bar -->
        <ol class="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Langkah video">
          <li
            v-for="(node, idx) in STEP_NODES"
            :key="node.key"
            class="inline-flex items-center gap-1.5"
          >
            <span
              class="rounded-md px-2 py-1 font-medium transition-colors"
              :class="
                item.step === 'failed'
                  ? 'bg-danger-soft text-danger'
                  : item.step === 'stopped'
                    ? 'bg-signal-soft text-signal'
                    : stepIndex(item.step) === idx
                      ? 'bg-accent text-accent-ink font-semibold'
                      : stepIndex(item.step) > idx
                        ? 'bg-accent-soft text-accent'
                        : 'bg-surface-2 text-muted border border-line/60'
              "
            >
              {{ node.label }}
            </span>
            <span v-if="idx < STEP_NODES.length - 1" class="text-muted" aria-hidden="true">→</span>
          </li>
        </ol>

        <!-- SCRIPT REVIEW INLINE -->
        <div
          v-if="item.step === 'script_review' && item.script_draft"
          class="space-y-3 rounded-xl border border-line bg-surface-2 p-3.5 sm:p-4"
        >
          <div class="text-xs font-semibold uppercase tracking-wide text-muted">Semak skrip</div>

          <!-- Scenes -->
          <div v-if="item.script_draft.meta?.script" class="space-y-2 text-sm">
            <div v-if="item.script_draft.meta.script.hook" class="rounded-lg bg-surface p-2.5 border border-line/60">
              <div class="text-[11px] font-semibold uppercase text-accent">Hook (3s pertama)</div>
              <p class="mt-0.5 text-fg break-words">{{ item.script_draft.meta.script.hook }}</p>
            </div>

            <div
              v-for="(sc, sIdx) in item.script_draft.meta.script.scenes"
              :key="sc.id || sIdx"
              class="rounded-lg bg-surface p-2.5 border border-line/60 space-y-1"
            >
              <div class="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-muted">
                <span>Babak {{ sIdx + 1 }}</span>
                <span v-if="sc.on_screen" class="text-accent">{{ sc.on_screen }}</span>
              </div>
              <p class="text-fg break-words">{{ sc.narration }}</p>
            </div>

            <div v-if="item.script_draft.meta.script.outro" class="rounded-lg bg-surface p-2.5 border border-line/60">
              <div class="text-[11px] font-semibold uppercase text-muted">Penutup</div>
              <p class="mt-0.5 text-fg break-words">{{ item.script_draft.meta.script.outro }}</p>
            </div>
          </div>

          <!-- Caption -->
          <div class="rounded-lg bg-surface p-2.5 border border-line/60 text-xs space-y-1">
            <div class="font-semibold text-muted">Kapsyen</div>
            <p class="whitespace-pre-wrap text-fg break-words">
              {{ item.script_draft.meta?.caption || item.script_draft.body }}
            </p>
          </div>

          <!-- Sources -->
          <div
            v-if="item.script_draft.meta?.fact_sheet?.length || item.script_draft.meta?.script?.sources?.length"
            class="text-xs space-y-1"
          >
            <div class="font-semibold text-muted">Sumber</div>
            <ul class="space-y-1">
              <li
                v-for="(fs, fIdx) in item.script_draft.meta?.fact_sheet ?? []"
                :key="fIdx"
                class="text-muted break-words"
              >
                • <span class="text-fg">{{ fs.claim }}</span> ({{ fs.value }}) —
                <a
                  v-if="fs.source_url"
                  :href="fs.source_url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-accent hover:underline break-all"
                >
                  {{ fs.title || fs.source_url }}
                </a>
              </li>
              <li
                v-for="(src, srcIdx) in !item.script_draft.meta?.fact_sheet?.length
                  ? (item.script_draft.meta?.script?.sources ?? [])
                  : []"
                :key="'s' + srcIdx"
                class="text-muted break-words"
              >
                • {{ src }}
              </li>
            </ul>
          </div>

          <!-- Inline Edit form -->
          <div v-if="editingDraftId === item.script_draft.id" class="space-y-2.5 pt-1">
            <input
              v-model="editTitle"
              type="text"
              class="w-full min-h-[42px] rounded-xl border border-line bg-surface px-3 text-sm text-fg"
              placeholder="Tajuk"
            />
            <textarea
              v-model="editBody"
              rows="4"
              class="w-full rounded-xl border border-line bg-surface p-3 text-sm text-fg"
              placeholder="Kapsyen / teks skrip"
            />
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="min-h-[42px] rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
                :disabled="busyId === item.script_draft.id"
                @click="approveDraft(item.script_draft.id, { title: editTitle, body: editBody })"
              >
                Simpan & Lulus
              </button>
              <button
                type="button"
                class="min-h-[42px] rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-fg"
                @click="editingDraftId = null"
              >
                Batal
              </button>
            </div>
          </div>

          <!-- Inline Reject + comment form -->
          <div v-else-if="rejectingDraftId === item.script_draft.id" class="space-y-2.5 pt-1">
            <textarea
              v-model="rejectFeedback"
              rows="3"
              placeholder="Tulis komen untuk Cikgu Tech baiki skrip..."
              class="w-full rounded-xl border border-line bg-surface p-3 text-sm text-fg"
            />
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="min-h-[42px] rounded-xl bg-danger px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                :disabled="busyId === item.script_draft.id"
                @click="rejectDraft(item.script_draft.id, rejectFeedback)"
              >
                Hantar komen & Tolak
              </button>
              <button
                type="button"
                class="min-h-[42px] rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-fg"
                @click="rejectingDraftId = null"
              >
                Batal
              </button>
            </div>
          </div>

          <!-- Action buttons -->
          <div v-else class="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              class="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
              :disabled="busyId === item.script_draft.id"
              @click="approveDraft(item.script_draft.id)"
            >
              <Check class="h-4 w-4" />
              Lulus
            </button>
            <button
              type="button"
              class="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-fg hover:bg-surface-2"
              @click="startEditScript(item)"
            >
              <Pencil class="h-4 w-4" />
              Edit
            </button>
            <button
              type="button"
              class="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-danger/40 bg-danger-soft px-4 py-2 text-sm font-medium text-danger hover:bg-danger-soft"
              @click="startRejectScript(item)"
            >
              <HelpCircle class="h-4 w-4" />
              Tolak + komen
            </button>
          </div>
        </div>

        <!-- VIDEO REVIEW INLINE -->
        <div
          v-if="item.step === 'video_review' && item.video_draft"
          class="space-y-3 rounded-xl border border-line bg-surface-2 p-3.5 sm:p-4"
        >
          <div class="text-xs font-semibold uppercase tracking-wide text-muted">Semak video</div>
          <video
            v-if="item.video_draft.video_upload_id"
            :src="`/api/uploads/${item.video_draft.video_upload_id}`"
            controls
            playsinline
            class="max-h-96 w-full rounded-xl bg-surface border border-line"
          />
          <p class="whitespace-pre-wrap text-xs text-fg break-words">{{ item.video_draft.body }}</p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
              :disabled="busyId === item.video_draft.id"
              @click="approveDraft(item.video_draft.id)"
            >
              <Check class="h-4 w-4" />
              Lulus
            </button>
            <button
              type="button"
              class="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-danger/40 bg-danger-soft px-4 py-2 text-sm font-medium text-danger hover:bg-danger-soft disabled:opacity-50"
              :disabled="busyId === item.video_draft.id"
              @click="rejectDraft(item.video_draft.id)"
            >
              <X class="h-4 w-4" />
              Tolak
            </button>
          </div>
        </div>

        <!-- DONE -->
        <div
          v-if="item.step === 'done' && item.video_draft"
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent-soft px-3.5 py-2.5 text-xs text-accent"
        >
          <span>Video sudah diluluskan dan masuk giliran / draf siap.</span>
          <RouterLink to="/drafts" class="font-semibold underline">Buka Drafts</RouterLink>
        </div>

        <!-- FAILED OR STOPPED -->
        <div
          v-if="item.step === 'failed' || item.step === 'stopped'"
          class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-sm"
          :class="
            item.step === 'stopped'
              ? 'border-signal/40 bg-signal-soft text-signal'
              : 'border-danger/40 bg-danger-soft text-danger'
          "
        >
          <p class="break-words">{{ item.error || "Permintaan ini tidak dapat diselesaikan." }}</p>
          <button
            type="button"
            class="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-4 py-2 text-xs font-semibold text-fg hover:bg-surface-2 disabled:opacity-50"
            :disabled="busyId === item.job_id"
            @click="retryRequest(item)"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            Cuba lagi
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
