<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { useRoute } from "vue-router";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  FileVideo,
  Hash,
  Layers,
  LoaderCircle,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-vue-next";
import { CAPTION_MAX_CHARS, applyHashtags, captionCounter, type ContentDraft, type HashtagSet } from "@agent-office/shared";
import PageHeader from "../components/PageHeader.vue";
import PostPreview from "../components/PostPreview.vue";
import { api, type SocialTarget, type VideoListItem } from "../api/http.ts";
import { fmtBytes, fmtDateTime } from "../format.ts";

/**
 * Quick Post (/post, Tasks 047 & 048):
 * - Single tab: drop/pick video -> TikTok account(s) -> Compress -> Caption (+ AI) -> Queue / Now / Schedule / Draft.
 * - Bulk tab: drop up to 20 videos (sequential resumable parts upload) -> max 2 HD at once -> AI caption -> Queue / Daily / Draft.
 */
const route = useRoute();
const tab = ref<"single" | "bulk">(route.query.tab === "bulk" ? "bulk" : "single");

const tiktokAccounts = ref<SocialTarget[]>([]);
const recentVideos = ref<VideoListItem[]>([]);
const selectedAccounts = ref<string[]>([]);
const accountQueues = reactive<Record<string, { next: string[]; hasSlots: boolean; paused: boolean }>>({});

// Single tab state
const selectedUploadId = ref("");
const selectedUploadName = ref("");
const sendOriginal = ref(false);
const applyBrand = ref(false);
const brandProjectId = ref("");
const brandProjects = ref<{ id: string; name: string; brandEnabled: boolean }[]>([]);
const caption = ref("");
const aiNotes = ref("");
const hashtagMenuOpen = ref(false);
const tiktokHashtagSets = ref<(HashtagSet & { projectName: string })[]>([]);
const hashtagWarnings = ref<string[]>([]);

async function loadHashtagSets() {
  const pr = await api.projects().catch(() => null);
  if (!pr) return;
  const out: (HashtagSet & { projectName: string })[] = [];
  const bp: { id: string; name: string; brandEnabled: boolean }[] = [];
  await Promise.all(
    pr.projects.map(async (p) => {
      const b = await api.brief(p.id).catch(() => null);
      const v = b?.brief?.brand?.video;
      const brandEnabled = Boolean(v?.watermark?.enabled || v?.intro?.enabled || v?.outro?.enabled);
      bp.push({ id: p.id, name: p.name, brandEnabled });
      for (const s of (b?.brief?.hashtag_sets ?? []) as HashtagSet[]) {
        if (!s.platforms?.length || s.platforms.includes("tiktok")) {
          out.push({ ...s, projectName: p.name });
        }
      }
    }),
  );
  tiktokHashtagSets.value = out;
  brandProjects.value = bp;
  const firstEnabled = bp.find((x) => x.brandEnabled);
  if (firstEnabled) {
    brandProjectId.value = firstEnabled.id;
    applyBrand.value = true;
  } else if (bp.length === 1) {
    brandProjectId.value = bp[0]!.id;
  }
}

function insertQuickHashtagSet(set: HashtagSet) {
  const res = applyHashtags(caption.value, set.tags, "tiktok");
  caption.value = res.caption;
  hashtagWarnings.value = res.warnings;
  hashtagMenuOpen.value = false;
}
const when = ref<"queue" | "now" | "schedule" | "draft">("now");
const scheduleLocal = ref("");

const uploading = ref(false);
const uploadPct = ref(0);
const aiBusy = ref(false);
const submitting = ref(false);
const error = ref("");

// Single active post tracking
const activeJobId = ref<string | null>(null);
const activeJobStatus = ref<string>("");
const activeJobError = ref<string | null>(null);
const resultDrafts = ref<ContentDraft[]>([]);
let pollTimer: ReturnType<typeof setInterval> | null = null;
let capPollTimer: ReturnType<typeof setInterval> | null = null;

// Bulk tab state
interface BulkLocalFile {
  key: string;
  file: File | null;
  name: string;
  size: number;
  upload_id: string | null;
  upload_pct: number;
  upload_error: string | null;
  caption: string;
}
const bulkFiles = ref<BulkLocalFile[]>([]);
const bulkCompress = ref(true);
const bulkAiCaption = ref(true);
const bulkNotes = ref("");
const bulkPostAnyway = ref(false);
const bulkWhen = ref<"queue" | "daily" | "draft">("queue");
const bulkStartDate = ref(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
const bulkDailyTime = ref("20:00");
const bulkUploading = ref(false);
const bulkSubmitting = ref(false);
const bulkBatchId = ref<string | null>(null);
const bulkSetId = ref<string | null>(null);
const bulkItems = ref<
  {
    index: number;
    upload_id: string;
    name: string;
    status: "queued" | "compressing" | "caption" | "ready" | "skipped_duplicate" | "failed";
    caption: string;
    draft_ids: string[];
    error: string | null;
    warning: string | null;
  }[]
>([]);
const bulkDrafts = ref<ContentDraft[]>([]);
let bulkPollTimer: ReturnType<typeof setInterval> | null = null;

const primaryAccountId = computed(() => selectedAccounts.value[0] ?? null);
const primaryAccount = computed(() => tiktokAccounts.value.find((a) => a.id === primaryAccountId.value) ?? null);
const primaryQueue = computed(() => (primaryAccountId.value ? accountQueues[primaryAccountId.value] ?? null : null));
const nextSlotLabel = computed(() => (primaryQueue.value?.next[0] ? fmtDateTime(primaryQueue.value.next[0]) : null));

const counter = computed(() => captionCounter(caption.value, CAPTION_MAX_CHARS.tiktok));
const canSubmit = computed(
  () =>
    !!selectedUploadId.value &&
    selectedAccounts.value.length > 0 &&
    !counter.value.over &&
    !uploading.value &&
    !submitting.value &&
    (when.value !== "schedule" || !!scheduleLocal.value) &&
    (when.value !== "queue" || !!nextSlotLabel.value),
);

const canSubmitBulk = computed(
  () =>
    bulkFiles.value.length > 0 &&
    selectedAccounts.value.length > 0 &&
    !bulkUploading.value &&
    !bulkSubmitting.value &&
    (bulkWhen.value !== "queue" || !!nextSlotLabel.value) &&
    (bulkWhen.value !== "daily" || (!!bulkStartDate.value && !!bulkDailyTime.value)),
);

async function loadAccountQueues(accounts: SocialTarget[]) {
  await Promise.all(
    accounts.map(async (acc) => {
      const q = await api.getQueue(acc.id).catch(() => null);
      accountQueues[acc.id] = {
        next: q?.next ?? [],
        hasSlots: (q?.queue.slots.length ?? 0) > 0,
        paused: q?.queue.paused ?? false,
      };
    }),
  );
}

async function load() {
  const [sa, vids] = await Promise.all([api.socialAccounts(), api.videos()]);
  tiktokAccounts.value = sa.tiktok ?? (sa.targets ?? []).filter((t) => t.platform === "tiktok");
  recentVideos.value = vids.videos.slice(0, 12);
  if (tiktokAccounts.value.length === 1 && !selectedAccounts.value.length) {
    selectedAccounts.value = [tiktokAccounts.value[0]!.id];
  }
  await loadAccountQueues(tiktokAccounts.value);
  // Default to "Masuk queue" when the chosen account has active queue slots
  if (primaryQueue.value?.hasSlots && !primaryQueue.value.paused && primaryQueue.value.next.length) {
    when.value = "queue";
  }
}

onMounted(() => {
  load().catch((e) => (error.value = (e as Error).message));
  void loadHashtagSets();
});

watch(
  () => route.query.tab,
  (t) => {
    if (t === "bulk") tab.value = "bulk";
    else if (t === "single") tab.value = "single";
  },
);

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
  if (capPollTimer) clearInterval(capPollTimer);
  if (bulkPollTimer) clearInterval(bulkPollTimer);
});

function toggleAccount(id: string) {
  if (selectedAccounts.value.includes(id)) {
    selectedAccounts.value = selectedAccounts.value.filter((x) => x !== id);
  } else {
    selectedAccounts.value = [...selectedAccounts.value, id];
  }
}

function pickRecent(v: VideoListItem) {
  selectedUploadId.value = v.id;
  selectedUploadName.value = v.name;
  error.value = "";
}

async function onFileChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  uploading.value = true;
  uploadPct.value = 0;
  error.value = "";
  try {
    const up = await api.uploadVideo(file, (p) => (uploadPct.value = Math.round(p * 100)));
    selectedUploadId.value = up.id;
    selectedUploadName.value = up.name;
    const vids = await api.videos().catch(() => null);
    if (vids) recentVideos.value = vids.videos.slice(0, 12);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    uploading.value = false;
  }
}

async function writeWithAi() {
  if (!selectedUploadId.value) return;
  aiBusy.value = true;
  error.value = "";
  try {
    const { job_id } = await api.quickPostCaption(selectedUploadId.value, aiNotes.value.trim());
    if (capPollTimer) clearInterval(capPollTimer);
    capPollTimer = setInterval(async () => {
      try {
        const st = await api.quickPostCaptionStatus(job_id);
        if (st.status === "done") {
          if (st.caption) caption.value = st.caption;
          aiBusy.value = false;
          if (capPollTimer) clearInterval(capPollTimer);
        } else if (st.status === "failed" || st.status === "cancelled") {
          error.value = st.error || "Penjanaan kapsyen AI gagal.";
          aiBusy.value = false;
          if (capPollTimer) clearInterval(capPollTimer);
        }
      } catch (err) {
        error.value = (err as Error).message;
        aiBusy.value = false;
        if (capPollTimer) clearInterval(capPollTimer);
      }
    }, 1500);
  } catch (err) {
    error.value = (err as Error).message;
    aiBusy.value = false;
  }
}

function startPolling(jobId: string) {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const st = await api.quickPostStatus(jobId);
      activeJobStatus.value = st.status;
      activeJobError.value = st.error;
      resultDrafts.value = st.drafts;
      const donePosting =
        st.status === "failed" ||
        st.status === "cancelled" ||
        (st.status === "done" &&
          (!!st.error ||
            (st.drafts.length > 0 &&
              st.drafts.every((d) => d.status === "published" || d.status === "draft" || !!d.publish_at || !!d.publish_error))));
      if (donePosting && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    } catch {
      // keep polling on transient error
    }
  }, 1500);
}

async function submit() {
  if (!canSubmit.value) return;
  submitting.value = true;
  error.value = "";
  activeJobId.value = null;
  activeJobStatus.value = "";
  activeJobError.value = null;
  resultDrafts.value = [];

  try {
    const publishAt = when.value === "schedule" ? new Date(scheduleLocal.value).toISOString() : null;
    const res = await api.quickPost({
      upload_id: selectedUploadId.value,
      accounts: selectedAccounts.value,
      caption: caption.value.trim(),
      compress: !sendOriginal.value,
      brand: !sendOriginal.value ? applyBrand.value : false,
      project_id: brandProjectId.value || null,
      when: when.value,
      publish_at: publishAt,
    });
    if (res.job_id) {
      activeJobId.value = res.job_id;
      activeJobStatus.value = "queued";
      startPolling(res.job_id);
    } else if (res.drafts) {
      resultDrafts.value = res.drafts;
      activeJobStatus.value = "done";
      await loadAccountQueues(tiktokAccounts.value);
    }
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

// ---------------------------------------------------------------- Bulk helpers

function onBulkFilesChange(e: Event) {
  const list = Array.from((e.target as HTMLInputElement).files ?? []);
  if (!list.length) return;
  const remaining = Math.max(0, 20 - bulkFiles.value.length);
  for (const file of list.slice(0, remaining)) {
    bulkFiles.value.push({
      key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      name: file.name,
      size: file.size,
      upload_id: null,
      upload_pct: 0,
      upload_error: null,
      caption: "",
    });
  }
  (e.target as HTMLInputElement).value = "";
}

function addRecentToBulk(v: VideoListItem) {
  if (bulkFiles.value.length >= 20) return;
  if (bulkFiles.value.some((f) => f.upload_id === v.id)) return;
  bulkFiles.value.push({
    key: `rec-${v.id}`,
    file: null,
    name: v.name,
    size: v.size,
    upload_id: v.id,
    upload_pct: 100,
    upload_error: null,
    caption: "",
  });
}

function removeBulkFile(idx: number) {
  bulkFiles.value.splice(idx, 1);
}

async function uploadBulkSequentially(): Promise<boolean> {
  bulkUploading.value = true;
  let allOk = true;
  try {
    for (const item of bulkFiles.value) {
      if (item.upload_id || !item.file) continue;
      item.upload_error = null;
      try {
        const up = await api.uploadVideo(item.file, (p) => (item.upload_pct = Math.round(p * 100)));
        item.upload_id = up.id;
        item.upload_pct = 100;
      } catch (err) {
        item.upload_error = (err as Error).message;
        allOk = false;
      }
    }
  } finally {
    bulkUploading.value = false;
  }
  return allOk;
}

function startBulkPolling(batchId: string) {
  if (bulkPollTimer) clearInterval(bulkPollTimer);
  bulkPollTimer = setInterval(async () => {
    try {
      const st = await api.bulkQuickPostStatus(batchId);
      bulkItems.value = st.batch.items;
      bulkDrafts.value = st.drafts;
      const done = st.batch.items.every((i) => i.status === "ready" || i.status === "failed" || i.status === "skipped_duplicate");
      if (done && bulkPollTimer) {
        clearInterval(bulkPollTimer);
        bulkPollTimer = null;
        await loadAccountQueues(tiktokAccounts.value);
      }
    } catch {
      // ignore transient error
    }
  }, 1500);
}

async function submitBulk() {
  if (!canSubmitBulk.value) return;
  error.value = "";
  const uploaded = await uploadBulkSequentially();
  const readyIds = bulkFiles.value.map((f) => f.upload_id).filter((id): id is string => !!id);
  if (!readyIds.length || !uploaded) {
    error.value = "Sebahagian video gagal dimuat naik. Tekan butang sekali lagi untuk cuba semula fail yang gagal.";
    return;
  }

  bulkSubmitting.value = true;
  try {
    const captions: Record<string, string> = {};
    for (const f of bulkFiles.value) {
      if (f.upload_id && f.caption.trim()) captions[f.upload_id] = f.caption.trim();
    }
    const res = await api.bulkQuickPost({
      upload_ids: readyIds,
      accounts: selectedAccounts.value,
      compress: bulkCompress.value,
      brand: bulkCompress.value ? applyBrand.value : false,
      project_id: brandProjectId.value || null,
      ai_caption: bulkAiCaption.value,
      notes: bulkNotes.value.trim(),
      captions,
      when: bulkWhen.value,
      ...(bulkWhen.value === "daily" ? { start_date: bulkStartDate.value, daily_time: bulkDailyTime.value } : {}),
      post_anyway: bulkPostAnyway.value,
    });
    bulkBatchId.value = res.batch.id;
    bulkSetId.value = res.batch.set_id;
    bulkItems.value = res.batch.items;
    startBulkPolling(res.batch.id);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    bulkSubmitting.value = false;
  }
}

async function retryBulkRow(index: number) {
  if (!bulkBatchId.value) return;
  try {
    await api.retryBulkItem(bulkBatchId.value, index);
    startBulkPolling(bulkBatchId.value);
  } catch (err) {
    error.value = (err as Error).message;
  }
}

function bulkRowProgress(status: string): number {
  if (status === "queued") return 15;
  if (status === "compressing") return 45;
  if (status === "caption") return 75;
  if (status === "ready") return 100;
  return 100;
}

function bulkStatusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: "Menunggu giliran",
    compressing: "Memampatkan HD…",
    caption: "Menulis kapsyen AI…",
    ready: "Siap",
    skipped_duplicate: "Dilangkau (pendua)",
    failed: "Gagal",
  };
  return map[status] ?? status;
}

function draftStatusLabel(d: ContentDraft): string {
  if (d.status === "published") return "Disiarkan";
  if (d.publish_error) return "Gagal";
  if (d.publish_at) return `Dijadualkan (${fmtDateTime(d.publish_at)})`;
  if (d.status === "approved" || d.status === "edited") return "Sedang dihantar…";
  return "Disimpan sebagai draf";
}
</script>

<template>
  <div class="mx-auto max-w-3xl pb-12 space-y-6">
    <PageHeader sign="Work" title="Quick Post" subtitle="Pilih video → compress HD → kapsyen → masuk queue atau terus post ke TikTok." />

    <!-- Mode Tabs: Single vs Bulk -->
    <div class="inline-flex rounded-xl border border-line bg-surface p-1 gap-1">
      <button
        type="button"
        class="rounded-lg px-4 py-2 text-xs font-semibold transition-colors"
        :class="tab === 'single' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-fg'"
        @click="tab = 'single'"
      >
        Satu video
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors"
        :class="tab === 'bulk' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-fg'"
        @click="tab = 'bulk'"
      >
        <Layers :size="13" /> Bulk (sehingga 20 video)
      </button>
    </div>

    <div v-if="error" class="rounded-xl border border-danger/30 bg-danger-soft p-3.5 text-sm text-danger flex items-start gap-2" role="alert">
      <AlertTriangle :size="16" class="shrink-0 mt-0.5" />
      <span>{{ error }}</span>
    </div>

    <!-- ============================= SINGLE TAB ============================= -->
    <template v-if="tab === 'single'">
      <!-- Step 1: Video -->
      <section class="card p-5 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">1</span>
            <h2 class="text-sm font-semibold text-fg">Video</h2>
          </div>
          <span v-if="selectedUploadName" class="chip chip-sm text-xs font-medium text-accent">{{ selectedUploadName }}</span>
        </div>

        <label class="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-surface-2/30 p-6 text-center cursor-pointer hover:border-accent/60 transition-colors">
          <Upload :size="22" class="text-accent" />
          <span class="text-sm font-medium text-fg">
            {{ uploading ? `Memuat naik… ${uploadPct}%` : "Pilih atau lepas fail video di sini" }}
          </span>
          <span class="text-xs text-muted">MP4 / MOV / WebM (sehingga 2 GB)</span>
          <input type="file" accept="video/*" class="sr-only" :disabled="uploading" @change="onFileChange" />
        </label>

        <div v-if="recentVideos.length" class="space-y-2">
          <div class="text-xs font-medium text-muted">Atau pilih video terkini:</div>
          <div class="grid gap-2 sm:grid-cols-2">
            <button
              v-for="v in recentVideos"
              :key="v.id"
              type="button"
              class="flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors"
              :class="selectedUploadId === v.id ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
              @click="pickRecent(v)"
            >
              <FileVideo :size="16" class="shrink-0 text-accent" />
              <div class="min-w-0 flex-1">
                <div class="truncate text-xs font-medium text-fg">{{ v.name }}</div>
                <div class="text-[11px] text-muted">{{ fmtBytes(v.size) }}</div>
              </div>
              <Check v-if="selectedUploadId === v.id" :size="14" class="shrink-0 text-accent" />
            </button>
          </div>
        </div>
      </section>

      <!-- Step 2: Akaun -->
      <section class="card p-5 space-y-3">
        <div class="flex items-center gap-2">
          <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">2</span>
          <h2 class="text-sm font-semibold text-fg">Akaun TikTok</h2>
        </div>

        <div v-if="tiktokAccounts.length" class="flex flex-wrap gap-2">
          <button
            v-for="acc in tiktokAccounts"
            :key="acc.id"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors"
            :class="selectedAccounts.includes(acc.id) ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-fg hover:bg-surface-2'"
            @click="toggleAccount(acc.id)"
          >
            <Check v-if="selectedAccounts.includes(acc.id)" :size="13" />
            <span>{{ acc.label }}</span>
            <span v-if="acc.username" class="opacity-75">@{{ acc.username }}</span>
          </button>
        </div>
        <div v-else class="rounded-xl border border-line bg-surface-2/30 p-3.5 text-xs text-muted flex flex-wrap items-center justify-between gap-2">
          <span>Belum ada akaun TikTok yang aktif.</span>
          <RouterLink to="/settings/social" class="btn btn-primary btn-sm">Sambung TikTok di Settings</RouterLink>
        </div>
      </section>

      <!-- Step 3: Compress -->
      <section class="card p-5 space-y-3">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">3</span>
            <h2 class="text-sm font-semibold text-fg">Compress Video HD</h2>
          </div>
          <span class="chip chip-sm text-[11px]" :class="!sendOriginal ? 'bg-accent-soft text-accent' : 'text-muted'">
            {{ !sendOriginal ? "Aktif (0 token)" : "Fail asal" }}
          </span>
        </div>

        <p class="text-xs text-muted leading-relaxed">
          Secara lalai, MyOfis mengoptimumkan video anda kepada <strong>TikTok HD (1080×1920, H.264)</strong> secara terus tanpa menggunakan token AI.
        </p>

        <label class="inline-flex items-center gap-2.5 text-xs font-medium text-fg cursor-pointer select-none">
          <input v-model="sendOriginal" type="checkbox" class="size-4 accent-accent rounded" />
          <span>Hantar fail asal (hanya dibenarkan jika H.264, 3 s – 10 min, ≤ 4 GB)</span>
        </label>

        <div v-if="!sendOriginal && brandProjects.length" class="flex flex-wrap items-center gap-2.5 pt-1 border-t border-line/60">
          <label class="inline-flex items-center gap-2 text-xs font-medium text-fg cursor-pointer select-none">
            <input v-model="applyBrand" type="checkbox" class="size-4 accent-accent rounded" />
            <span>Letak logo (watermark &amp; kad jenama)</span>
          </label>
          <select v-if="applyBrand && brandProjects.length > 1" v-model="brandProjectId" class="input h-8 w-auto text-xs bg-surface">
            <option v-for="p in brandProjects" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
      </section>

      <!-- Step 4: Caption -->
      <section class="card p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">4</span>
            <h2 class="text-sm font-semibold text-fg">Kapsyen</h2>
          </div>
          <span class="font-mono text-xs tabular-nums" :class="counter.over ? 'text-danger font-semibold' : 'text-muted'">
            {{ counter.count }} / {{ counter.max }}
          </span>
        </div>

        <textarea
          v-model="caption"
          rows="4"
          class="input text-sm leading-relaxed"
          placeholder="Tulis kapsyen TikTok anda di sini (atau tekan Tulis dengan AI)…"
        />

        <div class="flex flex-col sm:flex-row gap-2">
          <input
            v-model="aiNotes"
            type="text"
            class="input h-9 text-xs flex-1"
            placeholder="Nota ringkas untuk AI (pilihan, cth. promo kopi RM5 hujung minggu)"
          />
          <div class="relative flex gap-2 shrink-0">
            <button type="button" class="btn btn-sm min-h-9 gap-1" @click="hashtagMenuOpen = !hashtagMenuOpen">
              <Hash :size="13" class="text-accent" />
              <span>#</span>
            </button>
            <div
              v-if="hashtagMenuOpen"
              class="absolute right-0 bottom-11 z-20 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-card space-y-1"
            >
              <button
                v-for="s in tiktokHashtagSets"
                :key="`${s.projectName}-${s.name}`"
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-surface-2"
                @click="insertQuickHashtagSet(s)"
              >
                <span class="min-w-0 truncate font-medium text-fg">{{ s.name }} <span class="text-muted font-normal">· {{ s.projectName }}</span></span>
                <span class="font-mono text-[10px] text-muted shrink-0">{{ s.tags.length }}</span>
              </button>
              <div v-if="!tiktokHashtagSets.length" class="px-2.5 py-2 text-[11px] text-muted">
                Tiada set hashtag TikTok. Tambah di Projects → Brief.
              </div>
            </div>
            <button
              type="button"
              class="btn btn-sm min-h-9 gap-1.5"
              :disabled="!selectedUploadId || aiBusy"
              @click="writeWithAi"
            >
              <LoaderCircle v-if="aiBusy" :size="13" class="motion-safe:animate-spin" />
              <Sparkles v-else :size="13" class="text-accent" />
              <span>{{ aiBusy ? "Menulis…" : "Tulis dengan AI" }}</span>
            </button>
          </div>
        </div>
        <p v-for="(w, wi) in hashtagWarnings" :key="wi" class="text-xs text-signal">{{ w }}</p>

        <!-- Live TikTok phone preview (Task 056) -->
        <div v-if="caption.trim() || selectedUploadId" class="pt-2 border-t border-line/60">
          <div class="text-xs font-medium text-muted mb-2">Pratonton TikTok</div>
          <PostPreview
            :draft="{ kind: 'social', platform: 'tiktok', title: '', body: caption, meta: { video_upload_id: selectedUploadId || null } }"
            platform="tiktok"
            :account="primaryAccount ? { username: primaryAccount.username, label: primaryAccount.label, signature: primaryAccount.signature } : null"
            :media-url="selectedUploadId ? `/api/uploads/${encodeURIComponent(selectedUploadId)}` : null"
            :media-is-video="true"
          />
        </div>
      </section>

      <!-- Step 5: Bila (4 choices incl. Masuk queue) -->
      <section class="card p-5 space-y-4">
        <div class="flex items-center gap-2">
          <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">5</span>
          <h2 class="text-sm font-semibold text-fg">Bila</h2>
        </div>

        <div class="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="when === 'queue' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="when = 'queue'"
          >
            <div class="text-xs font-semibold text-fg flex items-center gap-1.5"><Clock :size="13" class="text-accent" /> Masuk queue</div>
            <div class="text-[11px] text-muted mt-0.5">
              <span v-if="nextSlotLabel">Slot seterusnya: <strong class="font-mono text-fg">{{ nextSlotLabel }}</strong></span>
              <span v-else>Tetapkan waktu post di Settings → Social accounts</span>
            </div>
          </button>
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="when === 'now' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="when = 'now'"
          >
            <div class="text-xs font-semibold text-fg flex items-center gap-1.5"><Send :size="13" class="text-accent" /> Post sekarang</div>
            <div class="text-[11px] text-muted mt-0.5">Terus siar selepas siap</div>
          </button>
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="when === 'schedule' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="when = 'schedule'"
          >
            <div class="text-xs font-semibold text-fg flex items-center gap-1.5"><CalendarClock :size="13" class="text-accent" /> Jadual</div>
            <div class="text-[11px] text-muted mt-0.5">Pilih tarikh &amp; masa (≤ 60 hari)</div>
          </button>
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="when === 'draft' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="when = 'draft'"
          >
            <div class="text-xs font-semibold text-fg">Simpan draf</div>
            <div class="text-[11px] text-muted mt-0.5">Semak dulu di Drafts</div>
          </button>
        </div>

        <div v-if="when === 'schedule'" class="max-w-xs">
          <label class="label text-xs" for="qp-schedule">Tarikh &amp; masa siar</label>
          <input id="qp-schedule" v-model="scheduleLocal" type="datetime-local" class="input h-10 text-sm" required />
        </div>

        <div class="pt-1 flex items-center gap-3">
          <button type="button" class="btn btn-primary min-h-11 px-5 gap-2" :disabled="!canSubmit" @click="submit">
            <LoaderCircle v-if="submitting" :size="15" class="motion-safe:animate-spin" />
            <Send v-else :size="15" />
            <span>{{ when === "queue" ? "Masuk queue" : when === "now" ? "Post sekarang" : when === "schedule" ? "Jadualkan post" : "Simpan sebagai draf" }}</span>
          </button>
        </div>
      </section>

      <!-- Single Live Progress & Result Card -->
      <section v-if="activeJobId || resultDrafts.length" class="card p-5 space-y-3 border-accent/40">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-fg">Status Quick Post</h3>
          <RouterLink to="/drafts" class="text-xs font-medium text-accent hover:underline">Buka Drafts →</RouterLink>
        </div>

        <div v-if="activeJobId && !resultDrafts.length" class="flex items-center gap-2 text-xs text-muted">
          <LoaderCircle v-if="activeJobStatus !== 'failed' && activeJobStatus !== 'cancelled'" :size="14" class="motion-safe:animate-spin text-accent" />
          <AlertTriangle v-else :size="14" class="text-danger" />
          <span v-if="activeJobError" class="text-danger">{{ activeJobError }}</span>
          <span v-else>Memproses TikTok HD ({{ activeJobStatus || "queued" }})…</span>
        </div>

        <ul v-if="resultDrafts.length" class="divide-y divide-line">
          <li v-for="d in resultDrafts" :key="d.id" class="py-3 first:pt-0 last:pb-0 space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-semibold text-fg truncate">{{ d.title }}</span>
              <span
                class="chip chip-sm text-[11px] font-medium"
                :class="d.status === 'published' ? 'bg-accent-soft text-accent' : d.publish_error ? 'bg-danger-soft text-danger' : 'text-muted'"
              >
                {{ draftStatusLabel(d) }}
              </span>
            </div>
            <a
              v-if="d.published_url && d.published_url.startsWith('http')"
              :href="d.published_url"
              target="_blank"
              rel="noopener"
              class="inline-flex items-center gap-1 text-xs text-accent hover:underline"
            >
              Lihat post <ExternalLink :size="12" />
            </a>
            <p v-if="d.publish_error" class="text-xs text-danger">{{ d.publish_error }}</p>
          </li>
        </ul>
      </section>
    </template>

    <!-- ============================= BULK TAB ============================= -->
    <template v-else>
      <!-- Bulk Step 1: Drop up to 20 videos -->
      <section class="card p-5 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">1</span>
            <h2 class="text-sm font-semibold text-fg">Pilih video (sehingga 20)</h2>
          </div>
          <span class="chip chip-sm font-mono text-xs">{{ bulkFiles.length }} / 20</span>
        </div>

        <label class="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-surface-2/30 p-6 text-center cursor-pointer hover:border-accent/60 transition-colors">
          <Upload :size="22" class="text-accent" />
          <span class="text-sm font-medium text-fg">Pilih atau lepas beberapa fail video sekali gus</span>
          <span class="text-xs text-muted">Muat naik berperingkat (parts, boleh sambung semula jika gagal)</span>
          <input type="file" accept="video/*" multiple class="sr-only" :disabled="bulkFiles.length >= 20 || bulkUploading" @change="onBulkFilesChange" />
        </label>

        <div v-if="recentVideos.length" class="space-y-1.5">
          <div class="text-xs font-medium text-muted">Atau tambah daripada video terkini:</div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="v in recentVideos.slice(0, 6)"
              :key="v.id"
              type="button"
              class="btn btn-sm text-xs gap-1"
              :disabled="bulkFiles.some((f) => f.upload_id === v.id) || bulkFiles.length >= 20"
              @click="addRecentToBulk(v)"
            >
              <FileVideo :size="12" class="text-accent" /> {{ v.name }}
            </button>
          </div>
        </div>

        <!-- Staged bulk files list -->
        <ul v-if="bulkFiles.length" class="divide-y divide-line rounded-xl border border-line overflow-hidden">
          <li v-for="(item, idx) in bulkFiles" :key="item.key" class="p-3 bg-surface space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0 flex items-center gap-2">
                <FileVideo :size="15" class="shrink-0 text-accent" />
                <span class="text-xs font-semibold text-fg truncate">{{ item.name }}</span>
                <span class="text-[11px] text-muted shrink-0">{{ fmtBytes(item.size) }}</span>
              </div>
              <button type="button" class="btn btn-ghost btn-sm p-1 text-muted hover:text-danger" aria-label="Buang" @click="removeBulkFile(idx)">
                <Trash2 :size="13" />
              </button>
            </div>
            <div v-if="item.upload_pct > 0 && item.upload_pct < 100" class="h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
              <div class="h-full bg-accent transition-all" :style="{ width: `${item.upload_pct}%` }" />
            </div>
            <div v-if="item.upload_error" class="text-xs text-danger">{{ item.upload_error }}</div>
            <input
              v-model="item.caption"
              type="text"
              class="input h-8 text-xs"
              placeholder="Kapsyen pilihan untuk video ini (kosongkan untuk guna AI)"
            />
          </li>
        </ul>
      </section>

      <!-- Bulk Step 2: Accounts & Options -->
      <section class="card p-5 space-y-4">
        <div class="flex items-center gap-2">
          <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">2</span>
          <h2 class="text-sm font-semibold text-fg">Akaun &amp; Tetapan</h2>
        </div>

        <div v-if="tiktokAccounts.length" class="flex flex-wrap gap-2">
          <button
            v-for="acc in tiktokAccounts"
            :key="acc.id"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors"
            :class="selectedAccounts.includes(acc.id) ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-fg hover:bg-surface-2'"
            @click="toggleAccount(acc.id)"
          >
            <Check v-if="selectedAccounts.includes(acc.id)" :size="13" />
            <span>{{ acc.label }}</span>
            <span v-if="acc.username" class="opacity-75">@{{ acc.username }}</span>
          </button>
        </div>

        <div class="space-y-2 pt-1">
          <label class="flex items-center gap-2.5 text-xs font-medium text-fg cursor-pointer">
            <input v-model="bulkCompress" type="checkbox" class="size-4 accent-accent rounded" />
            <span>Compress Video HD (lalai ON · maksimum 2 kerja HD serentak, 0 token)</span>
          </label>
          <div v-if="bulkCompress && brandProjects.length" class="flex flex-wrap items-center gap-2 pl-6">
            <label class="inline-flex items-center gap-2 text-xs font-medium text-fg cursor-pointer select-none">
              <input v-model="applyBrand" type="checkbox" class="size-4 accent-accent rounded" />
              <span>Letak logo (watermark &amp; kad jenama)</span>
            </label>
            <select v-if="applyBrand && brandProjects.length > 1" v-model="brandProjectId" class="input h-8 w-auto text-xs bg-surface">
              <option v-for="p in brandProjects" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </div>
          <label class="flex items-center gap-2.5 text-xs font-medium text-fg cursor-pointer">
            <input v-model="bulkAiCaption" type="checkbox" class="size-4 accent-accent rounded" />
            <span>Tulis caption dengan AI (lalai ON · patuhi bajet token harian)</span>
          </label>
          <label class="flex items-center gap-2.5 text-xs font-medium text-muted cursor-pointer">
            <input v-model="bulkPostAnyway" type="checkbox" class="size-4 accent-accent rounded" />
            <span>Post anyway (abaikan amaran video pendua 30 hari)</span>
          </label>
        </div>

        <div>
          <label class="label text-xs" for="bulk-notes">Nota umum untuk AI (pilihan)</label>
          <input id="bulk-notes" v-model="bulkNotes" type="text" class="input h-9 text-xs" placeholder="cth. koleksi video promo Ramadan 2026" />
        </div>

        <div v-if="bulkFiles.length" class="pt-2 border-t border-line/60">
          <div class="text-xs font-medium text-muted mb-2">Pratonton TikTok (contoh item pertama)</div>
          <PostPreview
            :draft="{
              kind: 'social',
              platform: 'tiktok',
              title: '',
              body: bulkFiles[0]?.caption || bulkNotes || 'Kapsyen akan dijana oleh AI…',
              meta: { video_upload_id: bulkFiles[0]?.upload_id ?? 'preview' },
            }"
            platform="tiktok"
            :account="primaryAccount ? { username: primaryAccount.username, label: primaryAccount.label, signature: primaryAccount.signature } : null"
            :media-url="bulkFiles[0]?.upload_id ? `/api/uploads/${encodeURIComponent(bulkFiles[0].upload_id)}` : null"
            :media-is-video="true"
          />
        </div>
      </section>

      <!-- Bulk Step 3: When -->
      <section class="card p-5 space-y-4">
        <div class="flex items-center gap-2">
          <span class="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-ink">3</span>
          <h2 class="text-sm font-semibold text-fg">Jadual Bulk</h2>
        </div>

        <div class="grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="bulkWhen === 'queue' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="bulkWhen = 'queue'"
          >
            <div class="text-xs font-semibold text-fg flex items-center gap-1.5"><Clock :size="13" class="text-accent" /> Masuk queue</div>
            <div class="text-[11px] text-muted mt-0.5">{{ nextSlotLabel ? `Mula ${nextSlotLabel}` : "Perlu tetapkan waktu post" }}</div>
          </button>
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="bulkWhen === 'daily' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="bulkWhen = 'daily'"
          >
            <div class="text-xs font-semibold text-fg flex items-center gap-1.5"><CalendarClock :size="13" class="text-accent" /> Satu sehari</div>
            <div class="text-[11px] text-muted mt-0.5">Dari tarikh &amp; jam tetap</div>
          </button>
          <button
            type="button"
            class="rounded-xl border p-3 text-left transition-colors"
            :class="bulkWhen === 'draft' ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:bg-surface-2/40'"
            @click="bulkWhen = 'draft'"
          >
            <div class="text-xs font-semibold text-fg">Draf sahaja</div>
            <div class="text-[11px] text-muted mt-0.5">Kumpul satu set di Drafts</div>
          </button>
        </div>

        <div v-if="bulkWhen === 'daily'" class="grid gap-3 sm:grid-cols-2 max-w-md">
          <div>
            <label class="label text-xs" for="bulk-date">Tarikh mula</label>
            <input id="bulk-date" v-model="bulkStartDate" type="date" class="input h-9 text-xs font-mono" />
          </div>
          <div>
            <label class="label text-xs" for="bulk-time">Masa (KL)</label>
            <input id="bulk-time" v-model="bulkDailyTime" type="time" class="input h-9 text-xs font-mono" />
          </div>
        </div>

        <button type="button" class="btn btn-primary min-h-11 px-5 gap-2" :disabled="!canSubmitBulk" @click="submitBulk">
          <LoaderCircle v-if="bulkUploading || bulkSubmitting" :size="15" class="motion-safe:animate-spin" />
          <Layers v-else :size="15" />
          <span>{{ bulkUploading ? "Memuat naik video…" : bulkSubmitting ? "Memulakan batch…" : `Proses ${bulkFiles.length} video` }}</span>
        </button>
      </section>

      <!-- Bulk Live Progress Card -->
      <section v-if="bulkBatchId && bulkItems.length" class="card p-5 space-y-4 border-accent/40">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-fg">Kemajuan Bulk ({{ bulkItems.filter((i) => i.status === 'ready').length }} / {{ bulkItems.length }} siap)</h3>
            <div class="text-[11px] text-muted font-mono">Set: {{ bulkSetId }}</div>
          </div>
          <RouterLink to="/drafts" class="text-xs font-medium text-accent hover:underline">Buka Set di Drafts →</RouterLink>
        </div>

        <ul class="divide-y divide-line">
          <li v-for="row in bulkItems" :key="row.index" class="py-3 first:pt-0 last:pb-0 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-semibold text-fg truncate">{{ row.index + 1 }}. {{ row.name }}</span>
              <div class="flex items-center gap-2">
                <span
                  class="chip chip-sm text-[11px] font-medium"
                  :class="
                    row.status === 'ready'
                      ? 'bg-accent-soft text-accent'
                      : row.status === 'failed'
                        ? 'bg-danger-soft text-danger'
                        : row.status === 'skipped_duplicate'
                          ? 'bg-signal-soft text-signal'
                          : 'text-muted'
                  "
                >
                  {{ bulkStatusLabel(row.status) }}
                </span>
                <button
                  v-if="row.status === 'failed' || row.status === 'skipped_duplicate'"
                  type="button"
                  class="btn btn-sm min-h-7 text-[11px] gap-1"
                  @click="retryBulkRow(row.index)"
                >
                  <RefreshCw :size="11" /> Cuba semula
                </button>
              </div>
            </div>
            <div class="h-1.5 w-full rounded-full bg-surface-2 overflow-hidden">
              <div
                class="h-full transition-all"
                :class="row.status === 'failed' ? 'bg-danger' : row.status === 'skipped_duplicate' ? 'bg-signal' : 'bg-accent'"
                :style="{ width: `${bulkRowProgress(row.status)}%` }"
              />
            </div>
            <p v-if="row.error" class="text-xs text-danger">{{ row.error }}</p>
            <p v-if="row.warning" class="text-xs text-signal">{{ row.warning }}</p>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
