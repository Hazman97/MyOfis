<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import {
  Check,
  Printer,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  LoaderCircle,
  ScanFace,
  Search,
  TriangleAlert,
  X,
} from "lucide-vue-next";
import { api, type BoothPhoto } from "../../api/http.ts";
import { fmtDateTime } from "../../format.ts";

export type LightboxPhoto = BoothPhoto & { booth_name?: string };

const props = defineProps<{
  photos: BoothPhoto[];
  morePhotos: boolean;
  lightbox: LightboxPhoto | null;
  codeQuery: string;
  codeBusy: boolean;
  codeError: string;
  codeCopied: boolean;
  /** This booth has a printer and its app can reprint. */
  canReprint: boolean;
  reprintMsg: string;
  ago: (iso: string) => string;
}>();

const emit = defineEmits<{
  "update:codeQuery": [value: string];
  clearCodeError: [];
  searchCode: [];
  openLightbox: [photo: LightboxPhoto];
  closeLightbox: [];
  copyCode: [code: string];
  reprint: [photo: LightboxPhoto];
  loadMore: [];
}>();

const lightboxIndex = computed(() => {
  if (!props.lightbox) return -1;
  return props.photos.findIndex((p) => p.id === props.lightbox!.id);
});

const hasPrev = computed(() => lightboxIndex.value > 0);
const hasNext = computed(() => lightboxIndex.value >= 0 && lightboxIndex.value < props.photos.length - 1);

function showPrev() {
  if (!hasPrev.value) return;
  const prev = props.photos[lightboxIndex.value - 1];
  if (prev) emit("openLightbox", prev);
}

function showNext() {
  if (!hasNext.value) return;
  const next = props.photos[lightboxIndex.value + 1];
  if (next) emit("openLightbox", next);
}

function onArrowKey(e: KeyboardEvent) {
  if (!props.lightbox) return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    showPrev();
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    showNext();
  }
}

onMounted(() => window.addEventListener("keydown", onArrowKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onArrowKey));
</script>

<template>
  <section class="card p-4 sm:p-5" aria-labelledby="bt-photos">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <ScanFace :size="16" class="shrink-0 text-accent" />
        <h3 id="bt-photos" class="text-sm font-semibold text-fg">Gambar terbaru</h3>
        <span v-if="photos.length" class="chip text-[11px]">{{ photos.length }}</span>
      </div>
      <span class="text-xs text-faint">Klik gambar untuk kod &amp; muat turun penuh</span>
    </div>

    <!-- Search guest photo by code (Task 104) -->
    <div class="mb-4 rounded-xl border border-line bg-surface-2/40 p-3 sm:p-4">
      <label for="bt-code-search" class="label block">Cari gambar tetamu</label>
      <form class="mt-1.5 flex flex-col gap-2 sm:flex-row" @submit.prevent="emit('searchCode')">
        <input
          id="bt-code-search"
          :value="codeQuery"
          type="text"
          maxlength="16"
          autocomplete="off"
          spellcheck="false"
          placeholder="K7MQ2X"
          class="input min-h-11 min-w-0 flex-1 font-mono text-base font-semibold uppercase tracking-[0.2em]"
          @input="
            emit('update:codeQuery', ($event.target as HTMLInputElement).value);
            emit('clearCodeError');
          "
        />
        <button type="submit" class="btn btn-primary min-h-11 shrink-0 justify-center px-5" :disabled="codeBusy || !codeQuery.trim()">
          <LoaderCircle v-if="codeBusy" :size="16" class="shrink-0 animate-spin" />
          <Search v-else :size="16" class="shrink-0" />
          Cari
        </button>
      </form>
      <p v-if="codeError" class="mt-2 flex items-start gap-1.5 text-xs text-danger" role="alert">
        <TriangleAlert :size="14" class="mt-0.5 shrink-0" />
        <span>{{ codeError }}</span>
      </p>
    </div>

    <!-- Photo grid: 3 cols phone, 4-6 desktop -->
    <div v-if="photos.length" class="grid grid-cols-3 gap-2.5 sm:grid-cols-4 xl:grid-cols-6">
      <button
        v-for="p in photos"
        :key="p.id"
        type="button"
        class="group relative overflow-hidden rounded-xl border border-line bg-surface-2 text-left transition-all hover:border-line-strong"
        :aria-label="p.share_code ? `Gambar kod ${p.share_code}, ${fmtDateTime(p.taken_at)}` : `Gambar ${fmtDateTime(p.taken_at)}`"
        @click="emit('openLightbox', p)"
      >
        <img
          :src="api.uploadUrl(p.upload_id)"
          alt=""
          class="aspect-[2/3] w-full object-cover transition-transform duration-200 group-hover:scale-105"
        />
        <!-- Code badge in TOP-LEFT so it never covers the print's bottom caption -->
        <span
          v-if="p.share_code"
          class="pointer-events-none absolute left-1.5 top-1.5 rounded-md border border-line-strong bg-surface/90 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-fg shadow-xs backdrop-blur-xs"
        >
          {{ p.share_code }}
        </span>
        <!-- Hover time pill at bottom -->
        <span
          class="pointer-events-none absolute inset-x-1.5 bottom-1.5 truncate rounded-md bg-surface/90 px-1.5 py-0.5 text-center text-[10px] font-medium text-fg opacity-0 shadow-xs backdrop-blur-xs transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        >
          {{ props.ago(p.taken_at) }}
        </span>
      </button>
    </div>

    <div v-else class="rounded-xl border border-dashed border-line py-8 text-center text-sm text-muted">
      Belum ada gambar dari booth ini.
    </div>

    <button v-if="photos.length && morePhotos" class="btn btn-sm mt-3.5 min-h-10 w-full" @click="emit('loadMore')">
      Muat lagi
    </button>
  </section>

  <!-- Lightbox modal -->
  <div
    v-if="lightbox"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-label="Gambar"
    @click.self="emit('closeLightbox')"
  >
    <!-- Close button -->
    <button
      type="button"
      class="btn absolute right-4 top-4 z-10 flex size-11 items-center justify-center rounded-full! p-0! shadow-lg"
      aria-label="Tutup"
      @click="emit('closeLightbox')"
    >
      <X :size="20" class="shrink-0" />
    </button>

    <!-- Prev button (desktop side / accessible anywhere) -->
    <button
      v-if="hasPrev"
      type="button"
      class="btn absolute left-3 top-1/2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full! p-0! shadow-lg sm:left-6"
      aria-label="Gambar sebelum"
      @click="showPrev"
    >
      <ChevronLeft :size="22" class="shrink-0" />
    </button>

    <!-- Next button -->
    <button
      v-if="hasNext"
      type="button"
      class="btn absolute right-3 top-1/2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full! p-0! shadow-lg sm:right-6"
      aria-label="Gambar seterusnya"
      @click="showNext"
    >
      <ChevronRight :size="22" class="shrink-0" />
    </button>

    <div class="relative flex max-h-full w-full max-w-lg flex-col items-center gap-3">
      <!-- Review fix #2: ALWAYS load thumbnail (upload_id) in lightbox; full print is only for download -->
      <img
        :src="api.uploadUrl(lightbox.upload_id)"
        alt=""
        class="max-h-[60vh] max-w-full rounded-xl border border-line-strong bg-surface shadow-2xl"
      />

      <div class="w-full rounded-2xl border border-line bg-surface p-4 text-fg shadow-xl">
        <div v-if="lightbox.share_code" class="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div class="min-w-0">
            <div class="label mb-0.5!">Kod gambar</div>
            <div class="select-all font-mono text-2xl font-bold tracking-[0.22em] text-fg">{{ lightbox.share_code }}</div>
          </div>
          <button type="button" class="btn btn-sm min-h-10 shrink-0" @click="emit('copyCode', lightbox.share_code)">
            <component :is="codeCopied ? Check : Copy" :size="14" class="shrink-0" :class="codeCopied ? 'text-accent' : ''" />
            {{ codeCopied ? "Disalin" : "Salin kod" }}
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted" :class="lightbox.share_code ? 'mt-3' : ''">
          <div class="flex flex-wrap items-center gap-2">
            <span v-if="lightbox.booth_name" class="chip bg-surface-2 text-fg">{{ lightbox.booth_name }}</span>
            <span>{{ fmtDateTime(lightbox.taken_at) }}</span>
          </div>
          <span v-if="lightboxIndex >= 0" class="font-mono text-[11px] text-faint">
            {{ lightboxIndex + 1 }} / {{ photos.length }}
          </span>
        </div>

        <div v-if="canReprint && lightbox.session_id" class="mt-3">
          <button
            type="button"
            class="btn min-h-11 w-full justify-center gap-2 border-line-strong bg-surface-2/60 font-medium text-fg hover:bg-surface-2"
            :class="reprintMsg ? 'border-accent/40 bg-accent-soft/40 text-accent' : ''"
            :disabled="!!reprintMsg"
            @click="emit('reprint', lightbox)"
          >
            <Printer :size="16" class="shrink-0" />
            <span>{{ reprintMsg || "Cetak semula di booth" }}</span>
          </button>
        </div>
        <div v-if="lightbox.full_upload_id" class="mt-3">
          <a
            :href="api.uploadUrl(lightbox.full_upload_id)"
            :download="`photobooth-${lightbox.share_code || lightbox.id}.jpg`"
            class="btn btn-primary min-h-11 w-full justify-center"
          >
            <Download :size="16" class="shrink-0" />
            Muat turun gambar penuh
          </a>
        </div>
        <p v-else-if="lightbox.share_code" class="mt-3 flex items-center gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-xs text-muted">
          <Clock :size="14" class="shrink-0" />
          <span>Gambar penuh belum sampai dari booth</span>
        </p>
      </div>
    </div>
  </div>
</template>
