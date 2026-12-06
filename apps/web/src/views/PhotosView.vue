<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import {
  AlertCircle,
  Check,
  Copy,
  FolderOpen,
  Image as ImageIcon,
  Images,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-vue-next";
import {
  api,
  ApiError,
  type PhotoFoldersResponse,
  type PhotoPickedItem,
  type PhotoRequestItem,
} from "../api/http.ts";

const COUNTS = [5, 6, 7, 8, 9, 10] as const;
const CAPTION_LABELS = [
  "Pilihan 1 · 1 baris",
  "Pilihan 2 · 2 baris",
  "Pilihan 3 · 3 baris",
] as const;

const foldersInfo = ref<PhotoFoldersResponse | null>(null);
const loadingFolders = ref(true);
const requests = ref<PhotoRequestItem[]>([]);
const loadingList = ref(true);
const errorBanner = ref("");
const infoBanner = ref("");

const selectedSubfolder = ref("");
const selectedCount = ref<number>(8);
const notes = ref("");
const submitting = ref(false);
const openingJobId = ref<string | null>(null);
const retryingJobId = ref<string | null>(null);
const copiedKey = ref<string | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | null = null;

// Lightbox modal state
const lightboxPhoto = ref<{ item: PhotoPickedItem; src: string } | null>(null);

let pollTimer: ReturnType<typeof setInterval> | null = null;

const hasRunning = computed(() => requests.value.some((r) => r.status === "running"));

function syncPolling() {
  if (hasRunning.value) {
    if (!pollTimer) {
      pollTimer = setInterval(() => void loadRequests(true), 5_000);
    }
  } else if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function loadFolders() {
  loadingFolders.value = true;
  try {
    const res = await api.photoFolders();
    foldersInfo.value = res;
    if (res.configured && res.folders.length > 0 && !selectedSubfolder.value) {
      const exists = res.folders.some((f) => f.name === selectedSubfolder.value);
      if (!exists && res.root_count === 0) {
        selectedSubfolder.value = res.folders[0]!.name;
      }
    }
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    loadingFolders.value = false;
  }
}

async function loadRequests(silent = false) {
  if (!silent) loadingList.value = true;
  try {
    const res = await api.photoRequests();
    requests.value = res.requests;
    syncPolling();
  } catch (err) {
    if (!silent) errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    if (!silent) loadingList.value = false;
  }
}

async function refreshAll() {
  errorBanner.value = "";
  await Promise.all([loadFolders(), loadRequests()]);
}

async function submitPick() {
  errorBanner.value = "";
  infoBanner.value = "";
  submitting.value = true;
  try {
    await api.photoPick({
      subfolder: selectedSubfolder.value,
      count: selectedCount.value,
      notes: notes.value.trim() || undefined,
    });
    notes.value = "";
    await loadRequests();
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

async function retryPick(req: PhotoRequestItem) {
  errorBanner.value = "";
  retryingJobId.value = req.job_id;
  try {
    await api.photoPick({
      subfolder: req.subfolder,
      count: Math.max(5, Math.min(10, req.count || 8)),
      notes: req.notes || undefined,
    });
    await loadRequests();
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    retryingJobId.value = null;
  }
}

async function openFolder(jobId: string) {
  errorBanner.value = "";
  infoBanner.value = "";
  openingJobId.value = jobId;
  try {
    await api.photoOpenFolder(jobId);
    infoBanner.value = "Folder dibuka dalam Explorer pada PC runner.";
  } catch (err) {
    errorBanner.value = err instanceof ApiError ? err.message : (err as Error).message;
  } finally {
    openingJobId.value = null;
  }
}

async function copyCaption(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedKey.value = null;
    }, 2200);
  } catch {
    errorBanner.value = "Tak dapat salin automatik — sila pilih teks kapsyen dan salin manual.";
  }
}

function openLightbox(item: PhotoPickedItem) {
  if (!item.thumbnail_upload_id) return;
  lightboxPhoto.value = { item, src: api.uploadUrl(item.thumbnail_upload_id) };
}

function closeLightbox() {
  lightboxPhoto.value = null;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && lightboxPhoto.value) closeLightbox();
}

function statusBadge(status: PhotoRequestItem["status"]): { label: string; cls: string } {
  switch (status) {
    case "running":
      return { label: "Sedang pilih...", cls: "bg-accent-soft text-accent" };
    case "done":
      return { label: "Siap", cls: "bg-accent-soft text-accent" };
    case "stopped":
      return { label: "Berhenti", cls: "bg-signal-soft text-signal" };
    case "failed":
      return { label: "Gagal", cls: "bg-danger-soft text-danger" };
  }
}

function fmtSkipped(sk: PhotoRequestItem["skipped"]): string {
  const parts: string[] = [];
  if (sk.blurry) parts.push(`${sk.blurry} kabur`);
  if (sk.dark_or_bright) parts.push(`${sk.dark_or_bright} gelap/terang`);
  if (sk.duplicate) parts.push(`${sk.duplicate} pendua`);
  if (sk.heic) parts.push(`${sk.heic} HEIC`);
  return parts.length ? `${sk.total} dilangkau (${parts.join(", ")})` : "Tiada gambar dilangkau";
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ms-MY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

onMounted(async () => {
  window.addEventListener("keydown", onKeyDown);
  await Promise.all([loadFolders(), loadRequests()]);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeyDown);
  if (pollTimer) clearInterval(pollTimer);
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 pb-10 overflow-x-hidden">
    <!-- Header -->
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <Images class="h-5 w-5 text-accent shrink-0" />
          <h1 class="text-xl font-semibold tracking-tight text-fg">Pilih Gambar</h1>
        </div>
        <p class="mt-1 text-sm text-muted">
          Pilih 5–10 gambar terbaik dari folder PC, salin ke folder baharu tanpa ubah gambar asal, dan jana 3 pilihan kapsyen IG santai.
        </p>
      </div>
      <button
        type="button"
        class="inline-flex min-h-10.5 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-fg hover:bg-surface-2 transition-colors"
        :disabled="loadingFolders || loadingList"
        @click="refreshAll()"
      >
        <RefreshCw class="h-4 w-4" :class="(loadingFolders || loadingList) && 'animate-spin'" />
        Muat semula
      </button>
    </header>

    <div
      v-if="errorBanner"
      class="flex items-start justify-between gap-3 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger"
    >
      <span class="wrap-break-word">{{ errorBanner }}</span>
      <button type="button" class="shrink-0 p-1 hover:opacity-75" @click="errorBanner = ''">
        <X class="h-4 w-4" />
      </button>
    </div>

    <div
      v-if="infoBanner"
      class="flex items-start justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-accent"
    >
      <span class="wrap-break-word">{{ infoBanner }}</span>
      <button type="button" class="shrink-0 p-1 hover:opacity-75" @click="infoBanner = ''">
        <X class="h-4 w-4" />
      </button>
    </div>

    <!-- NOT CONFIGURED CARD -->
    <section
      v-if="!loadingFolders && foldersInfo && !foldersInfo.configured"
      class="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-4"
    >
      <div class="flex items-start gap-3">
        <AlertCircle class="h-5 w-5 text-signal shrink-0 mt-0.5" />
        <div class="space-y-1 min-w-0">
          <h2 class="text-base font-semibold text-fg">Photo folder belum ditetapkan</h2>
          <p class="text-sm text-muted leading-relaxed">
            Set <strong>Photo folder</strong> dalam <strong>Agents → Pemilih Gambar</strong> dan pin runner PC yang menyimpan gambar anda dahulu.
          </p>
        </div>
      </div>
      <RouterLink
        to="/agents"
        class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink hover:opacity-95 transition-opacity"
      >
        Pergi ke Agents → Pemilih Gambar
      </RouterLink>
    </section>

    <!-- PICK FORM -->
    <section
      v-else
      class="rounded-2xl border border-line bg-surface p-4 sm:p-5 space-y-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-fg">Mula pilih gambar</h2>
        <span
          v-if="foldersInfo && !foldersInfo.runner_online && foldersInfo.configured"
          class="rounded-full bg-signal-soft px-2.5 py-1 text-xs font-medium text-signal"
        >
          Runner offline
        </span>
      </div>

      <div
        v-if="foldersInfo?.configured && !foldersInfo.runner_online && foldersInfo.error"
        class="rounded-xl border border-signal/40 bg-signal-soft px-3.5 py-2.5 text-xs text-signal"
      >
        {{ foldersInfo.error }}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-medium text-muted mb-1.5" for="photo-folder-select">Folder gambar</label>
          <select
            id="photo-folder-select"
            v-model="selectedSubfolder"
            class="w-full min-h-11 rounded-xl border border-line bg-surface-2 px-3.5 text-sm text-fg focus:border-accent focus:outline-none"
            :disabled="loadingFolders || !foldersInfo?.runner_online"
          >
            <option v-if="foldersInfo?.root_count" value="">
              (Folder utama · {{ foldersInfo.root_count }} gambar)
            </option>
            <option v-if="!foldersInfo?.folders.length && !foldersInfo?.root_count" value="">
              {{ loadingFolders ? "Memuatkan folder..." : "Tiada subfolder ditemui" }}
            </option>
            <option v-for="f in foldersInfo?.folders ?? []" :key="f.name" :value="f.name">
              {{ f.name }} ({{ f.count }} gambar)
            </option>
          </select>
        </div>

        <div>
          <div class="text-xs font-medium text-muted mb-1.5">Bilangan gambar (5–10)</div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="n in COUNTS"
              :key="n"
              type="button"
              class="min-h-10 min-w-10 rounded-lg border px-3 py-1.5 text-sm font-semibold transition-colors"
              :class="
                selectedCount === n
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-line bg-surface-2 text-fg hover:border-accent/60'
              "
              @click="selectedCount = n"
            >
              {{ n }}
            </button>
          </div>
        </div>
      </div>

      <div>
        <label class="block text-xs font-medium text-muted mb-1.5" for="photo-notes">Nota (pilihan)</label>
        <textarea
          id="photo-notes"
          v-model="notes"
          rows="2"
          maxlength="500"
          placeholder="Tarikh/tempat/nama yang boleh masuk caption (kalau nak)"
          class="w-full rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-fg placeholder:text-muted focus:border-accent focus:outline-none"
        />
      </div>

      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="inline-flex min-h-11 w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-accent px-6 py-2.5 text-sm font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 transition-opacity"
          :disabled="submitting || loadingFolders || !foldersInfo?.configured"
          @click="submitPick"
        >
          <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
          <Sparkles v-else class="h-4 w-4" />
          {{ submitting ? "Menghantar..." : "Pilih" }}
        </button>
        <span class="text-xs text-muted">
          Gambar asal tidak akan diubah, dipindah atau dipadam.
        </span>
      </div>
    </section>

    <!-- RESULTS LIST -->
    <section class="space-y-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-fg">Hasil pilihan terkini</h2>
        <span v-if="hasRunning" class="inline-flex items-center gap-1.5 text-xs text-accent">
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
          Semak automatik setiap 5 saat
        </span>
      </div>

      <div v-if="loadingList && !requests.length" class="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-muted">
        Memuatkan sejarah pilihan...
      </div>

      <div
        v-else-if="!requests.length"
        class="rounded-2xl border border-dashed border-line bg-surface p-8 text-center space-y-2"
      >
        <Images class="mx-auto h-8 w-8 text-muted/70" />
        <p class="text-sm font-medium text-fg">Belum ada pilihan gambar lagi</p>
        <p class="text-xs text-muted">Pilih satu folder di atas dan tekan <strong>Pilih</strong> untuk bermula.</p>
      </div>

      <article
        v-for="item in requests"
        :key="item.job_id"
        class="rounded-2xl border border-line bg-surface p-4 sm:p-5 space-y-4"
      >
        <!-- Card header -->
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-base font-semibold text-fg wrap-break-word">
                {{ item.subfolder || "(Folder utama)" }}
              </h3>
              <span
                class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                :class="statusBadge(item.status).cls"
              >
                <Loader2 v-if="item.status === 'running'" class="h-3 w-3 animate-spin" />
                {{ statusBadge(item.status).label }}
              </span>
              <span v-if="item.provider" class="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-xs text-muted">
                {{ item.provider }}
              </span>
            </div>
            <div class="text-xs text-muted">
              {{ fmtTime(item.created_at) }} · Sasaran {{ item.count }} gambar
              <span v-if="item.total_scanned"> · {{ item.total_scanned }} diimbas</span>
            </div>
            <p v-if="item.notes" class="text-xs text-muted italic wrap-break-word">
              Nota: {{ item.notes }}
            </p>
          </div>

          <button
            v-if="item.output_folder"
            type="button"
            class="inline-flex min-h-10.5 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3.5 py-2 text-sm font-medium text-fg hover:border-accent/60 disabled:opacity-50 transition-colors"
            :disabled="openingJobId === item.job_id"
            @click="openFolder(item.job_id)"
          >
            <Loader2 v-if="openingJobId === item.job_id" class="h-4 w-4 animate-spin" />
            <FolderOpen v-else class="h-4 w-4 text-accent" />
            Buka folder
          </button>
        </div>

        <!-- Running state -->
        <div
          v-if="item.status === 'running'"
          class="flex items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft/50 px-4 py-3 text-sm text-fg"
        >
          <Loader2 class="h-4 w-4 text-accent animate-spin shrink-0" />
          <span>{{ item.message || "Sedang mengimbas dan menilai gambar terbaik..." }}</span>
        </div>

        <!-- Failed / Stopped state -->
        <div
          v-else-if="item.status === 'failed' || item.status === 'stopped'"
          class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-sm text-danger"
        >
          <span class="wrap-break-word">{{ item.message || "Pemilihan gambar tidak berjaya." }}</span>
          <button
            type="button"
            class="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-danger/40 bg-surface px-3.5 py-1.5 text-sm font-medium text-fg hover:bg-surface-2 disabled:opacity-50"
            :disabled="retryingJobId === item.job_id"
            @click="retryPick(item)"
          >
            <RotateCcw class="h-4 w-4" />
            Cuba lagi
          </button>
        </div>

        <!-- Done state: skipped bar + output path -->
        <div v-if="item.status === 'done'" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-xs">
            <span class="font-medium text-fg">{{ fmtSkipped(item.skipped) }}</span>
            <span v-if="item.output_folder" class="font-mono text-muted break-all">{{ item.output_folder }}</span>
          </div>
          <p v-if="item.skipped.heic_note" class="text-xs text-signal">{{ item.skipped.heic_note }}</p>

          <!-- Picked photos grid (2 cols on 390px, 3-4 cols on desktop) -->
          <div v-if="item.picks.length" class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            <div
              v-for="p in item.picks"
              :key="`${item.job_id}-${p.index}`"
              class="flex flex-col overflow-hidden rounded-xl border border-line bg-surface-2"
            >
              <button
                type="button"
                class="relative aspect-square w-full overflow-hidden bg-surface text-left focus:outline-none focus:ring-2 focus:ring-accent"
                :class="p.thumbnail_upload_id ? 'cursor-pointer' : 'cursor-default'"
                :aria-label="`Lihat gambar ${p.index}: ${p.original}`"
                @click="openLightbox(p)"
              >
                <img
                  v-if="p.thumbnail_upload_id"
                  :src="api.uploadUrl(p.thumbnail_upload_id)"
                  :alt="p.why || p.original"
                  loading="lazy"
                  class="h-full w-full object-cover transition-transform duration-200 hover:scale-105"
                />
                <div v-else class="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center text-muted">
                  <ImageIcon class="h-7 w-7 opacity-60" />
                  <span class="text-xs font-mono break-all line-clamp-2">{{ p.original }}</span>
                </div>
                <span class="absolute top-2 left-2 rounded-md bg-bg/85 px-2 py-0.5 text-xs font-bold text-fg backdrop-blur-xs">
                  #{{ p.index }}
                </span>
                <span class="absolute bottom-2 right-2 rounded-md bg-bg/80 px-2 py-0.5 text-[11px] font-medium text-fg backdrop-blur-xs">
                  {{ p.moment }}
                </span>
              </button>
              <div class="p-2.5 space-y-1 flex-1">
                <div class="text-xs font-medium text-fg wrap-break-word">{{ p.why || "Gambar pilihan AI" }}</div>
                <div class="text-[11px] font-mono text-muted truncate" :title="p.file">{{ p.file }}</div>
              </div>
            </div>
          </div>

          <!-- 3 Caption options -->
          <div v-if="item.captions?.length" class="space-y-2.5">
            <h4 class="text-sm font-semibold text-fg">3 pilihan kapsyen IG</h4>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div
                v-for="(cap, idx) in item.captions"
                :key="`${item.job_id}-cap-${idx}`"
                class="flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface-2 p-3.5"
              >
                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="font-semibold text-accent">{{ CAPTION_LABELS[idx] ?? `Pilihan ${idx + 1}` }}</span>
                    <span class="text-muted">{{ cap.length }} aksara</span>
                  </div>
                  <p class="text-sm text-fg whitespace-pre-line wrap-break-word leading-relaxed">{{ cap }}</p>
                </div>
                <button
                  type="button"
                  class="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:border-accent/60 transition-colors"
                  @click="copyCaption(`${item.job_id}-${idx}`, cap)"
                >
                  <Check v-if="copiedKey === `${item.job_id}-${idx}`" class="h-3.5 w-3.5 text-accent" />
                  <Copy v-else class="h-3.5 w-3.5" />
                  {{ copiedKey === `${item.job_id}-${idx}` ? "Disalin ✓" : "Salin" }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </article>
    </section>

    <!-- LIGHTBOX MODAL -->
    <div
      v-if="lightboxPhoto"
      class="fixed inset-0 z-50 flex items-center justify-center bg-bg/90 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      @click.self="closeLightbox"
    >
      <div class="relative max-w-2xl w-full rounded-2xl border border-line bg-surface p-3 sm:p-4 space-y-3 shadow-xl">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-sm font-semibold text-fg truncate">
              #{{ lightboxPhoto.item.index }} · {{ lightboxPhoto.item.moment }}
            </div>
            <div class="text-xs text-muted truncate">{{ lightboxPhoto.item.file }}</div>
          </div>
          <button
            type="button"
            class="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-line bg-surface-2 text-fg hover:bg-surface"
            aria-label="Tutup"
            @click="closeLightbox"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <img
          :src="lightboxPhoto.src"
          :alt="lightboxPhoto.item.why || lightboxPhoto.item.original"
          class="max-h-[70vh] w-full rounded-xl object-contain bg-surface-2"
        />
        <p class="text-sm text-fg">{{ lightboxPhoto.item.why }}</p>
      </div>
    </div>
  </div>
</template>
