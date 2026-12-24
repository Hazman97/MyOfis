<script setup lang="ts">
import type { Component } from "vue";
import { AlertTriangle, Lightbulb, Mic, Server, Terminal } from "lucide-vue-next";
import { renderMarkdown } from "../../markdown.ts";
import type { Block, FigureComponentName } from "../../learn/types.ts";
import BinaryConverter from "./BinaryConverter.vue";
import DeviceRoles from "./DeviceRoles.vue";
import LinkQuality from "./LinkQuality.vue";
import EncapsulationStack from "./EncapsulationStack.vue";
import MacLearning from "./MacLearning.vue";
import SubnetVisualiser from "./SubnetVisualiser.vue";
import SubnetDrill from "./SubnetDrill.vue";
import ArpExchange from "./ArpExchange.vue";
import TcpHandshake from "./TcpHandshake.vue";
import TracerouteTtl from "./TracerouteTtl.vue";
import QuizBlock from "./QuizBlock.vue";

defineProps<{
  blocks: Block[];
  bestQuiz?: { best: number; total: number } | null;
}>();

const emit = defineEmits<{
  (e: "quiz-graded", score: number, total: number): void;
}>();

// Fixed static component map — never dynamic imports from strings
const FIGURE_COMPONENTS: Record<FigureComponentName, Component> = {
  BinaryConverter,
  DeviceRoles,
  LinkQuality,
  EncapsulationStack,
  MacLearning,
  SubnetVisualiser,
  SubnetDrill,
  ArpExchange,
  TcpHandshake,
  TracerouteTtl,
};
</script>

<template>
  <div class="space-y-7">
    <template v-for="(block, idx) in blocks" :key="idx">
      <!-- Hook -->
      <section
        v-if="block.type === 'hook'"
        :id="`blk-${idx}`"
        class="rounded-2xl border border-accent/30 bg-accent-soft/50 p-5 sm:p-7"
      >
        <div class="sign mb-2.5 text-[11px] text-accent">SOALAN PEMBUKA</div>
        <p class="text-lg font-semibold leading-relaxed text-fg sm:text-xl">{{ block.text }}</p>
      </section>

      <!-- Analogy -->
      <section
        v-else-if="block.type === 'analogy'"
        :id="`blk-${idx}`"
        class="card border-info/30 bg-info-soft/35 p-5 sm:p-6 space-y-2.5"
      >
        <div class="flex items-center gap-2 text-info font-semibold text-sm">
          <Lightbulb :size="18" class="shrink-0" />
          <span>Analogi: {{ block.title }}</span>
        </div>
        <div class="learn-md text-sm sm:text-[15px] leading-7 text-fg" v-html="renderMarkdown(block.text)" />
      </section>

      <!-- Text (rendered via safe renderMarkdown) -->
      <section
        v-else-if="block.type === 'text'"
        :id="`blk-${idx}`"
        class="card p-5 sm:p-6 space-y-3"
      >
        <h2 v-if="block.heading" class="text-lg font-bold tracking-tight text-fg sm:text-xl">{{ block.heading }}</h2>
        <div class="learn-md text-sm sm:text-[15px] leading-7 text-fg" v-html="renderMarkdown(block.md)" />
      </section>

      <!-- Interactive Figure / Animation -->
      <section
        v-else-if="block.type === 'figure'"
        :id="`blk-${idx}`"
        class="card overflow-hidden p-4 sm:p-5 space-y-3"
      >
        <div class="sign text-[11px] text-accent">INFOGRAFIK INTERAKTIF</div>
        <component
          :is="FIGURE_COMPONENTS[block.component]"
          v-bind="block.props ?? {}"
        />
        <p class="rounded-lg bg-surface-2/60 px-3.5 py-2 text-xs leading-relaxed text-muted">{{ block.caption }}</p>
      </section>

      <!-- Table -->
      <section
        v-else-if="block.type === 'table'"
        :id="`blk-${idx}`"
        class="card overflow-hidden"
      >
        <div v-if="block.title" class="border-b border-line bg-surface-2/60 px-4 py-2.5 text-sm font-semibold text-fg">
          {{ block.title }}
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-sm">
            <thead>
              <tr class="border-b border-line bg-surface-2/40 text-xs uppercase tracking-wider text-muted">
                <th v-for="h in block.head" :key="h" class="px-4 py-2.5 font-semibold">{{ h }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, rIdx) in block.rows" :key="rIdx" class="border-b border-line last:border-b-0">
                <td
                  v-for="(cell, cIdx) in row"
                  :key="cIdx"
                  class="px-4 py-2.5 align-top leading-relaxed"
                  :class="cIdx === 0 ? 'font-medium text-fg' : 'text-muted'"
                >
                  {{ cell }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Compare side-by-side -->
      <section
        v-else-if="block.type === 'compare'"
        :id="`blk-${idx}`"
        class="card overflow-hidden"
      >
        <div class="grid grid-cols-1 border-b border-line bg-surface-2/60 px-4 py-2.5 text-xs font-bold uppercase tracking-wider sm:grid-cols-3">
          <span class="text-muted">Aspek</span>
          <span class="text-accent">{{ block.left }}</span>
          <span class="text-info">{{ block.right }}</span>
        </div>
        <div class="divide-y divide-line">
          <div
            v-for="(r, rIdx) in block.rows"
            :key="rIdx"
            class="grid grid-cols-1 gap-2 px-4 py-3 text-sm sm:grid-cols-3"
          >
            <div class="font-semibold text-fg">{{ r.topic }}</div>
            <div class="text-muted">
              <span class="mr-1 text-xs font-semibold text-accent sm:hidden">{{ block.left }}:</span>
              {{ r.left }}
            </div>
            <div class="text-muted">
              <span class="mr-1 text-xs font-semibold text-info sm:hidden">{{ block.right }}:</span>
              {{ r.right }}
            </div>
          </div>
        </div>
      </section>

      <!-- Realworld: Dalam setup kau -->
      <section
        v-else-if="block.type === 'realworld'"
        :id="`blk-${idx}`"
        class="card border-accent/30 bg-surface-2/70 p-4 sm:p-5 space-y-2"
      >
        <div class="flex items-center gap-2 text-sm font-semibold text-accent">
          <Server :size="17" class="shrink-0" />
          <span>Dalam setup kau</span>
        </div>
        <div class="learn-md text-sm leading-relaxed text-fg" v-html="renderMarkdown(block.text)" />
      </section>

      <!-- Lab -->
      <section
        v-else-if="block.type === 'lab'"
        :id="`blk-${idx}`"
        class="card p-4 sm:p-5 space-y-3"
      >
        <div class="flex items-center gap-2 text-sm font-semibold text-fg">
          <Terminal :size="17" class="shrink-0 text-accent" />
          <span>{{ block.title }}</span>
        </div>
        <ol class="space-y-3">
          <li
            v-for="(s, sIdx) in block.steps"
            :key="sIdx"
            class="rounded-lg border border-line bg-surface-2/50 p-3 space-y-1.5"
          >
            <div class="flex items-start gap-2.5 text-sm text-fg">
              <span class="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-accent-ink">
                {{ sIdx + 1 }}
              </span>
              <div class="learn-md" v-html="renderMarkdown(s.do)" />
            </div>
            <div class="ml-7 rounded bg-surface px-2.5 py-1.5 font-mono text-xs leading-relaxed text-muted border border-line">
              <span class="font-semibold text-accent">Jangkaan:</span> {{ s.expect }}
            </div>
          </li>
        </ol>
      </section>

      <!-- Common Mistakes -->
      <section
        v-else-if="block.type === 'mistake'"
        :id="`blk-${idx}`"
        class="card border-signal/40 bg-signal-soft/40 p-4 sm:p-5 space-y-2.5"
      >
        <div class="flex items-center gap-2 text-sm font-semibold text-signal">
          <AlertTriangle :size="17" class="shrink-0" />
          <span>Kesilapan biasa &amp; perangkap exam</span>
        </div>
        <ul class="space-y-2 text-sm leading-relaxed text-fg">
          <li v-for="(item, mIdx) in block.items" :key="mIdx" class="flex items-start gap-2">
            <span class="mt-1.5 size-1.5 shrink-0 rounded-full bg-signal" />
            <div class="learn-md" v-html="renderMarkdown(item)" />
          </li>
        </ul>
      </section>

      <!-- Quiz -->
      <section v-else-if="block.type === 'quiz'" :id="`blk-${idx}`">
        <QuizBlock
          :questions="block.questions"
          :best-score="bestQuiz"
          @graded="(s, t) => emit('quiz-graded', s, t)"
        />
      </section>

      <!-- Interview English box -->
      <section
        v-else-if="block.type === 'interview'"
        :id="`blk-${idx}`"
        class="card border-review/40 bg-review-soft/30 p-4 sm:p-5 space-y-3"
      >
        <div class="flex items-center gap-2 text-sm font-semibold text-review">
          <Mic :size="17" class="shrink-0" />
          <span>English untuk interview</span>
        </div>
        <div class="space-y-3">
          <div v-for="(line, lIdx) in block.lines" :key="lIdx" class="rounded-lg border border-line bg-surface p-3 space-y-1">
            <p class="text-sm font-semibold leading-relaxed text-fg">“{{ line.en }}”</p>
            <p class="text-xs leading-relaxed text-muted">{{ line.ms }}</p>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.learn-md :deep(p) {
  margin-bottom: 0.75rem;
}
.learn-md :deep(p:last-child) {
  margin-bottom: 0;
}
.learn-md :deep(ul) {
  list-style: disc;
  padding-left: 1.35rem;
  margin-bottom: 0.75rem;
}
.learn-md :deep(li) {
  margin-bottom: 0.45rem;
}
.learn-md :deep(strong) {
  font-weight: 700;
  color: var(--fg);
}
.learn-md :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.84em;
  padding: 0.12rem 0.4rem;
  border-radius: 0.375rem;
  background: var(--surface-2);
  border: 1px solid var(--line);
  color: var(--accent);
}
</style>
