<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AnimStepper from "./AnimStepper.vue";

type Mode = "hub" | "switch" | "router";

const mode = ref<Mode>("hub");
const step = ref(0);

const MODE_STEPS: Record<Mode, string[]> = {
  hub: [
    "PC A mahu hantar frame ke PC C. Frame masuk ke Port 1 pada Hub.",
    "Hub (Layer 1) tidak tahu alamat MAC — ia mengulang isyarat elektrik ke SEMUA port lain (Port 2, 3, dan 4) serentak!",
    "PC C terima frame; PC B dan PC D terpaksa membuangnya. Semua port berkongsi satu collision domain.",
  ],
  switch: [
    "PC A menghantar frame untuk PC C (MAC C). Switch (Layer 2) sudah belajar jadual MAC: Port 3 = PC C.",
    "Switch menyemak MAC table dan meneruskan frame HANYA keluar melalui Port 3 menuju PC C.",
    "PC B dan PC D tidak diganggu sama sekali — setiap port ialah collision domain berasingan (full-duplex).",
  ],
  router: [
    "PC A (LAN Pejabat) mahu capai pelayan di rangkaian lain (WAN / AWS). Frame dihantar ke Default Gateway (Router).",
    "Router (Layer 3) membaca alamat IP destinasi, menyemak routing table, dan memilih pautan keluar ke rangkaian lain.",
    "Paket keluar melalui antaramuka WAN menuju rangkaian destinasi — PC B, C, dan D dalam LAN tidak menerima salinan.",
  ],
};

const steps = computed(() => MODE_STEPS[mode.value]);

watch(mode, () => {
  step.value = 0;
});

const centerLabel = computed(() =>
  mode.value === "hub" ? "HUB (L1)" : mode.value === "switch" ? "SWITCH (L2)" : "ROUTER (L3)",
);

// Visual node coordinates on 640x300 viewBox
const PC_A = { x: 88, y: 78, label: "PC A", sub: "Pengirim" };
const PC_B = { x: 88, y: 222, label: "PC B", sub: "Port 2" };
const PC_C = { x: 552, y: 78, label: "PC C", sub: "Destinasi LAN" };
const PC_D = { x: 552, y: 222, label: "PC D", sub: "Port 4" };
const CENTER = { x: 320, y: 150 };
const WAN = { x: 320, y: 36 };
</script>

<template>
  <AnimStepper v-model="step" :steps="steps">
    <template #controls>
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Pilih peranti">
        <button
          v-for="m in ([{ id: 'hub', label: 'Hub (Layer 1)' }, { id: 'switch', label: 'Switch (Layer 2)' }, { id: 'router', label: 'Router (Layer 3)' }] as const)"
          :key="m.id"
          type="button"
          class="btn btn-sm min-h-10"
          :class="mode === m.id ? 'btn-primary' : 'btn-ghost'"
          @click="mode = m.id"
        >
          {{ m.label }}
        </button>
      </div>
    </template>

    <template #default="{ step: cur, reducedMotion }">
      <svg viewBox="0 0 640 300" class="w-full h-auto block" role="img" :aria-label="`Animasi ${centerLabel}`">
        <!-- Links to 4 PCs -->
        <line :x1="PC_A.x + 42" :y1="PC_A.y" :x2="CENTER.x - 52" :y2="CENTER.y - 14" stroke="var(--line-strong)" stroke-width="3" />
        <line :x1="PC_B.x + 42" :y1="PC_B.y" :x2="CENTER.x - 52" :y2="CENTER.y + 14" stroke="var(--line-strong)" stroke-width="3" />
        <line :x1="CENTER.x + 52" :y1="CENTER.y - 14" :x2="PC_C.x - 42" :y2="PC_C.y" stroke="var(--line-strong)" stroke-width="3" />
        <line :x1="CENTER.x + 52" :y1="CENTER.y + 14" :x2="PC_D.x - 42" :y2="PC_D.y" stroke="var(--line-strong)" stroke-width="3" />

        <!-- WAN uplink (only shown in Router mode) -->
        <g v-if="mode === 'router'">
          <line :x1="CENTER.x" :y1="CENTER.y - 34" :x2="WAN.x" :y2="WAN.y + 22" stroke="var(--info)" stroke-width="3" stroke-dasharray="6 4" />
          <rect :x="WAN.x - 86" :y="WAN.y - 18" width="172" height="36" rx="18" fill="var(--info-soft)" stroke="var(--info)" stroke-width="2" />
          <text :x="WAN.x" :y="WAN.y + 5" text-anchor="middle" font-size="13" font-weight="700" fill="var(--info)">Rangkaian Lain / WAN</text>
        </g>

        <!-- Active highlighted paths -->
        <!-- Step 0: PC A -> Center -->
        <line
          v-if="cur >= 0"
          :x1="PC_A.x + 42"
          :y1="PC_A.y"
          :x2="CENTER.x - 52"
          :y2="CENTER.y - 14"
          stroke="var(--accent)"
          stroke-width="4"
        />

        <!-- Step 1+: outgoing lines depending on device -->
        <template v-if="cur >= 1 && mode === 'hub'">
          <line :x1="CENTER.x - 52" :y1="CENTER.y + 14" :x2="PC_B.x + 42" :y2="PC_B.y" stroke="var(--signal)" stroke-width="4" />
          <line :x1="CENTER.x + 52" :y1="CENTER.y - 14" :x2="PC_C.x - 42" :y2="PC_C.y" stroke="var(--accent)" stroke-width="4" />
          <line :x1="CENTER.x + 52" :y1="CENTER.y + 14" :x2="PC_D.x - 42" :y2="PC_D.y" stroke="var(--signal)" stroke-width="4" />
        </template>
        <template v-if="cur >= 1 && mode === 'switch'">
          <line :x1="CENTER.x + 52" :y1="CENTER.y - 14" :x2="PC_C.x - 42" :y2="PC_C.y" stroke="var(--accent)" stroke-width="4" />
        </template>
        <template v-if="cur >= 1 && mode === 'router'">
          <line :x1="CENTER.x" :y1="CENTER.y - 34" :x2="WAN.x" :y2="WAN.y + 22" stroke="var(--info)" stroke-width="4" />
        </template>

        <!-- Central device box -->
        <rect
          :x="CENTER.x - 62"
          :y="CENTER.y - 34"
          width="124"
          height="68"
          rx="14"
          fill="var(--surface-2)"
          :stroke="mode === 'router' ? 'var(--info)' : mode === 'switch' ? 'var(--accent)' : 'var(--signal)'"
          stroke-width="2.5"
        />
        <text :x="CENTER.x" :y="CENTER.y + 4" text-anchor="middle" font-size="14" font-weight="800" fill="var(--fg)">
          {{ centerLabel }}
        </text>

        <!-- 4 PCs -->
        <g v-for="(pc, idx) in [PC_A, PC_B, PC_C, PC_D]" :key="pc.label">
          <rect
            :x="pc.x - 44"
            :y="pc.y - 28"
            width="88"
            height="56"
            rx="12"
            fill="var(--surface-2)"
            :stroke="
              idx === 0
                ? 'var(--accent)'
                : idx === 2 && cur >= 2 && mode !== 'router'
                  ? 'var(--accent)'
                  : (idx === 1 || idx === 3) && cur >= 2 && mode === 'hub'
                    ? 'var(--signal)'
                    : 'var(--line-strong)'
            "
            stroke-width="2"
          />
          <text :x="pc.x" :y="pc.y - 3" text-anchor="middle" font-size="14" font-weight="700" fill="var(--fg)">
            {{ pc.label }}
          </text>
          <text :x="pc.x" :y="pc.y + 16" text-anchor="middle" font-size="11" fill="var(--muted)">
            {{
              idx === 2 && cur >= 2 && mode !== 'router'
                ? "Terima ✓"
                : (idx === 1 || idx === 3) && cur >= 2 && mode === 'hub'
                  ? "Buang ✕"
                  : pc.sub
            }}
          </text>
        </g>

        <!-- Packet dots showing current step position -->
        <circle
          v-if="cur === 0"
          :cx="reducedMotion ? 198 : 210"
          :cy="reducedMotion ? 110 : 114"
          r="9"
          fill="var(--accent)"
        />
        <template v-if="cur === 1 && mode === 'hub'">
          <circle cx="204" cy="188" r="8" fill="var(--signal)" />
          <circle cx="436" cy="112" r="8" fill="var(--accent)" />
          <circle cx="436" cy="188" r="8" fill="var(--signal)" />
        </template>
        <circle v-if="cur === 1 && mode === 'switch'" cx="436" cy="112" r="9" fill="var(--accent)" />
        <circle v-if="cur === 1 && mode === 'router'" cx="320" cy="86" r="9" fill="var(--info)" />
        <circle v-if="cur === 2 && mode === 'router'" cx="320" cy="40" r="9" fill="var(--info)" />
      </svg>
    </template>
  </AnimStepper>
</template>
