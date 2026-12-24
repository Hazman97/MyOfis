<script setup lang="ts">
import { computed, ref } from "vue";
import AnimStepper from "./AnimStepper.vue";

const step = ref(0);

interface MacEntry {
  port: string;
  mac: string;
  age: string;
  fresh?: boolean;
  expiring?: boolean;
}

interface MacStep {
  activePorts: string[]; // ports receiving frame
  sourcePort: string | null;
  frameLabel: string;
  mode: "idle" | "flood" | "unicast" | "age";
  table: MacEntry[];
  caption: string;
}

const STEPS: MacStep[] = [
  {
    activePorts: [],
    sourcePort: null,
    frameLabel: "",
    mode: "idle",
    table: [],
    caption: "Switch baru dihidupkan: jadual MAC (CAM table) masih kosong. Switch belum tahu peranti mana di port mana.",
  },
  {
    activePorts: ["Fa0/2", "Fa0/3", "Fa0/4"],
    sourcePort: "Fa0/1",
    frameLabel: "Src: AA:AA → Dst: BB:BB",
    mode: "flood",
    table: [{ port: "Fa0/1", mac: "AA:AA (PC A)", age: "0s", fresh: true }],
    caption: "PC A hantar frame ke PC B. Switch belajar Src MAC AA:AA ada di Fa0/1. Kerana BB:BB tiada dalam jadual, switch FLOOD ke semua port lain (Fa0/2, Fa0/3, Fa0/4) kecuali Fa0/1.",
  },
  {
    activePorts: ["Fa0/1"],
    sourcePort: "Fa0/2",
    frameLabel: "Src: BB:BB → Dst: AA:AA",
    mode: "unicast",
    table: [
      { port: "Fa0/1", mac: "AA:AA (PC A)", age: "2s" },
      { port: "Fa0/2", mac: "BB:BB (PC B)", age: "0s", fresh: true },
    ],
    caption: "PC B membalas ke PC A. Switch belajar BB:BB ada di Fa0/2. Kerana AA:AA sudah diketahui di Fa0/1, switch FORWARD unicast terus ke Fa0/1 sahaja — tiada flooding!",
  },
  {
    activePorts: ["Fa0/1"],
    sourcePort: "Fa0/3",
    frameLabel: "Src: CC:CC → Dst: AA:AA",
    mode: "unicast",
    table: [
      { port: "Fa0/1", mac: "AA:AA (PC A)", age: "5s" },
      { port: "Fa0/2", mac: "BB:BB (PC B)", age: "3s" },
      { port: "Fa0/3", mac: "CC:CC (PC C)", age: "0s", fresh: true },
    ],
    caption: "PC C hantar ke PC A. Switch belajar CC:CC di Fa0/3 dan terus hantar unicast ke Fa0/1. PC B dan PC D tidak diganggu.",
  },
  {
    activePorts: [],
    sourcePort: null,
    frameLabel: "Aging timer tamat (300s)",
    mode: "age",
    table: [
      { port: "Fa0/1", mac: "AA:AA (PC A)", age: "12s" },
      { port: "Fa0/2", mac: "BB:BB (PC B)", age: "300s (tamat)", expiring: true },
      { port: "Fa0/3", mac: "CC:CC (PC C)", age: "8s" },
    ],
    caption: "Aging timer (lalai 300 saat pada Cisco): jika PC B diam selama 5 minit, rekod BB:BB dipadam daripada MAC table supaya jadual tidak penuh dan perubahan port boleh dikesan.",
  },
];

const captions = STEPS.map((s) => s.caption);
const current = computed(() => STEPS[step.value] ?? STEPS[0]!);

const PCS = [
  { id: "Fa0/1", name: "PC A", mac: "AA:AA", x: 64, y: 40 },
  { id: "Fa0/2", name: "PC B", mac: "BB:BB", x: 64, y: 112 },
  { id: "Fa0/3", name: "PC C", mac: "CC:CC", x: 64, y: 184 },
  { id: "Fa0/4", name: "PC D", mac: "DD:DD", x: 64, y: 256 },
];

function wireColor(portId: string): string {
  if (current.value.sourcePort === portId) return "var(--accent)";
  if (current.value.activePorts.includes(portId)) {
    return current.value.mode === "flood" ? "var(--signal)" : "var(--info)";
  }
  return "var(--line-strong)";
}
</script>

<template>
  <AnimStepper v-model="step" :steps="captions">
    <template #default="{ reducedMotion }">
      <svg
        viewBox="0 0 680 310"
        class="h-auto w-full select-none"
        role="img"
        aria-label="Animasi Switch MAC Table Learning dan Flooding"
      >
        <!-- Wires from PCs to Switch -->
        <g v-for="pc in PCS" :key="`w-${pc.id}`">
          <line
            x1="126"
            :y1="pc.y + 18"
            x2="246"
            y2="155"
            :stroke="wireColor(pc.id)"
            :stroke-width="current.sourcePort === pc.id || current.activePorts.includes(pc.id) ? 3 : 1.5"
            :stroke-dasharray="current.activePorts.includes(pc.id) && !reducedMotion ? '6 4' : undefined"
          />
          <rect
            x="22"
            :y="pc.y"
            width="104"
            height="38"
            rx="8"
            :fill="current.sourcePort === pc.id ? 'var(--accent-soft)' : current.activePorts.includes(pc.id) ? 'var(--surface-2)' : 'var(--surface)'"
            :stroke="wireColor(pc.id)"
            :stroke-width="current.sourcePort === pc.id || current.activePorts.includes(pc.id) ? 2 : 1"
          />
          <text x="34" :y="pc.y + 16" fill="var(--fg)" font-size="11" font-weight="700">{{ pc.name }}</text>
          <text x="116" :y="pc.y + 16" text-anchor="end" fill="var(--muted)" font-size="9" font-family="monospace">{{ pc.id }}</text>
          <text x="34" :y="pc.y + 30" fill="var(--muted)" font-size="10" font-family="monospace">{{ pc.mac }}</text>
        </g>

        <!-- Switch Box -->
        <rect x="246" y="106" width="128" height="98" rx="12" fill="var(--surface-2)" stroke="var(--accent)" stroke-width="2" />
        <text x="310" y="138" text-anchor="middle" fill="var(--fg)" font-size="13" font-weight="700">L2 Switch</text>
        <text x="310" y="156" text-anchor="middle" fill="var(--muted)" font-size="10">4-Port Gigabit</text>
        <rect
          v-if="current.mode !== 'idle'"
          x="258"
          y="168"
          width="104"
          height="22"
          rx="6"
          :fill="current.mode === 'flood' ? 'var(--signal-soft)' : current.mode === 'unicast' ? 'var(--info-soft)' : 'var(--danger-soft)'"
        />
        <text
          v-if="current.mode !== 'idle'"
          x="310"
          y="183"
          text-anchor="middle"
          :fill="current.mode === 'flood' ? 'var(--signal)' : current.mode === 'unicast' ? 'var(--info)' : 'var(--danger)'"
          font-size="10"
          font-weight="700"
        >
          {{ current.mode === "flood" ? "FLOODING" : current.mode === "unicast" ? "UNICAST FWD" : "AGEING OUT" }}
        </text>

        <!-- Active frame pill -->
        <g v-if="current.frameLabel">
          <rect x="206" y="28" width="208" height="28" rx="8" fill="var(--surface-2)" stroke="var(--line-strong)" />
          <text x="310" y="46" text-anchor="middle" fill="var(--fg)" font-size="10.5" font-weight="600" font-family="monospace">
            {{ current.frameLabel }}
          </text>
        </g>

        <!-- MAC Address Table (Right) -->
        <rect x="412" y="34" width="246" height="242" rx="12" fill="var(--surface-2)" stroke="var(--line-strong)" />
        <text x="428" y="58" fill="var(--fg)" font-size="12" font-weight="700">MAC Address Table (CAM)</text>
        <line x1="412" y1="68" x2="658" y2="68" stroke="var(--line)" />
        <text x="428" y="86" fill="var(--muted)" font-size="10" font-weight="600">PORT</text>
        <text x="488" y="86" fill="var(--muted)" font-size="10" font-weight="600">MAC</text>
        <text x="644" y="86" text-anchor="end" fill="var(--muted)" font-size="10" font-weight="600">UMUR</text>
        <line x1="412" y1="94" x2="658" y2="94" stroke="var(--line)" />

        <text v-if="!current.table.length" x="535" y="156" text-anchor="middle" fill="var(--faint)" font-size="11">
          (kosong — belum belajar MAC)
        </text>

        <g v-for="(row, rIdx) in current.table" :key="row.port">
          <rect
            x="420"
            :y="102 + rIdx * 36"
            width="230"
            height="30"
            rx="6"
            :fill="row.expiring ? 'var(--danger-soft)' : row.fresh ? 'var(--accent-soft)' : 'var(--surface)'"
            :stroke="row.expiring ? 'var(--danger)' : row.fresh ? 'var(--accent)' : 'var(--line)'"
          />
          <text x="428" :y="121 + rIdx * 36" fill="var(--fg)" font-size="10.5" font-family="monospace" font-weight="600">{{ row.port }}</text>
          <text x="488" :y="121 + rIdx * 36" :fill="row.expiring ? 'var(--danger)' : 'var(--fg)'" font-size="10.5" font-family="monospace">{{ row.mac }}</text>
          <text x="642" :y="121 + rIdx * 36" text-anchor="end" :fill="row.expiring ? 'var(--danger)' : 'var(--muted)'" font-size="10" font-family="monospace">{{ row.age }}</text>
        </g>
      </svg>
    </template>
  </AnimStepper>
</template>
