<script setup lang="ts">
import { computed, onMounted, type Component } from "vue";
import { RouterLink } from "vue-router";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Circle,
  CircleDot,
  Cloud,
  Compass,
  Cpu,
  Flame,
  GitBranch,
  GraduationCap,
  Layers,
  Network,
  ShieldCheck,
  Sparkles,
  Wifi,
  Wrench,
} from "lucide-vue-next";
import { nextLesson, trackProgress } from "@agent-office/shared";
import { NETWORK_LEVELS, NETWORK_LESSONS } from "../../learn/network/index.ts";
import { useLearnStore } from "../../learn/store.ts";
import LearnSearch from "./LearnSearch.vue";

const learn = useLearnStore();

onMounted(() => {
  void learn.load();
});

const LEVEL_ICONS: Record<string, Component> = {
  Compass,
  Layers,
  Wrench,
  Network,
  GitBranch,
  Wifi,
  ShieldCheck,
  Cpu,
  Cloud,
  Briefcase,
};

const allLessonIds = computed(() => NETWORK_LESSONS.map((l) => l.id));
const overallProgress = computed(() => trackProgress(allLessonIds.value, learn.state));
const continueLessonId = computed(() => nextLesson(allLessonIds.value, learn.state) ?? NETWORK_LESSONS[0]?.id ?? null);

const levelCards = computed(() =>
  NETWORK_LEVELS.map((lvl) => {
    const lessons = NETWORK_LESSONS.filter((l) => l.level === lvl.id);
    const ids = lessons.map((l) => l.id);
    const prog = trackProgress(ids, learn.state);
    const cardIds = new Set(lessons.flatMap((l) => l.cards.map((c) => c.id)));
    const dueCount = learn.dueToday.filter((c) => cardIds.has(c.id)).length;
    return {
      ...lvl,
      lessons,
      prog,
      dueCount,
      comingSoon: lessons.length === 0,
    };
  }),
);

// SVG ring geometry (r = 18 -> circumference ~ 113.1)
const RING_C = 2 * Math.PI * 18;
function ringOffset(pct: number): number {
  return RING_C * (1 - Math.max(0, Math.min(100, pct)) / 100);
}
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6 pb-10">
    <!-- Top Header -->
    <header class="card p-5 sm:p-6 space-y-4">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="space-y-1">
          <div class="flex items-center gap-2 text-accent">
            <GraduationCap :size="20" />
            <span class="sign text-xs">BELAJAR · NETWORK</span>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Laluan Network Engineer</h1>
          <p class="text-sm text-muted">
            Dari asas sifar hingga CCNA &amp; temuduga kerja — faham konsep dulu dengan animasi, kemudian kukuhkan dengan kad imbasan.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <RouterLink
            to="/learn/tools"
            class="btn min-h-11 shrink-0"
          >
            <Wrench :size="15" class="shrink-0" />
            <span>Lab Tools</span>
          </RouterLink>
          <RouterLink
            v-if="continueLessonId"
            :to="`/learn/network/${continueLessonId}`"
            class="btn btn-primary min-h-11 shrink-0 shadow-sm"
          >
            <span>Sambung</span>
            <ArrowRight :size="16" class="shrink-0" />
          </RouterLink>
        </div>
      </div>

      <!-- Stats bar: streak + due cards + overall progress -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div class="flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5">
          <Flame :size="20" class="shrink-0 text-signal" />
          <div>
            <div class="text-[11px] uppercase tracking-wider text-muted">Streak</div>
            <div class="font-mono text-base font-bold text-fg">🔥 {{ learn.state.streak.days }} hari</div>
          </div>
        </div>

        <RouterLink
          to="/learn/review"
          class="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5 transition-colors hover:border-accent/50"
        >
          <div class="flex items-center gap-3">
            <Sparkles :size="20" class="shrink-0 text-accent" />
            <div>
              <div class="text-[11px] uppercase tracking-wider text-muted">Ulang kaji</div>
              <div class="font-mono text-base font-bold text-fg">Kad hari ini: {{ learn.dueToday.length }}</div>
            </div>
          </div>
          <ArrowRight :size="16" class="text-muted" />
        </RouterLink>

        <div class="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5">
          <div>
            <div class="text-[11px] uppercase tracking-wider text-muted">Kemajuan tersedia</div>
            <div class="font-mono text-base font-bold text-fg">
              {{ overallProgress.done }}/{{ overallProgress.total }} ({{ overallProgress.pct }}%)
            </div>
          </div>
          <svg width="44" height="44" viewBox="0 0 44 44" class="-rotate-90 shrink-0" aria-hidden="true">
            <circle cx="22" cy="22" r="18" fill="none" stroke="var(--line-strong)" stroke-width="4" />
            <circle
              cx="22"
              cy="22"
              r="18"
              fill="none"
              stroke="var(--accent)"
              stroke-width="4"
              stroke-linecap="round"
              :stroke-dasharray="RING_C"
              :stroke-dashoffset="ringOffset(overallProgress.pct)"
            />
          </svg>
        </div>
      </div>

      <!-- Search -->
      <LearnSearch :lessons="NETWORK_LESSONS" :notes="learn.state.notes" />
    </header>

    <!-- Vertical Path of Levels -->
    <ol class="relative space-y-4">
      <li
        v-for="lvl in levelCards"
        :key="lvl.id"
        class="card p-4 sm:p-5 transition-opacity"
        :class="lvl.comingSoon ? 'opacity-60' : ''"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-3 min-w-0">
            <div
              class="flex size-10 shrink-0 items-center justify-center rounded-xl border"
              :class="lvl.comingSoon ? 'border-line bg-surface-2 text-faint' : 'border-accent/30 bg-accent-soft text-accent'"
            >
              <component :is="LEVEL_ICONS[lvl.icon] ?? Compass" :size="20" />
            </div>
            <div class="min-w-0 space-y-0.5">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-base font-bold text-fg">{{ lvl.title }}</h2>
                <span v-if="lvl.comingSoon" class="chip text-[11px]">Akan datang</span>
                <span v-else-if="lvl.dueCount > 0" class="chip border-accent/40 bg-accent-soft text-accent text-[11px] font-mono">
                  {{ lvl.dueCount }} kad perlu ulang kaji
                </span>
              </div>
              <p class="text-xs leading-relaxed text-muted">{{ lvl.subtitle }}</p>
            </div>
          </div>

          <!-- Progress ring -->
          <div v-if="!lvl.comingSoon" class="relative flex size-12 shrink-0 items-center justify-center">
            <svg width="44" height="44" viewBox="0 0 44 44" class="-rotate-90" aria-hidden="true">
              <circle cx="22" cy="22" r="18" fill="none" stroke="var(--line-strong)" stroke-width="4" />
              <circle
                cx="22"
                cy="22"
                r="18"
                fill="none"
                stroke="var(--accent)"
                stroke-width="4"
                stroke-linecap="round"
                :stroke-dasharray="RING_C"
                :stroke-dashoffset="ringOffset(lvl.prog.pct)"
              />
            </svg>
            <span class="absolute font-mono text-[10px] font-bold text-fg">{{ lvl.prog.pct }}%</span>
          </div>
        </div>

        <!-- Lessons list inside this level -->
        <ul v-if="!lvl.comingSoon" class="mt-4 divide-y divide-line rounded-xl border border-line bg-surface-2/40 overflow-hidden">
          <li v-for="lesson in lvl.lessons" :key="lesson.id">
            <RouterLink
              :to="`/learn/network/${lesson.id}`"
              class="flex min-h-12 items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-surface-2"
            >
              <div class="flex items-center gap-3 min-w-0">
                <CheckCircle2
                  v-if="learn.state.done[lesson.id]"
                  :size="18"
                  class="shrink-0 text-accent"
                  aria-label="Selesai"
                />
                <CircleDot
                  v-else-if="lesson.id === continueLessonId"
                  :size="18"
                  class="shrink-0 text-info"
                  aria-label="Seterusnya"
                />
                <Circle
                  v-else
                  :size="18"
                  class="shrink-0 text-faint"
                  aria-label="Belum mula"
                />
                <div class="min-w-0">
                  <div class="truncate text-sm font-medium text-fg">{{ lesson.title }}</div>
                  <div class="truncate text-xs text-muted">{{ lesson.summary }}</div>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-2 text-xs text-faint font-mono">
                <span v-if="learn.state.quiz[lesson.id]" class="chip text-[10px] text-accent">
                  {{ learn.state.quiz[lesson.id]!.best }}/{{ learn.state.quiz[lesson.id]!.total }}
                </span>
                <span>{{ lesson.minutes }}m</span>
              </div>
            </RouterLink>
          </li>
        </ul>
      </li>
    </ol>
  </div>
</template>
