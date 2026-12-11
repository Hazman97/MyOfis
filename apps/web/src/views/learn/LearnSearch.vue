<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";
import { Search, X, FileText, BookOpen, Layers } from "lucide-vue-next";
import type { Lesson } from "../../learn/types.ts";

const props = defineProps<{
  lessons: Lesson[];
  notes: Record<string, string>;
}>();

const query = ref("");

interface SearchHit {
  lessonId: string;
  title: string;
  matchKind: "pelajaran" | "kad" | "nota";
  snippet: string;
}

const hits = computed<SearchHit[]>(() => {
  const q = query.value.trim().toLowerCase();
  if (q.length < 2) return [];
  const out: SearchHit[] = [];
  for (const lesson of props.lessons) {
    if (lesson.title.toLowerCase().includes(q) || lesson.summary.toLowerCase().includes(q)) {
      out.push({ lessonId: lesson.id, title: lesson.title, matchKind: "pelajaran", snippet: lesson.summary });
      continue;
    }
    const card = lesson.cards.find((c) => c.front.toLowerCase().includes(q) || c.back.toLowerCase().includes(q));
    if (card) {
      out.push({ lessonId: lesson.id, title: lesson.title, matchKind: "kad", snippet: `${card.front} — ${card.back}` });
      continue;
    }
    const note = props.notes[lesson.id];
    if (note && note.toLowerCase().includes(q)) {
      const idx = note.toLowerCase().indexOf(q);
      const start = Math.max(0, idx - 30);
      const snippet = (start > 0 ? "…" : "") + note.slice(start, start + 110).trim();
      out.push({ lessonId: lesson.id, title: lesson.title, matchKind: "nota", snippet });
    }
  }
  return out.slice(0, 12);
});
</script>

<template>
  <div class="space-y-2">
    <div class="relative">
      <Search :size="16" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
      <input
        v-model="query"
        type="search"
        placeholder="Cari tajuk pelajaran, kad imbasan, atau nota aku…"
        class="input min-h-11 w-full pl-9 pr-9 text-sm"
        aria-label="Cari pelajaran dan nota"
      />
      <button
        v-if="query"
        type="button"
        class="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:text-fg"
        aria-label="Kosongkan carian"
        @click="query = ''"
      >
        <X :size="15" />
      </button>
    </div>

    <div v-if="query.trim().length >= 2" class="card divide-y divide-line overflow-hidden">
      <RouterLink
        v-for="h in hits"
        :key="`${h.lessonId}-${h.matchKind}`"
        :to="`/learn/network/${h.lessonId}`"
        class="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-2/60"
      >
        <BookOpen v-if="h.matchKind === 'pelajaran'" :size="16" class="mt-0.5 shrink-0 text-accent" />
        <Layers v-else-if="h.matchKind === 'kad'" :size="16" class="mt-0.5 shrink-0 text-info" />
        <FileText v-else :size="16" class="mt-0.5 shrink-0 text-review" />
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-semibold text-fg">{{ h.title }}</span>
            <span class="chip text-[10px] uppercase">{{ h.matchKind }}</span>
          </div>
          <p class="truncate text-xs text-muted">{{ h.snippet }}</p>
        </div>
      </RouterLink>
      <div v-if="hits.length === 0" class="px-4 py-3 text-xs text-muted">
        Tiada padanan untuk “{{ query }}”.
      </div>
    </div>
  </div>
</template>
