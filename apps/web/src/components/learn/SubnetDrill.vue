<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { CheckCircle2, Flame, RefreshCw, Timer, Trophy, XCircle } from "lucide-vue-next";
import { checkDrillAnswer, generateSubnetQuestion, type SubnetDrillQuestion } from "@agent-office/shared";
import { useLearnStore } from "../../learn/store.ts";

const props = withDefaults(
  defineProps<{
    initialSeed?: number;
  }>(),
  {
    initialSeed: 0,
  },
);

const learn = useLearnStore();

const seed = ref(props.initialSeed || Math.floor(Date.now() % 1_000_000));
const question = ref<SubnetDrillQuestion>(generateSubnetQuestion(seed.value));
const input = ref("");
const result = ref<"idle" | "correct" | "wrong">("idle");
const streak = ref(0);
const elapsed = ref(0);

let clock: ReturnType<typeof setInterval> | null = null;

function startClock() {
  if (clock) clearInterval(clock);
  elapsed.value = 0;
  clock = setInterval(() => {
    if (result.value === "idle") elapsed.value++;
  }, 1000);
}

onMounted(() => {
  void learn.load();
  startClock();
});
onBeforeUnmount(() => {
  if (clock) clearInterval(clock);
});

const bestScore = computed(() => Math.max(learn.state.drillBest, streak.value));

function submit() {
  if (!input.value.trim() || result.value !== "idle") return;
  if (checkDrillAnswer(question.value, input.value)) {
    result.value = "correct";
    streak.value++;
    learn.recordDrillBest(streak.value);
  } else {
    result.value = "wrong";
    streak.value = 0;
  }
}

function nextQuestion() {
  seed.value = (seed.value * 1664525 + 1013904223) >>> 0;
  question.value = generateSubnetQuestion(seed.value);
  input.value = "";
  result.value = "idle";
  startClock();
}
</script>

<template>
  <div class="space-y-4 rounded-xl border border-line bg-surface-2/50 p-4">
    <!-- Top stats row -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <span class="chip font-mono text-xs">
          <Timer :size="13" class="shrink-0 text-muted" />
          {{ elapsed }}s
        </span>
        <span class="chip font-mono text-xs" :class="streak > 0 ? 'border-accent/40 bg-accent-soft text-accent' : ''">
          <Flame :size="13" class="shrink-0" />
          Streak: {{ streak }}
        </span>
        <span class="chip font-mono text-xs border-review/40 bg-review-soft/40 text-review">
          <Trophy :size="13" class="shrink-0" />
          Rekod: {{ bestScore }}
        </span>
      </div>
      <button type="button" class="btn btn-ghost btn-sm min-h-10" @click="nextQuestion">
        <RefreshCw :size="14" class="shrink-0" />
        Soalan lain
      </button>
    </div>

    <!-- Question prompt -->
    <div class="rounded-xl border border-line bg-surface p-4 space-y-3">
      <div class="sign text-[10px] text-accent">LATIHAN SUBNETTING</div>
      <p class="text-base font-semibold leading-relaxed text-fg">{{ question.prompt }}</p>

      <form class="flex flex-col gap-2 sm:flex-row" @submit.prevent="submit">
        <input
          v-model="input"
          type="text"
          spellcheck="false"
          autocomplete="off"
          :disabled="result !== 'idle'"
          :placeholder="question.placeholder"
          class="input min-h-11 min-w-0 flex-1 font-mono text-sm"
          aria-label="Jawapan subnet"
        />
        <button
          v-if="result === 'idle'"
          type="submit"
          class="btn btn-primary min-h-11 shrink-0 px-5"
          :disabled="!input.trim()"
        >
          Semak
        </button>
        <button
          v-else
          type="button"
          class="btn btn-primary min-h-11 shrink-0 px-5"
          @click="nextQuestion"
        >
          Soalan seterusnya
        </button>
      </form>
    </div>

    <!-- Correct feedback -->
    <div
      v-if="result === 'correct'"
      class="flex items-start gap-2.5 rounded-xl border border-accent/40 bg-accent-soft/50 p-3.5 text-sm text-fg"
      role="status"
    >
      <CheckCircle2 :size="18" class="mt-0.5 shrink-0 text-accent" />
      <div>
        <div class="font-semibold text-accent">Betul! ({{ question.answer }})</div>
        <p class="mt-0.5 text-xs text-muted">Dijawab dalam {{ elapsed }} saat. Teruskan untuk tingkatkan streak!</p>
      </div>
    </div>

    <!-- Wrong feedback with worked magic-number steps -->
    <div
      v-else-if="result === 'wrong'"
      class="space-y-2.5 rounded-xl border border-danger/35 bg-danger-soft/40 p-4 text-sm"
      role="alert"
    >
      <div class="flex items-start gap-2 text-danger font-semibold">
        <XCircle :size="18" class="mt-0.5 shrink-0" />
        <span>Kurang tepat. Jawapan sebenar: <code class="font-mono text-fg">{{ question.answer }}</code></span>
      </div>
      <div class="rounded-lg border border-line bg-surface p-3 space-y-1.5">
        <div class="text-xs font-semibold uppercase tracking-wider text-muted">Langkah kiraan:</div>
        <ol class="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-fg">
          <li v-for="(s, idx) in question.steps" :key="idx">{{ s }}</li>
        </ol>
      </div>
    </div>
  </div>
</template>
