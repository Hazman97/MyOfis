<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import AnimStepper from "./AnimStepper.vue";

const step = ref(0);
const bandwidth = ref(60); // 10..100 (pipe height)
const latency = ref(40); // 10..100 (pipe length)
const jitter = ref(15); // 0..100 (uneven dot spacing)
const packetLoss = ref(5); // 0..40 (% dots fading out)

const phase = ref(0);
const reducedMotion = ref(false);
let rafId: number | null = null;
let lastTs = 0;

const steps = [
  "Lebar paip = Bandwidth (kapasiti maksimum serentak). Panjang paip = Latency (masa perjalanan dari hujung ke hujung).",
  "Jitter menjadikan jarak antara paket tidak sekata — panggilan suara/video akan tersekat jika buffer kehabisan paket.",
  "Packet Loss bermakna sebahagian paket hilang di tengah jalan (titik pudar) — muat turun TCP hantar semula, tetapi panggilan masa nyata terputus.",
];

const pipeHeight = computed(() => Math.round(32 + (bandwidth.value / 100) * 68));
const pipeTop = computed(() => Math.round(110 - pipeHeight.value / 2));
const pipeX1 = computed(() => Math.round(140 - (latency.value / 100) * 70));
const pipeX2 = computed(() => Math.round(500 + (latency.value / 100) * 70));
const pipeWidth = computed(() => pipeX2.value - pipeX1.value);

const dots = computed(() => {
  const count = 8;
  const out: { id: number; cx: number; cy: number; dropped: boolean; opacity: number }[] = [];
  for (let i = 0; i < count; i++) {
    const baseT = ((i / count) + (reducedMotion.value ? 0.15 : phase.value)) % 1;
    // Deterministic jitter offset per dot
    const jitterShift = ((Math.sin(i * 2.7) * jitter.value) / 100) * 0.11;
    const t = Math.max(0.02, Math.min(0.98, baseT + jitterShift));
    const cx = pipeX1.value + 16 + t * (pipeWidth.value - 32);
    const lane = ((i % 3) - 1) * Math.min(22, pipeHeight.value * 0.24);
    const cy = 110 + lane;
    const dropped = (i * 17) % 100 < packetLoss.value;
    const opacity = dropped && t > 0.45 ? Math.max(0.08, 1 - (t - 0.45) * 2.2) : 1;
    out.push({ id: i, cx, cy, dropped, opacity });
  }
  return out;
});

const callVerdict = computed(() => {
  if (packetLoss.value >= 10 || jitter.value >= 50) {
    return "Panggilan video: Tersekat-sekat! Jitter / kehilangan paket tinggi merosakkan audio masa nyata, sedangkan muat turun fail cuma perlahan sedikit kerana TCP menimbal dan menghantar semula.";
  }
  if (latency.value >= 75) {
    return "Panggilan video: Sedikit lengah (cakap bertindih), tetapi muat turun fail tidak terjejas asalkan bandwidth mencukupi.";
  }
  return "Panggilan video & muat turun: Lancar! Bandwidth mencukupi, latency rendah, jitter stabil, dan kehilangan paket minimum.";
});

function tick(ts: number) {
  if (!lastTs) lastTs = ts;
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  // Higher latency = slower visual traversal across the pipe
  const speedFactor = 0.28 - (latency.value / 100) * 0.16;
  phase.value = (phase.value + dt * speedFactor) % 1;
  rafId = requestAnimationFrame(tick);
}

onMounted(() => {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    reducedMotion.value = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  if (!reducedMotion.value && typeof requestAnimationFrame === "function") {
    rafId = requestAnimationFrame(tick);
  }
});

onBeforeUnmount(() => {
  if (rafId !== null) cancelAnimationFrame(rafId);
});
</script>

<template>
  <AnimStepper v-model="step" :steps="steps">
    <div class="space-y-4">
      <svg viewBox="0 0 640 220" class="w-full h-auto block" role="img" aria-label="Animasi paip kualiti rangkaian">
        <!-- Sender / Receiver endpoints -->
        <rect :x="pipeX1 - 54" y="82" width="48" height="56" rx="10" fill="var(--surface-2)" stroke="var(--accent)" stroke-width="2" />
        <text :x="pipeX1 - 30" y="114" text-anchor="middle" font-size="11" font-weight="700" fill="var(--fg)">Mula</text>

        <rect :x="pipeX2 + 6" y="82" width="48" height="56" rx="10" fill="var(--surface-2)" stroke="var(--info)" stroke-width="2" />
        <text :x="pipeX2 + 30" y="114" text-anchor="middle" font-size="11" font-weight="700" fill="var(--fg)">Tamat</text>

        <!-- Pipe body -->
        <rect
          :x="pipeX1"
          :y="pipeTop"
          :width="pipeWidth"
          :height="pipeHeight"
          rx="14"
          fill="var(--surface-2)"
          stroke="var(--line-strong)"
          stroke-width="2.5"
        />

        <!-- Travelling packet dots -->
        <circle
          v-for="d in dots"
          :key="d.id"
          :cx="d.cx"
          :cy="d.cy"
          r="7"
          :fill="d.dropped ? 'var(--danger)' : 'var(--accent)'"
          :opacity="d.opacity"
        />

        <!-- Labels -->
        <text x="320" y="28" text-anchor="middle" font-size="12" font-weight="600" fill="var(--muted)">
          Bandwidth: {{ bandwidth * 10 }} Mbps · Latency: {{ Math.round(5 + latency * 2.4) }} ms · Jitter: {{ Math.round(jitter * 0.9) }} ms · Loss: {{ packetLoss }}%
        </text>
        <text x="320" y="204" text-anchor="middle" font-size="11" fill="var(--muted)">
          Titik hijau = paket selamat · Titik merah pudar = packet loss
        </text>
      </svg>

      <!-- 4 sliders -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="space-y-1 text-xs">
          <div class="flex justify-between font-medium text-fg">
            <span>Bandwidth (lebar paip)</span>
            <span class="font-mono text-accent">{{ bandwidth * 10 }} Mbps</span>
          </div>
          <input v-model.number="bandwidth" type="range" min="10" max="100" class="w-full accent-accent" />
        </label>
        <label class="space-y-1 text-xs">
          <div class="flex justify-between font-medium text-fg">
            <span>Latency (panjang paip)</span>
            <span class="font-mono text-info">{{ Math.round(5 + latency * 2.4) }} ms</span>
          </div>
          <input v-model.number="latency" type="range" min="10" max="100" class="w-full accent-info" />
        </label>
        <label class="space-y-1 text-xs">
          <div class="flex justify-between font-medium text-fg">
            <span>Jitter (rentak tak sekata)</span>
            <span class="font-mono text-signal">{{ Math.round(jitter * 0.9) }} ms</span>
          </div>
          <input v-model.number="jitter" type="range" min="0" max="100" class="w-full accent-signal" />
        </label>
        <label class="space-y-1 text-xs">
          <div class="flex justify-between font-medium text-fg">
            <span>Packet Loss (paip bocor)</span>
            <span class="font-mono text-danger">{{ packetLoss }}%</span>
          </div>
          <input v-model.number="packetLoss" type="range" min="0" max="40" class="w-full accent-danger" />
        </label>
      </div>

      <!-- Video call vs Download explainer line -->
      <div class="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-xs leading-relaxed text-fg">
        {{ callVerdict }}
      </div>
    </div>
  </AnimStepper>
</template>
