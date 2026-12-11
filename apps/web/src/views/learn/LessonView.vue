<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink, useRoute } from "vue-router";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  List,
  NotebookPen,
  X,
} from "lucide-vue-next";
import { NETWORK_LEVELS, NETWORK_LESSONS, findNetworkLesson } from "../../learn/network/index.ts";
import { useLearnStore } from "../../learn/store.ts";
import LessonBlocks from "../../components/learn/LessonBlocks.vue";
import NotesPanel from "../../components/learn/NotesPanel.vue";

const route = useRoute();
const learn = useLearnStore();

const tocOpenMobile = ref(false);
const notesSheetOpen = ref(false);

onMounted(() => {
  void learn.load();
});

const lessonId = computed(() => String(route.params.lessonId ?? ""));
const lesson = computed(() => findNetworkLesson(lessonId.value));
const lessonIndex = computed(() => NETWORK_LESSONS.findIndex((l) => l.id === lessonId.value));
const prevLessonItem = computed(() => (lessonIndex.value > 0 ? NETWORK_LESSONS[lessonIndex.value - 1] : null));
const nextLessonItem = computed(() =>
  lessonIndex.value >= 0 && lessonIndex.value < NETWORK_LESSONS.length - 1
    ? NETWORK_LESSONS[lessonIndex.value + 1]
    : null,
);
const levelMeta = computed(() =>
  lesson.value ? NETWORK_LEVELS.find((l) => l.id === lesson.value!.level) : null,
);

const isDone = computed(() => Boolean(lesson.value && learn.state.done[lesson.value.id]));
const currentNote = computed({
  get: () => (lesson.value ? learn.state.notes[lesson.value.id] ?? "" : ""),
  set: (v: string) => {
    if (lesson.value) learn.setNote(lesson.value.id, v);
  },
});

const tocItems = computed(() => {
  if (!lesson.value) return [];
  const labelMap: Record<string, string> = {
    hook: "Soalan pembuka",
    analogy: "Analogi",
    figure: "Animasi interaktif",
    table: "Jadual ringkasan",
    compare: "Perbandingan",
    realworld: "Dalam setup kau",
    lab: "Lab mini",
    mistake: "Kesilapan biasa",
    quiz: "Kuiz semakan",
    interview: "English untuk interview",
  };
  return lesson.value.blocks.map((b, idx) => ({
    id: `blk-${idx}`,
    label:
      b.type === "text" && b.heading
        ? b.heading
        : b.type === "analogy"
          ? `Analogi: ${b.title}`
          : b.type === "table" && b.title
            ? b.title
            : b.type === "lab"
              ? b.title
              : labelMap[b.type] ?? "Penerangan",
  }));
});

function markLessonComplete() {
  if (!lesson.value) return;
  learn.completeLesson(
    lesson.value.id,
    lesson.value.cards.map((c) => c.id),
  );
}

function onQuizGraded(score: number, total: number) {
  if (!lesson.value) return;
  learn.saveQuizResult(lesson.value.id, score, total);
}
</script>

<template>
  <div v-if="lesson" class="mx-auto max-w-6xl pb-20 lg:pb-10">
    <!-- Breadcrumb -->
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <RouterLink to="/learn" class="btn btn-ghost btn-sm min-h-10">
        <ArrowLeft :size="15" />
        <span>Kembali ke Laluan</span>
      </RouterLink>
      <span v-if="levelMeta" class="chip text-xs">{{ levelMeta.title }}</span>
    </div>

    <!-- Main 2-column layout on desktop, stacked on mobile -->
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <!-- Left: Lesson content -->
      <article class="min-w-0 space-y-6">
        <!-- Title Header -->
        <header class="card p-5 sm:p-6 space-y-2.5">
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span class="chip font-mono">{{ lesson.id }}</span>
            <span class="inline-flex items-center gap-1">
              <Clock :size="13" /> {{ lesson.minutes }} minit
            </span>
            <span v-if="isDone" class="chip border-accent/40 bg-accent-soft text-accent font-medium">
              <CheckCircle2 :size="12" class="mr-1 inline" /> Selesai
            </span>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-fg sm:text-3xl">{{ lesson.title }}</h1>
          <p class="text-sm leading-relaxed text-muted">{{ lesson.summary }}</p>

          <!-- Collapsible Contents List on phones (< lg) -->
          <div class="pt-2 lg:hidden">
            <button
              type="button"
              class="btn btn-ghost btn-sm min-h-10 w-full justify-between border border-line"
              :aria-expanded="tocOpenMobile"
              @click="tocOpenMobile = !tocOpenMobile"
            >
              <span class="inline-flex items-center gap-2"><List :size="15" /> Isi kandungan</span>
              <ChevronDown :size="15" class="transition-transform" :class="tocOpenMobile ? 'rotate-180' : ''" />
            </button>
            <nav v-if="tocOpenMobile" class="mt-2 rounded-lg border border-line bg-surface-2/60 p-2.5">
              <ul class="space-y-1 text-xs">
                <li v-for="item in tocItems" :key="item.id">
                  <a
                    :href="`#${item.id}`"
                    class="block rounded px-2 py-1.5 text-muted hover:bg-surface hover:text-fg"
                    @click="tocOpenMobile = false"
                  >
                    {{ item.label }}
                  </a>
                </li>
              </ul>
            </nav>
          </div>
        </header>

        <!-- Blocks -->
        <LessonBlocks
          :blocks="lesson.blocks"
          :best-quiz="learn.state.quiz[lesson.id] ?? null"
          @quiz-graded="onQuizGraded"
        />

        <!-- Primary Sources -->
        <section v-if="lesson.sources.length" class="card p-4 sm:p-5 space-y-2">
          <div class="sign text-[11px] text-muted">SUMBER RUJUKAN</div>
          <ul class="space-y-1.5 text-xs">
            <li v-for="src in lesson.sources" :key="src.url">
              <a
                :href="src.url"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1.5 text-accent hover:underline"
              >
                <ExternalLink :size="12" class="shrink-0" />
                <span>{{ src.label }}</span>
              </a>
            </li>
          </ul>
        </section>

        <!-- Complete Lesson CTA -->
        <section class="card flex flex-wrap items-center justify-between gap-4 border-accent/30 bg-accent-soft/30 p-5">
          <div class="space-y-0.5">
            <h3 class="text-base font-bold text-fg">
              {{ isDone ? "Pelajaran ditandakan selesai ✓" : "Sudah faham pelajaran ini?" }}
            </h3>
            <p class="text-xs text-muted">
              Menandakan selesai akan menambah {{ lesson.cards.length }} kad imbasan ke Ulang Kaji dan mengemas kini streak harian kau.
            </p>
          </div>
          <button
            type="button"
            class="btn min-h-11 shrink-0"
            :class="isDone ? 'border-accent/40 bg-accent-soft text-accent' : 'btn-primary'"
            @click="markLessonComplete"
          >
            <CheckCircle2 :size="16" />
            <span>{{ isDone ? "Selesai (kemas kini)" : "Tandakan selesai" }}</span>
          </button>
        </section>

        <!-- Previous / Next Navigation -->
        <nav class="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Navigasi pelajaran">
          <RouterLink
            v-if="prevLessonItem"
            :to="`/learn/network/${prevLessonItem.id}`"
            class="card flex min-h-14 items-center gap-3 p-3.5 transition-colors hover:border-accent/50"
          >
            <ArrowLeft :size="18" class="shrink-0 text-muted" />
            <div class="min-w-0">
              <div class="text-[11px] uppercase tracking-wider text-faint">Sebelum</div>
              <div class="truncate text-sm font-semibold text-fg">{{ prevLessonItem.title }}</div>
            </div>
          </RouterLink>
          <div v-else class="hidden sm:block" />

          <RouterLink
            v-if="nextLessonItem"
            :to="`/learn/network/${nextLessonItem.id}`"
            class="card flex min-h-14 items-center justify-end gap-3 p-3.5 text-right transition-colors hover:border-accent/50"
          >
            <div class="min-w-0">
              <div class="text-[11px] uppercase tracking-wider text-faint">Seterusnya</div>
              <div class="truncate text-sm font-semibold text-fg">{{ nextLessonItem.title }}</div>
            </div>
            <ArrowRight :size="18" class="shrink-0 text-accent" />
          </RouterLink>
        </nav>
      </article>

      <!-- Right sticky column on desktop: Contents + Nota aku -->
      <aside class="hidden lg:block">
        <div class="sticky top-6 space-y-4">
          <nav class="card p-4 space-y-2" aria-label="Isi kandungan">
            <div class="sign text-[11px] text-muted">ISI KANDUNGAN</div>
            <ul class="space-y-1 text-xs">
              <li v-for="item in tocItems" :key="item.id">
                <a
                  :href="`#${item.id}`"
                  class="block rounded px-2 py-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                >
                  {{ item.label }}
                </a>
              </li>
            </ul>
          </nav>

          <NotesPanel
            v-model="currentNote"
            :save-status="learn.saveStatus"
            :save-error="learn.saveError"
            @retry="learn.flushSave()"
          />
        </div>
      </aside>
    </div>

    <!-- Phone floating button to open Nota aku bottom sheet -->
    <button
      type="button"
      class="btn btn-primary fixed bottom-20 right-4 z-30 min-h-11 rounded-full shadow-lg lg:hidden"
      @click="notesSheetOpen = true"
    >
      <NotebookPen :size="16" />
      <span>Nota aku</span>
    </button>

    <!-- Phone Nota aku bottom sheet -->
    <div
      v-if="notesSheetOpen"
      class="fixed inset-0 z-50 flex items-end bg-black/50 lg:hidden"
      @click.self="notesSheetOpen = false"
    >
      <div class="w-full max-h-[82vh] overflow-y-auto rounded-t-2xl border-t border-line bg-bg p-4 space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-sm font-bold text-fg">Nota aku — {{ lesson.title }}</span>
          <button
            type="button"
            class="btn btn-ghost btn-sm min-h-10 min-w-10"
            aria-label="Tutup nota"
            @click="notesSheetOpen = false"
          >
            <X :size="18" />
          </button>
        </div>
        <NotesPanel
          v-model="currentNote"
          :save-status="learn.saveStatus"
          :save-error="learn.saveError"
          @retry="learn.flushSave()"
        />
      </div>
    </div>
  </div>

  <!-- Not found fallback -->
  <div v-else class="mx-auto max-w-lg py-16 text-center space-y-4">
    <h1 class="text-xl font-bold text-fg">Pelajaran tidak ditemui</h1>
    <p class="text-sm text-muted">Pelajaran ini belum tersedia atau pautan tidak tepat.</p>
    <RouterLink to="/learn" class="btn btn-primary min-h-10">Kembali ke Belajar</RouterLink>
  </div>
</template>
