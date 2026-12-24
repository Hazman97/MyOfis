<script setup lang="ts">
import { computed, ref } from "vue";
import AnimStepper from "./AnimStepper.vue";

const step = ref(0);

const LAYERS = [
  { num: 7, name: "L7 Application", pdu: "Data", proto: "HTTP / HTTPS", short: "DATA" },
  { num: 6, name: "L6 Presentation", pdu: "Data", proto: "TLS / UTF-8", short: "DATA" },
  { num: 5, name: "L5 Session", pdu: "Data", proto: "Session ID", short: "DATA" },
  { num: 4, name: "L4 Transport", pdu: "Segment", proto: "TCP", short: "TCP" },
  { num: 3, name: "L3 Network", pdu: "Packet", proto: "IPv4", short: "IP" },
  { num: 2, name: "L2 Data Link", pdu: "Frame", proto: "Ethernet", short: "ETH" },
  { num: 1, name: "L1 Physical", pdu: "Bits", proto: "1000BASE-T", short: "BITS" },
] as const;

interface StepDef {
  side: "sender" | "wire" | "receiver";
  activeLayer: number; // 7..1
  pdu: string;
  proto: string;
  headers: ("ETH" | "IP" | "TCP" | "DATA" | "FCS" | "BITS")[];
  caption: string;
}

const STEP_DEFS: StepDef[] = [
  {
    side: "sender",
    activeLayer: 7,
    pdu: "Data",
    proto: "HTTP (L7–L5)",
    headers: ["DATA"],
    caption: "Pengirim (L7 Application · PDU: Data · HTTP): Pelayar membina permintaan HTTP (GET /index.html). L6 (TLS) dan L5 (Session) menyediakan format serta sesi.",
  },
  {
    side: "sender",
    activeLayer: 4,
    pdu: "Segment",
    proto: "TCP",
    headers: ["TCP", "DATA"],
    caption: "Pengirim (L4 Transport · PDU: Segment · TCP): Header TCP ditambah (port sumber & destinasi, sequence number) → data kini menjadi Segment.",
  },
  {
    side: "sender",
    activeLayer: 3,
    pdu: "Packet",
    proto: "IPv4",
    headers: ["IP", "TCP", "DATA"],
    caption: "Pengirim (L3 Network · PDU: Packet · IPv4): Header IP ditambah (IP sumber & destinasi, TTL) → Segment dibungkus menjadi Packet.",
  },
  {
    side: "sender",
    activeLayer: 2,
    pdu: "Frame",
    proto: "Ethernet",
    headers: ["ETH", "IP", "TCP", "DATA", "FCS"],
    caption: "Pengirim (L2 Data Link · PDU: Frame · Ethernet): Header Ethernet (MAC sumber & destinasi) dan trailer FCS (semakan ralat) ditambah → menjadi Frame.",
  },
  {
    side: "wire",
    activeLayer: 1,
    pdu: "Bits",
    proto: "1000BASE-T (Ethernet PHY)",
    headers: ["BITS"],
    caption: "Kabel / Media (L1 Physical · PDU: Bits · 1000BASE-T): Frame ditukar kepada isyarat elektrik/cahaya (10110010…) dan merentasi kabel ke penerima.",
  },
  {
    side: "receiver",
    activeLayer: 2,
    pdu: "Frame",
    proto: "Ethernet",
    headers: ["ETH", "IP", "TCP", "DATA", "FCS"],
    caption: "Penerima (L2 Data Link · De-encapsulation · Ethernet): Kad rangkaian semak MAC destinasi & FCS. Sah → header Ethernet & FCS ditanggalkan.",
  },
  {
    side: "receiver",
    activeLayer: 3,
    pdu: "Packet",
    proto: "IPv4",
    headers: ["IP", "TCP", "DATA"],
    caption: "Penerima (L3 Network · De-encapsulation · IPv4): OS semak alamat IP destinasi. Padan → header IP ditanggalkan dan dihantar ke L4.",
  },
  {
    side: "receiver",
    activeLayer: 4,
    pdu: "Segment",
    proto: "TCP",
    headers: ["TCP", "DATA"],
    caption: "Penerima (L4 Transport · De-encapsulation · TCP): TCP susun semula segment mengikut sequence number dan serah ke port aplikasi destinasi.",
  },
  {
    side: "receiver",
    activeLayer: 7,
    pdu: "Data",
    proto: "HTTP (L7)",
    headers: ["DATA"],
    caption: "Penerima (L7 Application · PDU: Data · HTTP): Pelayan web menerima data HTTP asal yang bersih dan memproses permintaan!",
  },
];

const captions = STEP_DEFS.map((s) => s.caption);
const current = computed(() => STEP_DEFS[step.value] ?? STEP_DEFS[0]!);

function headerFill(h: string): string {
  if (h === "ETH" || h === "FCS") return "var(--signal)";
  if (h === "IP") return "var(--info)";
  if (h === "TCP") return "var(--review)";
  if (h === "BITS") return "var(--muted)";
  return "var(--accent)";
}
</script>

<template>
  <AnimStepper v-model="step" :steps="captions">
    <template #default="{ reducedMotion }">
      <svg
        viewBox="0 0 680 320"
        class="h-auto w-full select-none"
        role="img"
        aria-label="Animasi Encapsulation dan De-encapsulation OSI 7 Layer"
      >
        <!-- Column titles -->
        <text x="110" y="22" text-anchor="middle" fill="var(--fg)" font-size="13" font-weight="700">Pengirim (Encapsulation ↓)</text>
        <text x="570" y="22" text-anchor="middle" fill="var(--fg)" font-size="13" font-weight="700">Penerima (De-encapsulation ↑)</text>

        <!-- Sender Stack (Left) -->
        <g v-for="(layer, idx) in LAYERS" :key="`s-${layer.num}`">
          <rect
            x="24"
            :y="34 + idx * 34"
            width="172"
            height="28"
            rx="6"
            :fill="current.side === 'sender' && current.activeLayer === layer.num ? 'var(--accent-soft)' : 'var(--surface-2)'"
            :stroke="current.side === 'sender' && current.activeLayer === layer.num ? 'var(--accent)' : 'var(--line-strong)'"
            :stroke-width="current.side === 'sender' && current.activeLayer === layer.num ? 2 : 1"
          />
          <text
            x="36"
            :y="52 + idx * 34"
            :fill="current.side === 'sender' && current.activeLayer === layer.num ? 'var(--accent)' : 'var(--fg)'"
            font-size="11"
            font-weight="600"
          >
            {{ layer.name }}
          </text>
          <text
            x="186"
            :y="52 + idx * 34"
            text-anchor="end"
            fill="var(--muted)"
            font-size="10"
            font-family="monospace"
          >
            {{ layer.pdu }}
          </text>
        </g>

        <!-- Receiver Stack (Right) -->
        <g v-for="(layer, idx) in LAYERS" :key="`r-${layer.num}`">
          <rect
            x="484"
            :y="34 + idx * 34"
            width="172"
            height="28"
            rx="6"
            :fill="current.side === 'receiver' && current.activeLayer === layer.num ? 'var(--info-soft)' : 'var(--surface-2)'"
            :stroke="current.side === 'receiver' && current.activeLayer === layer.num ? 'var(--info)' : 'var(--line-strong)'"
            :stroke-width="current.side === 'receiver' && current.activeLayer === layer.num ? 2 : 1"
          />
          <text
            x="496"
            :y="52 + idx * 34"
            :fill="current.side === 'receiver' && current.activeLayer === layer.num ? 'var(--info)' : 'var(--fg)'"
            font-size="11"
            font-weight="600"
          >
            {{ layer.name }}
          </text>
          <text
            x="646"
            :y="52 + idx * 34"
            text-anchor="end"
            fill="var(--muted)"
            font-size="10"
            font-family="monospace"
          >
            {{ layer.pdu }}
          </text>
        </g>

        <!-- Physical Wire at bottom -->
        <line
          x1="196"
          y1="252"
          x2="484"
          y2="252"
          :stroke="current.side === 'wire' ? 'var(--accent)' : 'var(--line-strong)'"
          :stroke-width="current.side === 'wire' ? 4 : 2"
          :stroke-dasharray="current.side === 'wire' && !reducedMotion ? '8 5' : undefined"
        />
        <text x="340" y="274" text-anchor="middle" fill="var(--muted)" font-size="11" font-family="monospace">
          {{ current.side === "wire" ? "10110010 01101101 11001010 →" : "Media Fizikal (Kabel UTP / Fiber / Wi-Fi)" }}
        </text>

        <!-- Center PDU inspection card -->
        <rect x="216" y="64" width="248" height="148" rx="12" fill="var(--surface-2)" stroke="var(--line-strong)" stroke-width="1" />
        <text x="340" y="88" text-anchor="middle" fill="var(--muted)" font-size="10" font-weight="600">
          PDU SEMASA · {{ current.proto.toUpperCase() }}
        </text>
        <text x="340" y="108" text-anchor="middle" fill="var(--fg)" font-size="15" font-weight="700">
          {{ current.pdu }}
        </text>

        <!-- Dynamic header blocks -->
        <g v-if="current.headers[0] === 'BITS'">
          <rect x="234" y="128" width="212" height="38" rx="8" fill="var(--sunken)" stroke="var(--accent)" stroke-width="1.5" />
          <text x="340" y="152" text-anchor="middle" fill="var(--accent)" font-size="13" font-weight="700" font-family="monospace">
            01011001 11001010 00110101
          </text>
        </g>
        <g v-else>
          <g
            v-for="(h, hIdx) in current.headers"
            :key="`${h}-${hIdx}`"
            :transform="`translate(${340 - (current.headers.length * 42) / 2 + hIdx * 42}, 128)`"
          >
            <rect
              x="2"
              y="0"
              width="38"
              height="38"
              rx="6"
              :fill="headerFill(h)"
              fill-opacity="0.18"
              :stroke="headerFill(h)"
              stroke-width="1.5"
            />
            <text x="21" y="23" text-anchor="middle" :fill="headerFill(h)" font-size="10" font-weight="700" font-family="monospace">
              {{ h }}
            </text>
          </g>
        </g>

        <!-- Legend pills inside center box -->
        <text x="340" y="196" text-anchor="middle" fill="var(--faint)" font-size="10">
          {{ current.side === "sender" ? "Header ditambah setiap turun lapisan" : current.side === "wire" ? "Dihantar sebagai bit di kabel" : "Header ditanggalkan setiap naik lapisan" }}
        </text>
      </svg>
    </template>
  </AnimStepper>
</template>
