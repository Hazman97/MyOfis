<script setup lang="ts">
import { computed, ref } from "vue";
import { bitsToByte, byteToBits, byteToHex } from "@agent-office/shared";
import { Shuffle, CheckCircle2 } from "lucide-vue-next";
import AnimStepper from "./AnimStepper.vue";

const PLACE_VALUES = [128, 64, 32, 16, 8, 4, 2, 1] as const;

const step = ref(0);
const value = ref(168); // 128 + 32 + 8 = 168 (0xA8)
const challengeMode = ref(false);
const targetValue = ref(192);
const solvedCount = ref(0);

const steps = [
  "Setiap suis mewakili 1 bit dengan nilai tempat 128 hingga 1. Klik mana-mana suis untuk tukar 0 ↔ 1.",
  "Jumlah nilai suis yang hidup (ON) menghasilkan nombor decimal (0–255). Contoh: 128 + 32 + 8 = 168.",
  "4 bit kiri = digit hex pertama, 4 bit kanan = digit hex kedua. 1010 = A, 1000 = 8 → 0xA8.",
];

const bits = computed(() => byteToBits(value.value));
const hexStr = computed(() => byteToHex(value.value));
const binaryStr = computed(() => bits.value.join(""));

const activeTerms = computed(() =>
  PLACE_VALUES.filter((_, i) => bits.value[i] === 1),
);

const sumEquation = computed(() => {
  if (activeTerms.value.length === 0) return "0 = 0";
  return `${activeTerms.value.join(" + ")} = ${value.value}`;
});

const challengeSolved = computed(() => challengeMode.value && value.value === targetValue.value);

function toggleBit(idx: number) {
  const next = [...bits.value] as (0 | 1)[];
  next[idx] = next[idx] === 1 ? 0 : 1;
  value.value = bitsToByte(next);
  if (challengeMode.value && value.value === targetValue.value) {
    solvedCount.value++;
  }
}

function onDecimalInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value.trim();
  if (raw === "") {
    value.value = 0;
    return;
  }
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 0 && n <= 255) {
    value.value = n;
  }
}

function onHexInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value.trim().replace(/^0x/i, "");
  if (raw === "") {
    value.value = 0;
    return;
  }
  if (/^[0-9a-fA-F]{1,2}$/.test(raw)) {
    value.value = parseInt(raw, 16);
  }
}

function nextChallenge() {
  challengeMode.value = true;
  let candidate = Math.floor(Math.random() * 254) + 1;
  if (candidate === targetValue.value) candidate = (candidate + 37) % 255 || 1;
  targetValue.value = candidate;
  value.value = 0;
}

function exitChallenge() {
  challengeMode.value = false;
  value.value = 168;
}
</script>

<template>
  <AnimStepper v-model="step" :steps="steps">
    <template #controls>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="btn btn-sm min-h-10"
            :class="!challengeMode ? 'btn-primary' : 'btn-ghost'"
            @click="exitChallenge"
          >
            Mod Eksplorasi
          </button>
          <button
            type="button"
            class="btn btn-sm min-h-10"
            :class="challengeMode ? 'btn-primary' : 'btn-ghost'"
            @click="nextChallenge"
          >
            <Shuffle :size="14" />
            <span>Cabar</span>
          </button>
        </div>
        <span v-if="challengeMode" class="chip border-accent/40 bg-accent-soft text-accent font-mono text-xs">
          Selesai: {{ solvedCount }}
        </span>
      </div>
    </template>

    <div class="space-y-4 py-1">
      <!-- Challenge banner -->
      <div
        v-if="challengeMode"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
        :class="challengeSolved ? 'border-accent bg-accent-soft text-accent' : 'border-info/40 bg-info-soft text-fg'"
      >
        <div class="flex items-center gap-2 text-sm font-medium">
          <CheckCircle2 v-if="challengeSolved" :size="18" class="shrink-0" />
          <span v-if="challengeSolved">
            Tepat! <strong>{{ targetValue }}</strong> = <code>{{ binaryStr }}</code> (<code>0x{{ hexStr }}</code>)
          </span>
          <span v-else>
            Sasaran: hidupkan bit supaya jumlahnya = <strong class="font-mono text-base">{{ targetValue }}</strong>
          </span>
        </div>
        <button type="button" class="btn btn-primary btn-sm min-h-10" @click="nextChallenge">
          Nombor lain
        </button>
      </div>

      <!-- 8 tappable bit switches -->
      <div class="grid grid-cols-4 gap-2 sm:grid-cols-8">
        <button
          v-for="(place, idx) in PLACE_VALUES"
          :key="place"
          type="button"
          class="flex min-h-20 flex-col items-center justify-between rounded-xl border p-2 transition-colors focus:outline-none focus:ring-2 focus:ring-accent/50"
          :class="
            bits[idx] === 1
              ? 'border-accent bg-accent text-accent-ink shadow-sm'
              : 'border-line-strong bg-surface-2 text-muted hover:border-accent/50'
          "
          :aria-pressed="bits[idx] === 1"
          :aria-label="`Bit nilai ${place}: ${bits[idx] === 1 ? 'ON' : 'OFF'}`"
          @click="toggleBit(idx)"
        >
          <span class="font-mono text-[11px] font-semibold opacity-80">{{ place }}</span>
          <span class="font-mono text-2xl font-bold leading-none">{{ bits[idx] }}</span>
          <span class="text-[10px] font-medium uppercase tracking-wider opacity-75">
            {{ idx < 4 ? "Hi" : "Lo" }}
          </span>
        </button>
      </div>

      <!-- Equation + nibble split visual SVG -->
      <div class="rounded-lg border border-line bg-surface-2/70 px-3 py-2.5 text-center font-mono text-sm text-fg">
        {{ sumEquation }}
      </div>

      <!-- Two-way Decimal & Hex inputs (hidden during Challenge so user uses bits) -->
      <div v-if="!challengeMode" class="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label class="space-y-1">
          <span class="label">Decimal (0–255)</span>
          <input
            type="number"
            min="0"
            max="255"
            :value="value"
            class="input min-h-10 font-mono text-base"
            aria-label="Nilai decimal"
            @input="onDecimalInput"
          />
        </label>
        <label class="space-y-1">
          <span class="label">Hexadecimal (00–FF)</span>
          <div class="flex items-center gap-1.5">
            <span class="font-mono text-sm text-muted">0x</span>
            <input
              type="text"
              maxlength="2"
              :value="hexStr"
              class="input min-h-10 font-mono text-base uppercase"
              aria-label="Nilai hexadecimal"
              @input="onHexInput"
            />
          </div>
        </label>
        <div class="space-y-1">
          <span class="label">Binary (2 Nibble)</span>
          <div class="flex min-h-10 items-center justify-center gap-2 rounded-lg border border-line bg-surface-2 px-3 font-mono text-base font-semibold text-fg">
            <span class="text-accent">{{ binaryStr.slice(0, 4) }}</span>
            <span class="text-faint">·</span>
            <span class="text-info">{{ binaryStr.slice(4) }}</span>
            <span class="text-xs text-muted">= {{ hexStr[0] }}{{ hexStr[1] }}</span>
          </div>
        </div>
      </div>
    </div>
  </AnimStepper>
</template>
