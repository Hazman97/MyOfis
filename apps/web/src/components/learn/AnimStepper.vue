<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-vue-next";

const props = withDefaults(
  defineProps<{
    steps: readonly string[];
    modelValue?: number;
    stepMs?: number;
    autoPlay?: boolean;
  }>(),
  {
    modelValue: 0,
    stepMs: 2200,
    autoPlay: false,
  },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: number): void;
}>();

const playing = ref(false);
const speed = ref<0.5 | 1 | 2>(1);
const reducedMotion = ref(false);
const stageEl = ref<HTMLElement | null>(null);
let timer: ReturnType<typeof setInterval> | null = null;

const stepIndex = computed({
  get: () => Math.max(0, Math.min(Math.max(0, props.steps.length - 1), props.modelValue)),
  set: (v: number) => emit("update:modelValue", v),
});

const currentCaption = computed(() => props.steps[stepIndex.value] ?? "");

function clearTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function startTimer() {
  clearTimer();
  if (!playing.value || props.steps.length <= 1) return;
  const interval = Math.max(400, Math.round(props.stepMs / speed.value));
  timer = setInterval(() => {
    if (stepIndex.value < props.steps.length - 1) {
      stepIndex.value = stepIndex.value + 1;
    } else {
      playing.value = false;
      clearTimer();
    }
  }, interval);
}

function togglePlay() {
  if (props.steps.length <= 1) return;
  if (!playing.value && stepIndex.value >= props.steps.length - 1) {
    stepIndex.value = 0;
  }
  playing.value = !playing.value;
}

function prevStep() {
  playing.value = false;
  if (stepIndex.value > 0) stepIndex.value = stepIndex.value - 1;
}

function nextStep() {
  playing.value = false;
  if (stepIndex.value < props.steps.length - 1) stepIndex.value = stepIndex.value + 1;
}

function reset() {
  playing.value = false;
  stepIndex.value = 0;
}

function setSpeed(s: 0.5 | 1 | 2) {
  speed.value = s;
  if (playing.value) startTimer();
}

function onKeydown(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    togglePlay();
  } else if (e.code === "ArrowRight") {
    e.preventDefault();
    nextStep();
  } else if (e.code === "ArrowLeft") {
    e.preventDefault();
    prevStep();
  }
}

watch([playing, speed], () => {
  if (playing.value) startTimer();
  else clearTimer();
});

watch(
  () => props.steps.length,
  (len) => {
    if (stepIndex.value >= len) stepIndex.value = Math.max(0, len - 1);
  },
);

onMounted(() => {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    reducedMotion.value = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  if (props.autoPlay && !reducedMotion.value && props.steps.length > 1) {
    playing.value = true;
  }
});

onBeforeUnmount(() => {
  clearTimer();
});
</script>

<template>
  <div
    ref="stageEl"
    tabindex="0"
    class="rounded-xl border border-line bg-surface-2/60 p-3 sm:p-4 space-y-3 focus:outline-none focus:ring-2 focus:ring-accent/50"
    @keydown="onKeydown"
  >
    <!-- Optional top toolbar slot (e.g. mode switcher) -->
    <slot name="controls" />

    <!-- Fixed-aspect SVG / interactive stage -->
    <div class="w-full overflow-hidden rounded-lg border border-line bg-surface p-2 sm:p-3">
      <slot :step="stepIndex" :playing="playing" :speed="speed" :reduced-motion="reducedMotion" />
    </div>

    <!-- Step caption -->
    <div
      v-if="steps.length > 0"
      class="rounded-lg border border-line bg-surface px-3 py-2.5 text-sm leading-relaxed text-fg"
      aria-live="polite"
    >
      <span class="mr-2 font-mono text-xs font-semibold text-accent">
        Langkah {{ stepIndex + 1 }}/{{ steps.length }}
      </span>
      <span>{{ currentCaption }}</span>
    </div>

    <!-- Playback controls & step dots -->
    <div v-if="steps.length > 1" class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="btn btn-primary btn-sm min-h-10 min-w-10 px-3"
          :aria-label="playing ? 'Jeda' : 'Main'"
          @click="togglePlay"
        >
          <Pause v-if="playing" :size="15" />
          <Play v-else :size="15" />
          <span>{{ playing ? "Jeda" : "Main" }}</span>
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm min-h-10 min-w-10"
          :disabled="stepIndex <= 0"
          aria-label="Langkah sebelum"
          @click="prevStep"
        >
          <ChevronLeft :size="16" />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm min-h-10 min-w-10"
          :disabled="stepIndex >= steps.length - 1"
          aria-label="Langkah seterusnya"
          @click="nextStep"
        >
          <ChevronRight :size="16" />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm min-h-10 min-w-10"
          aria-label="Mula semula"
          @click="reset"
        >
          <RotateCcw :size="15" />
        </button>
      </div>

      <!-- Step dots -->
      <div class="flex items-center gap-1.5" role="tablist" aria-label="Langkah animasi">
        <button
          v-for="(_, idx) in steps"
          :key="idx"
          type="button"
          class="flex h-8 w-6 items-center justify-center rounded focus:outline-none focus:ring-2 focus:ring-accent/50"
          :aria-label="`Langkah ${idx + 1}`"
          :aria-selected="idx === stepIndex"
          @click="playing = false; stepIndex = idx"
        >
          <span
            class="block h-2.5 rounded-full transition-all"
            :class="idx === stepIndex ? 'w-5 bg-accent' : idx < stepIndex ? 'w-2.5 bg-accent/50' : 'w-2.5 bg-line-strong'"
          />
        </button>
      </div>

      <!-- Speed pills -->
      <div class="flex items-center gap-1" aria-label="Kelajuan animasi">
        <button
          v-for="s in ([0.5, 1, 2] as const)"
          :key="s"
          type="button"
          class="btn btn-sm min-h-10 px-2.5 font-mono text-xs"
          :class="speed === s ? 'btn-primary' : 'btn-ghost'"
          @click="setSpeed(s)"
        >
          {{ s }}×
        </button>
      </div>
    </div>
  </div>
</template>
