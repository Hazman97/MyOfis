<script setup lang="ts">
import { computed, ref } from "vue";
import AnimStepper from "./AnimStepper.vue";

const step = ref(0);

interface HopLog {
  hop: number;
  ip: string;
  name: string;
  rtt: string;
  status: string;
}

const NODES = [
  { id: "PC", label: "PC Kau", ip: "192.168.1.10", x: 56 },
  { id: "R1", label: "R1 (Gateway)", ip: "192.168.1.1", x: 178 },
  { id: "R2", label: "R2 (ISP)", ip: "100.64.1.1", x: 300 },
  { id: "R3", label: "R3 (Core)", ip: "203.0.113.9", x: 422 },
  { id: "R4", label: "R4 (Edge)", ip: "198.51.100.4", x: 544 },
  { id: "DST", label: "1.1.1.1", ip: "1.1.1.1", x: 650 },
];

const STEPS: { ttl: number; reachesIdx: number; logs: HopLog[]; caption: string }[] = [
  {
    ttl: 1,
    reachesIdx: 1,
    logs: [{ hop: 1, ip: "192.168.1.1", name: "R1 (Gateway)", rtt: "1 ms", status: "ICMP Time Exceeded" }],
    caption: "Probe 1 (TTL=1): Sampai di R1, TTL ditolak 1 → jadi 0! R1 gugurkan paket dan balas ICMP Type 11 'Time Exceeded'. Kini tracert tahu Hop 1 ialah 192.168.1.1.",
  },
  {
    ttl: 2,
    reachesIdx: 2,
    logs: [
      { hop: 1, ip: "192.168.1.1", name: "R1 (Gateway)", rtt: "1 ms", status: "Time Exceeded" },
      { hop: 2, ip: "100.64.1.1", name: "R2 (ISP)", rtt: "5 ms", status: "ICMP Time Exceeded" },
    ],
    caption: "Probe 2 (TTL=2): R1 tolak 1 (TTL=1) dan teruskan. Sampai di R2, TTL jadi 0 → R2 balas ICMP 'Time Exceeded' (Hop 2: 100.64.1.1).",
  },
  {
    ttl: 3,
    reachesIdx: 3,
    logs: [
      { hop: 1, ip: "192.168.1.1", name: "R1 (Gateway)", rtt: "1 ms", status: "Time Exceeded" },
      { hop: 2, ip: "100.64.1.1", name: "R2 (ISP)", rtt: "5 ms", status: "Time Exceeded" },
      { hop: 3, ip: "203.0.113.9", name: "R3 (Core)", rtt: "12 ms", status: "ICMP Time Exceeded" },
    ],
    caption: "Probe 3 (TTL=3): Melepasi R1 & R2, tamat hayat di R3 (TTL=0) → R3 balas ICMP 'Time Exceeded' (Hop 3: 203.0.113.9).",
  },
  {
    ttl: 4,
    reachesIdx: 4,
    logs: [
      { hop: 1, ip: "192.168.1.1", name: "R1 (Gateway)", rtt: "1 ms", status: "Time Exceeded" },
      { hop: 2, ip: "100.64.1.1", name: "R2 (ISP)", rtt: "5 ms", status: "Time Exceeded" },
      { hop: 3, ip: "203.0.113.9", name: "R3 (Core)", rtt: "12 ms", status: "Time Exceeded" },
      { hop: 4, ip: "198.51.100.4", name: "R4 (Edge)", rtt: "18 ms", status: "ICMP Time Exceeded" },
    ],
    caption: "Probe 4 (TTL=4): Tamat di R4 → R4 balas ICMP 'Time Exceeded' (Hop 4: 198.51.100.4).",
  },
  {
    ttl: 5,
    reachesIdx: 5,
    logs: [
      { hop: 1, ip: "192.168.1.1", name: "R1 (Gateway)", rtt: "1 ms", status: "Time Exceeded" },
      { hop: 2, ip: "100.64.1.1", name: "R2 (ISP)", rtt: "5 ms", status: "Time Exceeded" },
      { hop: 3, ip: "203.0.113.9", name: "R3 (Core)", rtt: "12 ms", status: "Time Exceeded" },
      { hop: 4, ip: "198.51.100.4", name: "R4 (Edge)", rtt: "18 ms", status: "Time Exceeded" },
      { hop: 5, ip: "1.1.1.1", name: "Cloudflare DNS", rtt: "21 ms", status: "ICMP Echo Reply (Sampai!)" },
    ],
    caption: "Probe 5 (TTL=5): Berjaya sampai ke destinasi 1.1.1.1! Destinasi balas ICMP Echo Reply (Windows) atau Port Unreachable (Linux) — laluan lengkap 5 hop dipetakan.",
  },
];

const captions = STEPS.map((s) => s.caption);
const current = computed(() => STEPS[step.value] ?? STEPS[0]!);
</script>

<template>
  <AnimStepper v-model="step" :steps="captions">
    <template #default="{ reducedMotion }">
      <div class="space-y-3">
        <svg viewBox="0 0 700 130" class="h-auto w-full select-none" role="img" aria-label="Animasi Traceroute dan TTL Expiry melalui 4 Router">
          <!-- Links between nodes -->
          <g v-for="(n, idx) in NODES.slice(0, -1)" :key="`l-${n.id}`">
            <line
              :x1="n.x + 28"
              y1="56"
              :x2="NODES[idx + 1]!.x - 28"
              y2="56"
              :stroke="idx < current.reachesIdx ? (current.reachesIdx === 5 ? 'var(--accent)' : 'var(--info)') : 'var(--line-strong)'"
              :stroke-width="idx < current.reachesIdx ? 3 : 1.5"
              :stroke-dasharray="idx < current.reachesIdx && !reducedMotion ? '6 4' : undefined"
            />
          </g>

          <!-- Nodes -->
          <g v-for="(n, idx) in NODES" :key="n.id">
            <circle
              :cx="n.x"
              cy="56"
              r="24"
              :fill="
                idx === current.reachesIdx
                  ? idx === 5
                    ? 'var(--accent-soft)'
                    : 'var(--signal-soft)'
                  : idx < current.reachesIdx
                    ? 'var(--info-soft)'
                    : 'var(--surface-2)'
              "
              :stroke="
                idx === current.reachesIdx
                  ? idx === 5
                    ? 'var(--accent)'
                    : 'var(--signal)'
                  : idx < current.reachesIdx
                    ? 'var(--info)'
                    : 'var(--line-strong)'
              "
              :stroke-width="idx <= current.reachesIdx ? 2 : 1"
            />
            <text :x="n.x" y="60" text-anchor="middle" fill="var(--fg)" font-size="11" font-weight="700">{{ n.id }}</text>
            <text :x="n.x" y="96" text-anchor="middle" fill="var(--muted)" font-size="9" font-family="monospace">{{ n.ip }}</text>
            <!-- Remaining TTL badge above visited nodes -->
            <text
              v-if="idx > 0 && idx <= current.reachesIdx"
              :x="n.x"
              y="22"
              text-anchor="middle"
              :fill="idx === current.reachesIdx && idx < 5 ? 'var(--signal)' : 'var(--accent)'"
              font-size="9.5"
              font-weight="700"
              font-family="monospace"
            >
              {{ idx === 5 ? "REPLY!" : `TTL=${Math.max(0, current.ttl - idx)}` }}
            </text>
          </g>
        </svg>

        <!-- Simulated tracert terminal output -->
        <div class="rounded-lg border border-line bg-sunken/80 p-3 font-mono text-xs space-y-1">
          <div class="text-muted">C:\&gt; tracert -d 1.1.1.1 <span class="text-accent">(Probe TTL={{ current.ttl }})</span></div>
          <div
            v-for="row in current.logs"
            :key="row.hop"
            class="flex flex-wrap items-center gap-x-3 gap-y-0.5"
            :class="row.hop === current.reachesIdx ? 'font-bold text-fg' : 'text-muted'"
          >
            <span class="w-5 text-right text-faint">{{ row.hop }}</span>
            <span class="w-12 text-accent">{{ row.rtt }}</span>
            <span class="w-28">{{ row.ip }}</span>
            <span class="text-[11px]" :class="row.hop === 5 ? 'text-accent' : 'text-signal'">{{ row.status }}</span>
          </div>
        </div>
      </div>
    </template>
  </AnimStepper>
</template>
