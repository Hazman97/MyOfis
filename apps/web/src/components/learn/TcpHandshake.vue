<script setup lang="ts">
import { computed, ref } from "vue";
import AnimStepper from "./AnimStepper.vue";

const step = ref(0);
const showUdp = ref(false);

interface TcpStep {
  arrows: { from: "client" | "server"; y: number; label: string; color: string; lost?: boolean }[];
  udpArrows: { from: "client" | "server"; y: number; label: string; color: string; lost?: boolean }[];
  caption: string;
}

const STEPS: TcpStep[] = [
  {
    arrows: [{ from: "client", y: 66, label: "1. SYN (Seq=100)", color: "var(--info)" }],
    udpArrows: [{ from: "client", y: 66, label: "Datagram #1 (terus hantar, tiada SYN)", color: "var(--signal)" }],
    caption: "TCP 3-Way Handshake (1/3): Client hantar SYN dengan Sequence Number = 100 untuk memulakan sambungan. (UDP terus hantar data tanpa salam perkenalan.)",
  },
  {
    arrows: [
      { from: "client", y: 62, label: "1. SYN (Seq=100)", color: "var(--muted)" },
      { from: "server", y: 98, label: "2. SYN-ACK (Seq=300, Ack=101)", color: "var(--accent)" },
    ],
    udpArrows: [
      { from: "client", y: 62, label: "Datagram #1", color: "var(--muted)" },
      { from: "client", y: 98, label: "Datagram #2 (hilang — tiada ACK!)", color: "var(--danger)", lost: true },
    ],
    caption: "TCP 3-Way Handshake (2/3): Server sahkan penerimaan (Ack=101) dan beri Seq=300 sendiri. (Di UDP, jika datagram #2 hilang, pengirim tidak tahu dan tidak hantar semula.)",
  },
  {
    arrows: [
      { from: "client", y: 58, label: "1. SYN (Seq=100)", color: "var(--muted)" },
      { from: "server", y: 92, label: "2. SYN-ACK (Seq=300, Ack=101)", color: "var(--muted)" },
      { from: "client", y: 126, label: "3. ACK (Seq=101, Ack=301) · ESTABLISHED", color: "var(--accent)" },
    ],
    udpArrows: [
      { from: "client", y: 58, label: "Datagram #1", color: "var(--muted)" },
      { from: "client", y: 92, label: "Datagram #2 (hilang)", color: "var(--danger)", lost: true },
      { from: "client", y: 126, label: "Datagram #3 (terus jalan)", color: "var(--signal)" },
    ],
    caption: "TCP 3-Way Handshake (3/3): Client hantar ACK (Ack=301). Sambungan kini ESTABLISHED dan sedia menghantar data dengan kawalan tetingkap (sliding window).",
  },
  {
    arrows: [
      { from: "client", y: 66, label: "DATA Seg 1 (Seq=101, 100 B) [Win=3]", color: "var(--info)" },
      { from: "client", y: 102, label: "DATA Seg 2 (Seq=201, 100 B) — HILANG!", color: "var(--danger)", lost: true },
      { from: "client", y: 138, label: "DATA Seg 3 (Seq=301, 100 B)", color: "var(--info)" },
      { from: "server", y: 178, label: "ACK=201 (minta semula byte 201 / Seg 2)", color: "var(--signal)" },
    ],
    udpArrows: [
      { from: "client", y: 66, label: "Datagram #4", color: "var(--signal)" },
      { from: "client", y: 102, label: "Datagram #5 (hilang — diabaikan)", color: "var(--danger)", lost: true },
      { from: "client", y: 138, label: "Datagram #6 (laju, latensi rendah)", color: "var(--signal)" },
    ],
    caption: "Sliding Window (3 segment × 100 byte): Nombor Sequence TCP mengira BYTE (Seq=101, 201, 301). Seg 2 tercicir di jalan! Server balas ACK=201 supaya Client tahu byte bermula 201 belum sampai.",
  },
  {
    arrows: [
      { from: "client", y: 74, label: "RETRANSMIT Seg 2 (Seq=201, 100 B)", color: "var(--accent)" },
      { from: "server", y: 118, label: "ACK=401 (300 byte lengkap & tersusun)", color: "var(--accent)" },
    ],
    udpArrows: [
      { from: "client", y: 74, label: "UDP tiada retransmit (sesuai VoIP/gaming)", color: "var(--muted)" },
    ],
    caption: "Penghantaran semula (Retransmission): Client hantar semula Seg 2 (100 byte, Seq=201) sahaja. Server susun kesemua 300 byte (101–400) dan balas ACK=401 (sedia terima byte ke-401).",
  },
  {
    arrows: [
      { from: "client", y: 66, label: "FIN (tamat hantar)", color: "var(--review)" },
      { from: "server", y: 104, label: "ACK", color: "var(--muted)" },
      { from: "server", y: 142, label: "FIN (server pun tamat)", color: "var(--review)" },
      { from: "client", y: 180, label: "ACK · CLOSED", color: "var(--accent)" },
    ],
    udpArrows: [
      { from: "client", y: 104, label: "UDP tiada FIN — berhenti begitu sahaja", color: "var(--muted)" },
    ],
    caption: "Penutupan sambungan (4-Way Teardown): Kedua-dua pihak bertukar FIN dan ACK supaya sambungan ditutup dengan bersih tanpa data tercicir.",
  },
];

const captions = STEPS.map((s) => s.caption);
const current = computed(() => STEPS[step.value] ?? STEPS[0]!);
</script>

<template>
  <AnimStepper v-model="step" :steps="captions">
    <template #controls>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-medium text-muted">Bandingkan dengan UDP (tanpa handshake &amp; retransmit):</span>
        <button
          type="button"
          class="btn btn-sm min-h-10"
          :class="showUdp ? 'btn-primary' : ''"
          @click="showUdp = !showUdp"
        >
          {{ showUdp ? "Sembunyi UDP" : "Tunjuk UDP sebelah-menyebelah" }}
        </button>
      </div>
    </template>

    <template #default>
      <div class="grid grid-cols-1 gap-3" :class="showUdp ? 'md:grid-cols-2' : ''">
        <!-- TCP Diagram -->
        <svg viewBox="0 0 420 220" class="h-auto w-full select-none" role="img" aria-label="Animasi TCP 3-Way Handshake, Window dan FIN">
          <text x="210" y="16" text-anchor="middle" fill="var(--accent)" font-size="11" font-weight="700">TCP (Boleh dipercayai · Berorientasikan sambungan)</text>
          <rect x="20" y="26" width="84" height="24" rx="6" fill="var(--surface-2)" stroke="var(--line-strong)" />
          <text x="62" y="42" text-anchor="middle" fill="var(--fg)" font-size="11" font-weight="700">Client</text>
          <rect x="316" y="26" width="84" height="24" rx="6" fill="var(--surface-2)" stroke="var(--line-strong)" />
          <text x="358" y="42" text-anchor="middle" fill="var(--fg)" font-size="11" font-weight="700">Server</text>

          <line x1="62" y1="50" x2="62" y2="210" stroke="var(--line-strong)" stroke-width="2" />
          <line x1="358" y1="50" x2="358" y2="210" stroke="var(--line-strong)" stroke-width="2" />

          <g v-for="(a, idx) in current.arrows" :key="idx">
            <line
              :x1="a.from === 'client' ? 66 : 354"
              :y1="a.y"
              :x2="a.lost ? 230 : a.from === 'client' ? 350 : 70"
              :y2="a.y + 10"
              :stroke="a.color"
              stroke-width="2.5"
              :stroke-dasharray="a.lost ? '5 4' : undefined"
            />
            <text v-if="a.lost" x="242" :y="a.y + 14" fill="var(--danger)" font-size="13" font-weight="800">✕</text>
            <text x="210" :y="a.y - 3" text-anchor="middle" :fill="a.color" font-size="10" font-weight="700" font-family="monospace">
              {{ a.label }}
            </text>
          </g>
        </svg>

        <!-- Optional UDP Diagram alongside -->
        <svg v-if="showUdp" viewBox="0 0 420 220" class="h-auto w-full select-none border-t border-line pt-2 md:border-l md:border-t-0 md:pl-2 md:pt-0" role="img" aria-label="Perbandingan UDP tanpa handshake">
          <text x="210" y="16" text-anchor="middle" fill="var(--signal)" font-size="11" font-weight="700">UDP (Laju · Tanpa handshake / retransmit)</text>
          <rect x="20" y="26" width="84" height="24" rx="6" fill="var(--surface-2)" stroke="var(--line-strong)" />
          <text x="62" y="42" text-anchor="middle" fill="var(--fg)" font-size="11" font-weight="700">Client</text>
          <rect x="316" y="26" width="84" height="24" rx="6" fill="var(--surface-2)" stroke="var(--line-strong)" />
          <text x="358" y="42" text-anchor="middle" fill="var(--fg)" font-size="11" font-weight="700">Server</text>

          <line x1="62" y1="50" x2="62" y2="210" stroke="var(--line-strong)" stroke-width="2" />
          <line x1="358" y1="50" x2="358" y2="210" stroke="var(--line-strong)" stroke-width="2" />

          <g v-for="(a, idx) in current.udpArrows" :key="idx">
            <line
              x1="66"
              :y1="a.y"
              :x2="a.lost ? 230 : 350"
              :y2="a.y + 10"
              :stroke="a.color"
              stroke-width="2.5"
              :stroke-dasharray="a.lost ? '5 4' : undefined"
            />
            <text v-if="a.lost" x="242" :y="a.y + 14" fill="var(--danger)" font-size="13" font-weight="800">✕</text>
            <text x="210" :y="a.y - 3" text-anchor="middle" :fill="a.color" font-size="10" font-weight="700" font-family="monospace">
              {{ a.label }}
            </text>
          </g>
        </svg>
      </div>
    </template>
  </AnimStepper>
</template>
