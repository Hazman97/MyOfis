<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { gradeQuiz } from "@agent-office/shared";
import { CheckCircle2, RotateCcw, XCircle } from "lucide-vue-next";
import type { QuizQuestion } from "../../learn/types.ts";

const props = defineProps<{
  questions: QuizQuestion[];
  bestScore?: { best: number; total: number } | null;
}>();

const emit = defineEmits<{
  (e: "graded", score: number, total: number): void;
}>();

const singleAnswers = reactive<Record<string, number | undefined>>({});
const multiAnswers = reactive<Record<string, number[]>>({});
const textAnswers = reactive<Record<string, string>>({});
const submitted = ref(false);
const results = reactive<Record<string, boolean>>({});

const score = computed(() => props.questions.filter((q) => results[q.id]).length);

function toggleMulti(qid: string, idx: number) {
  if (submitted.value) return;
  const cur = multiAnswers[qid] ?? [];
  if (cur.includes(idx)) {
    multiAnswers[qid] = cur.filter((x) => x !== idx);
  } else {
    multiAnswers[qid] = [...cur, idx];
  }
}

function submitQuiz() {
  let correctCount = 0;
  for (const q of props.questions) {
    let ok = false;
    if (q.kind === "single") {
      ok = gradeQuiz({ kind: "single", answer: q.answer }, singleAnswers[q.id] ?? -1);
    } else if (q.kind === "multi") {
      ok = gradeQuiz({ kind: "multi", answers: q.answers }, multiAnswers[q.id] ?? []);
    } else {
      ok = gradeQuiz({ kind: "text", accept: q.accept }, textAnswers[q.id] ?? "");
    }
    results[q.id] = ok;
    if (ok) correctCount++;
  }
  submitted.value = true;
  emit("graded", correctCount, props.questions.length);
}

function resetQuiz() {
  submitted.value = false;
  for (const q of props.questions) {
    delete singleAnswers[q.id];
    delete multiAnswers[q.id];
    delete textAnswers[q.id];
    delete results[q.id];
  }
}
</script>

<template>
  <section class="card space-y-5 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
      <div>
        <div class="sign text-[11px] text-accent">Kuiz Semakan</div>
        <h3 class="text-base font-semibold text-fg">Uji kefahaman kau ({{ questions.length }} soalan)</h3>
      </div>
      <span v-if="bestScore" class="chip border-accent/40 bg-accent-soft text-accent font-mono text-xs">
        Terbaik: {{ bestScore.best }}/{{ bestScore.total }}
      </span>
    </div>

    <div class="space-y-5">
      <div
        v-for="(q, qIdx) in questions"
        :key="q.id"
        class="rounded-xl border border-line bg-surface-2/50 p-3.5 sm:p-4 space-y-3"
      >
        <div class="flex items-start gap-2.5">
          <span class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-xs font-bold text-accent">
            {{ qIdx + 1 }}
          </span>
          <p class="text-sm font-medium leading-relaxed text-fg">{{ q.prompt }}</p>
        </div>

        <!-- Single choice -->
        <div v-if="q.kind === 'single'" class="grid grid-cols-1 gap-2">
          <button
            v-for="(opt, oIdx) in q.options"
            :key="oIdx"
            type="button"
            class="flex min-h-11 w-full flex-col items-start gap-1 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors"
            :class="
              submitted
                ? oIdx === q.answer
                  ? 'border-accent bg-accent-soft text-fg'
                  : singleAnswers[q.id] === oIdx
                    ? 'border-danger bg-danger-soft text-fg'
                    : 'border-line bg-surface text-muted'
                : singleAnswers[q.id] === oIdx
                  ? 'border-accent bg-accent-soft text-fg'
                  : 'border-line bg-surface text-fg hover:border-accent/50'
            "
            :disabled="submitted"
            @click="singleAnswers[q.id] = oIdx"
          >
            <span class="font-medium">{{ opt.label }}</span>
            <span v-if="submitted" class="text-xs leading-relaxed text-muted">{{ opt.explain }}</span>
          </button>
        </div>

        <!-- Multi choice -->
        <div v-else-if="q.kind === 'multi'" class="grid grid-cols-1 gap-2">
          <button
            v-for="(opt, oIdx) in q.options"
            :key="oIdx"
            type="button"
            class="flex min-h-11 w-full flex-col items-start gap-1 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors"
            :class="
              submitted
                ? q.answers.includes(oIdx)
                  ? 'border-accent bg-accent-soft text-fg'
                  : (multiAnswers[q.id] ?? []).includes(oIdx)
                    ? 'border-danger bg-danger-soft text-fg'
                    : 'border-line bg-surface text-muted'
                : (multiAnswers[q.id] ?? []).includes(oIdx)
                  ? 'border-accent bg-accent-soft text-fg'
                  : 'border-line bg-surface text-fg hover:border-accent/50'
            "
            :disabled="submitted"
            @click="toggleMulti(q.id, oIdx)"
          >
            <span class="flex items-center gap-2 font-medium">
              <span
                class="inline-flex size-4 shrink-0 items-center justify-center rounded border font-mono text-[10px]"
                :class="(multiAnswers[q.id] ?? []).includes(oIdx) ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'"
              >
                {{ (multiAnswers[q.id] ?? []).includes(oIdx) ? "✓" : "" }}
              </span>
              <span>{{ opt.label }}</span>
            </span>
            <span v-if="submitted" class="text-xs leading-relaxed text-muted">{{ opt.explain }}</span>
          </button>
        </div>

        <!-- Text input -->
        <div v-else class="space-y-2">
          <input
            v-model="textAnswers[q.id]"
            type="text"
            :disabled="submitted"
            :placeholder="q.placeholder ?? 'Taip jawapan kau...'"
            class="input min-h-11 font-mono text-sm"
            :aria-label="`Jawapan soalan ${qIdx + 1}`"
          />
          <div
            v-if="submitted"
            class="rounded-lg border px-3 py-2 text-xs leading-relaxed"
            :class="results[q.id] ? 'border-accent/40 bg-accent-soft text-fg' : 'border-danger/40 bg-danger-soft text-fg'"
          >
            <div class="mb-1 flex items-center gap-1.5 font-semibold">
              <CheckCircle2 v-if="results[q.id]" :size="14" class="text-accent" />
              <XCircle v-else :size="14" class="text-danger" />
              <span>{{ results[q.id] ? "Betul!" : `Jawapan diterima: ${q.accept[0]}` }}</span>
            </div>
            <p class="text-muted">{{ q.explain }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Submit / Score bar -->
    <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
      <div v-if="submitted" class="flex items-center gap-2 text-sm font-semibold text-fg">
        <CheckCircle2 v-if="score === questions.length" :size="18" class="text-accent" />
        <span>Skor: {{ score }}/{{ questions.length }}</span>
      </div>
      <div class="ml-auto flex items-center gap-2">
        <button v-if="submitted" type="button" class="btn btn-ghost min-h-10" @click="resetQuiz">
          <RotateCcw :size="15" />
          <span>Cuba lagi</span>
        </button>
        <button v-else type="button" class="btn btn-primary min-h-10" @click="submitQuiz">
          Semak jawapan
        </button>
      </div>
    </div>
  </section>
</template>
