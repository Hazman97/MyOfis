<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RotateCw, Check, X } from "lucide-vue-next";

export interface DeckCardItem {
  id: string;
  front: string;
  back: string;
  hint?: string;
  box: number;
  lessonTitle: string;
}

const props = defineProps<{
  cards: DeckCardItem[];
}>();

const emit = defineEmits<{
  (e: "answer", cardId: string, remembered: boolean): void;
}>();

const flipped = ref(false);
const current = computed(() => props.cards[0] ?? null);

watch(
  () => current.value?.id,
  () => {
    flipped.value = false;
  },
);

function flip() {
  flipped.value = !flipped.value;
}

function choose(remembered: boolean) {
  if (!current.value) return;
  emit("answer", current.value.id, remembered);
  flipped.value = false;
}
</script>

<template>
  <div v-if="current" class="mx-auto max-w-xl space-y-4">
    <div class="flex items-center justify-between text-xs text-muted">
      <span class="truncate">{{ current.lessonTitle }}</span>
      <span class="chip font-mono">Kotak {{ current.box }}/6 · Baki {{ cards.length }}</span>
    </div>

    <!-- Card surface: 3D flip on motion-safe, plain swap on prefers-reduced-motion -->
    <button
      type="button"
      class="flashcard-stage block w-full min-h-64 cursor-pointer rounded-2xl text-left focus:outline-none focus:ring-2 focus:ring-accent/50"
      :aria-expanded="flipped"
      @click="flip"
    >
      <div class="flashcard-inner" :class="{ 'is-flipped': flipped }">
        <!-- Front face -->
        <div class="flashcard-face flashcard-front card flex flex-col justify-between p-6">
          <div class="flex items-center justify-between text-xs text-faint">
            <span class="sign">SOALAN</span>
            <span class="inline-flex items-center gap-1"><RotateCw :size="12" /> Ketik untuk pusing</span>
          </div>
          <div class="my-6 text-center space-y-2">
            <p class="text-xl font-bold leading-snug text-fg sm:text-2xl">{{ current.front }}</p>
            <p v-if="current.hint" class="text-xs text-muted">Petunjuk: {{ current.hint }}</p>
          </div>
          <div class="text-center text-xs text-faint">Ketik kad untuk lihat jawapan</div>
        </div>

        <!-- Back face -->
        <div class="flashcard-face flashcard-back card flex flex-col justify-between border-accent/40 bg-accent-soft/40 p-6">
          <div class="flex items-center justify-between text-xs text-accent">
            <span class="sign">JAWAPAN</span>
            <span class="inline-flex items-center gap-1"><RotateCw :size="12" /> Ketik untuk pusing</span>
          </div>
          <div class="my-6 text-center space-y-2">
            <p class="text-base font-medium leading-relaxed text-fg sm:text-lg">{{ current.back }}</p>
          </div>
          <div class="text-center text-xs text-muted">Pilih sama ada kau ingat atau tidak di bawah</div>
        </div>
      </div>
    </button>

    <!-- Action buttons -->
    <div class="grid grid-cols-2 gap-3">
      <button
        type="button"
        class="btn min-h-12 border-danger/40 bg-danger-soft text-danger hover:bg-danger/20"
        @click="choose(false)"
      >
        <X :size="17" />
        <span>Tak ingat</span>
      </button>
      <button
        type="button"
        class="btn btn-primary min-h-12"
        @click="choose(true)"
      >
        <Check :size="17" />
        <span>Ingat</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.flashcard-stage {
  perspective: 1200px;
}
.flashcard-inner {
  position: relative;
  width: 100%;
  min-height: 16rem;
  transform-style: preserve-3d;
  transition: transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
}
.flashcard-inner.is-flipped {
  transform: rotateY(180deg);
}
.flashcard-face {
  position: absolute;
  inset: 0;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}
.flashcard-back {
  transform: rotateY(180deg);
}
@media (prefers-reduced-motion: reduce) {
  .flashcard-inner {
    transition: none;
    transform-style: flat;
  }
  .flashcard-inner.is-flipped {
    transform: none;
  }
  .flashcard-front {
    display: flex;
  }
  .flashcard-back {
    display: none;
    transform: none;
  }
  .flashcard-inner.is-flipped .flashcard-front {
    display: none;
  }
  .flashcard-inner.is-flipped .flashcard-back {
    display: flex;
  }
}
</style>
