<script setup lang="ts">
import { computed, ref } from "vue";
import AnimStepper from "./AnimStepper.vue";

const step = ref(0);

interface ArpStep {
  phase: "check" | "broadcast" | "reply" | "cached" | "hit";
  cacheFilled: boolean;
  caption: string;
}

const STEPS: ArpStep[] = [
  {
    phase: "check",
    cacheFilled: false,
    caption: "PC A (192.168.1.10) mahu hantar data ke 192.168.1.20 (PC B). PC A semak ARP cache dahulu — kosong! Ia belum tahu alamat MAC PC B.",
  },
  {
    phase: "broadcast",
    cacheFilled: false,
    caption: "ARP Request (Broadcast FF:FF:FF:FF:FF:FF): PC A menjerit ke seluruh LAN — 'Siapa punya 192.168.1.20? Beritahu 192.168.1.10!' Semua PC (B, C, D) terima.",
  },
  {
    phase: "reply",
    cacheFilled: false,
    caption: "ARP Reply (Unicast): PC C & PC D abaikan kerana IP tidak padan. Hanya PC B membalas secara terus (unicast) ke MAC PC A: '192.168.1.20 adalah aku, MAC BB:BB:BB:BB:BB:BB.'",
  },
  {
    phase: "cached",
    cacheFilled: true,
    caption: "ARP Cache dikemas kini: PC A simpan pasangan 192.168.1.20 → BB:BB:BB:BB:BB:BB dalam ARP cache dan mula menghantar frame data ke PC B.",
  },
  {
    phase: "hit",
    cacheFilled: true,
    caption: "Cubaan kedua (Cache Hit!): Bila PC A hantar paket seterusnya ke 192.168.1.20, MAC sudah ada dalam ARP cache — tiada lagi ARP broadcast, terus hantar frame unicast!",
  },
];

const captions = STEPS.map((s) => s.caption);
const current = computed(() => STEPS[step.value] ?? STEPS[0]!);
</script>

<template>
  <AnimStepper v-model="step" :steps="captions">
    <template #default="{ reducedMotion }">
      <svg
        viewBox="0 0 680 300"
        class="h-auto w-full select-none"
        role="img"
        aria-label="Animasi ARP Request Broadcast, ARP Reply Unicast dan ARP Cache"
      >
        <!-- PC A (Left) -->
        <rect
          x="24"
          y="96"
          width="136"
          height="66"
          rx="10"
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          stroke-width="2"
        />
        <text x="92" y="118" text-anchor="middle" fill="var(--fg)" font-size="12" font-weight="700">PC A (Pengirim)</text>
        <text x="92" y="135" text-anchor="middle" fill="var(--accent)" font-size="10.5" font-family="monospace">192.168.1.10</text>
        <text x="92" y="150" text-anchor="middle" fill="var(--muted)" font-size="9.5" font-family="monospace">MAC: AA:AA</text>

        <!-- ARP Cache box under PC A -->
        <rect
          x="24"
          y="182"
          width="174"
          height="92"
          rx="10"
          fill="var(--surface-2)"
          :stroke="current.cacheFilled ? 'var(--accent)' : 'var(--line-strong)'"
          :stroke-width="current.cacheFilled ? 1.5 : 1"
        />
        <text x="36" y="202" fill="var(--fg)" font-size="10.5" font-weight="700">ARP Cache PC A</text>
        <line x1="24" y1="210" x2="198" y2="210" stroke="var(--line)" />
        <text v-if="!current.cacheFilled" x="111" y="246" text-anchor="middle" fill="var(--faint)" font-size="10.5">
          (kosong — cache miss)
        </text>
        <g v-else>
          <rect x="32" y="220" width="158" height="24" rx="5" fill="var(--accent-soft)" />
          <text x="40" y="236" fill="var(--fg)" font-size="10" font-family="monospace" font-weight="600">
            .1.20 → BB:BB
          </text>
          <text x="36" y="262" fill="var(--accent)" font-size="9.5" font-weight="600">
            {{ current.phase === "hit" ? "✓ Cache Hit — terus hantar!" : "✓ Disimpan dalam cache" }}
          </text>
        </g>

        <!-- LAN Bus / Switch in center -->
        <rect x="264" y="110" width="96" height="44" rx="8" fill="var(--surface-2)" stroke="var(--line-strong)" />
        <text x="312" y="136" text-anchor="middle" fill="var(--fg)" font-size="11" font-weight="700">Switch LAN</text>

        <!-- Wire PC A <-> Switch -->
        <line
          x1="160"
          y1="130"
          x2="264"
          y2="130"
          :stroke="current.phase === 'broadcast' ? 'var(--signal)' : current.phase === 'reply' || current.phase === 'hit' ? 'var(--accent)' : 'var(--line-strong)'"
          :stroke-width="current.phase === 'check' ? 1.5 : 3"
          :stroke-dasharray="current.phase !== 'check' && current.phase !== 'cached' && !reducedMotion ? '6 4' : undefined"
        />

        <!-- Target PCs on Right: B (.20), C (.30), D (.40) -->
        <!-- PC B -->
        <line
          x1="360"
          y1="122"
          x2="494"
          y2="58"
          :stroke="current.phase === 'broadcast' ? 'var(--signal)' : current.phase === 'reply' || current.phase === 'hit' ? 'var(--accent)' : 'var(--line-strong)'"
          :stroke-width="current.phase === 'broadcast' || current.phase === 'reply' || current.phase === 'hit' ? 3 : 1.5"
          :stroke-dasharray="(current.phase === 'broadcast' || current.phase === 'reply' || current.phase === 'hit') && !reducedMotion ? '6 4' : undefined"
        />
        <rect
          x="494"
          y="26"
          width="160"
          height="62"
          rx="10"
          :fill="current.phase === 'reply' || current.phase === 'hit' ? 'var(--accent-soft)' : 'var(--surface-2)'"
          :stroke="current.phase === 'reply' || current.phase === 'hit' ? 'var(--accent)' : current.phase === 'broadcast' ? 'var(--signal)' : 'var(--line-strong)'"
          :stroke-width="current.phase === 'reply' || current.phase === 'hit' || current.phase === 'broadcast' ? 2 : 1"
        />
        <text x="574" y="46" text-anchor="middle" fill="var(--fg)" font-size="12" font-weight="700">PC B (Sasaran)</text>
        <text x="574" y="62" text-anchor="middle" fill="var(--info)" font-size="10.5" font-family="monospace">192.168.1.20</text>
        <text x="574" y="77" text-anchor="middle" fill="var(--muted)" font-size="9.5" font-family="monospace">MAC: BB:BB</text>

        <!-- PC C -->
        <line
          x1="360"
          y1="132"
          x2="494"
          y2="146"
          :stroke="current.phase === 'broadcast' ? 'var(--signal)' : 'var(--line-strong)'"
          :stroke-width="current.phase === 'broadcast' ? 2.5 : 1.5"
          :stroke-dasharray="current.phase === 'broadcast' && !reducedMotion ? '6 4' : undefined"
        />
        <rect x="494" y="114" width="160" height="58" rx="10" fill="var(--surface-2)" :stroke="current.phase === 'broadcast' ? 'var(--signal)' : 'var(--line-strong)'" />
        <text x="574" y="134" text-anchor="middle" fill="var(--fg)" font-size="11.5" font-weight="600">PC C</text>
        <text x="574" y="150" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="monospace">192.168.1.30 · CC:CC</text>
        <text v-if="current.phase === 'reply'" x="574" y="164" text-anchor="middle" fill="var(--faint)" font-size="9">(abaikan — bukan IP aku)</text>

        <!-- PC D -->
        <line
          x1="360"
          y1="142"
          x2="494"
          y2="230"
          :stroke="current.phase === 'broadcast' ? 'var(--signal)' : 'var(--line-strong)'"
          :stroke-width="current.phase === 'broadcast' ? 2.5 : 1.5"
          :stroke-dasharray="current.phase === 'broadcast' && !reducedMotion ? '6 4' : undefined"
        />
        <rect x="494" y="200" width="160" height="58" rx="10" fill="var(--surface-2)" :stroke="current.phase === 'broadcast' ? 'var(--signal)' : 'var(--line-strong)'" />
        <text x="574" y="220" text-anchor="middle" fill="var(--fg)" font-size="11.5" font-weight="600">PC D</text>
        <text x="574" y="236" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="monospace">192.168.1.40 · DD:DD</text>
        <text v-if="current.phase === 'reply'" x="574" y="250" text-anchor="middle" fill="var(--faint)" font-size="9">(abaikan — bukan IP aku)</text>

        <!-- Floating banner for current message -->
        <g v-if="current.phase === 'broadcast'">
          <rect x="206" y="22" width="260" height="32" rx="8" fill="var(--signal-soft)" stroke="var(--signal)" />
          <text x="336" y="42" text-anchor="middle" fill="var(--signal)" font-size="10.5" font-weight="700" font-family="monospace">
            BROADCAST: Who has 192.168.1.20?
          </text>
        </g>
        <g v-else-if="current.phase === 'reply'">
          <rect x="206" y="22" width="260" height="32" rx="8" fill="var(--accent-soft)" stroke="var(--accent)" />
          <text x="336" y="42" text-anchor="middle" fill="var(--accent)" font-size="10.5" font-weight="700" font-family="monospace">
            UNICAST REPLY: .1.20 is at BB:BB
          </text>
        </g>
        <g v-else-if="current.phase === 'hit'">
          <rect x="206" y="22" width="260" height="32" rx="8" fill="var(--info-soft)" stroke="var(--info)" />
          <text x="336" y="42" text-anchor="middle" fill="var(--info)" font-size="10.5" font-weight="700" font-family="monospace">
            DATA TERUS (Dst MAC: BB:BB) — Skip ARP
          </text>
        </g>
      </svg>
    </template>
  </AnimStepper>
</template>
