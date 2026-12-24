<script setup lang="ts">
import { computed, ref } from "vue";
import { subnetInfo, toBinaryOctets } from "@agent-office/shared";

const props = withDefaults(
  defineProps<{
    initialIp?: string;
    initialPrefix?: number;
  }>(),
  {
    initialIp: "192.168.1.130",
    initialPrefix: 26,
  },
);

const ipInput = ref(props.initialIp);
const prefix = ref(props.initialPrefix);

const parsed = computed(() => {
  try {
    const info = subnetInfo(ipInput.value, prefix.value);
    const maskOctets = toBinaryOctets(info.mask);
    return { ok: true as const, info, maskOctets };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Alamat IPv4 tidak sah" };
  }
});

const presets = [
  { label: "192.168.1.130/26", ip: "192.168.1.130", prefix: 26 },
  { label: "10.0.15.42/20", ip: "10.0.15.42", prefix: 20 },
  { label: "172.16.5.4/24", ip: "172.16.5.4", prefix: 24 },
  { label: "203.0.113.5/30", ip: "203.0.113.5", prefix: 30 },
];
</script>

<template>
  <div class="space-y-4 rounded-xl border border-line bg-surface-2/50 p-3.5 sm:p-4">
    <!-- Controls: IP input + Prefix slider -->
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label class="block min-w-0">
        <span class="label">Alamat IPv4</span>
        <input
          v-model="ipInput"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="192.168.1.130"
          class="input min-h-10 font-mono text-sm"
        />
      </label>

      <label class="block min-w-0">
        <span class="label flex items-center justify-between">
          <span>Prefix CIDR</span>
          <span class="font-mono text-sm font-bold text-accent">/{{ prefix }}</span>
        </span>
        <input
          v-model.number="prefix"
          type="range"
          min="0"
          max="32"
          class="mt-2 h-2 w-full cursor-pointer accent-accent"
          aria-label="Prefix CIDR"
        />
        <div class="mt-1 flex justify-between font-mono text-[10px] text-faint">
          <span>/0</span>
          <span>/8</span>
          <span>/16</span>
          <span>/24</span>
          <span>/32</span>
        </div>
      </label>
    </div>

    <!-- Quick presets -->
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="p in presets"
        :key="p.label"
        type="button"
        class="chip min-h-9 cursor-pointer font-mono text-[11px] hover:border-accent/50 hover:text-fg"
        @click="ipInput = p.ip; prefix = p.prefix"
      >
        {{ p.label }}
      </button>
    </div>

    <p v-if="!parsed.ok" class="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
      {{ parsed.error }}
    </p>

    <template v-else>
      <!-- 32-bit Visualiser: Network bits (accent) vs Host bits (info) -->
      <div class="rounded-xl border border-line bg-surface p-3 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-semibold text-fg">32 Bit IPv4 ({{ prefix }} bit network · {{ 32 - prefix }} bit host)</span>
          <div class="flex items-center gap-3 text-[11px]">
            <span class="inline-flex items-center gap-1.5 text-accent font-medium">
              <span class="size-2.5 rounded-xs bg-accent" /> Network
            </span>
            <span class="inline-flex items-center gap-1.5 text-info font-medium">
              <span class="size-2.5 rounded-xs bg-info" /> Host
            </span>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div
            v-for="(oct, oIdx) in parsed.info.binaryOctets"
            :key="oIdx"
            class="rounded-lg border border-line bg-surface-2/60 p-2 text-center"
          >
            <div class="mb-1 flex justify-between font-mono text-[10px] text-faint">
              <span>Oktet {{ oIdx + 1 }}</span>
              <span class="font-semibold text-fg">{{ parsed.info.ip.split('.')[oIdx] }}</span>
            </div>
            <div class="grid grid-cols-8 gap-0.5 font-mono text-[11px] font-bold">
              <span
                v-for="(bit, bIdx) in oct.split('')"
                :key="bIdx"
                class="flex h-6 items-center justify-center rounded-xs"
                :class="
                  oIdx * 8 + bIdx < prefix
                    ? 'bg-accent-soft text-accent'
                    : 'bg-info-soft text-info'
                "
              >
                {{ bit }}
              </span>
            </div>
            <div class="mt-1.5 font-mono text-[10px] text-muted">
              Mask: {{ parsed.maskOctets[oIdx] }}
            </div>
          </div>
        </div>
      </div>

      <!-- Computed fields grid -->
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Network Address</div>
          <div class="mt-0.5 font-mono text-sm font-bold text-accent break-all">{{ parsed.info.network }}/{{ parsed.info.prefix }}</div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Broadcast Address</div>
          <div
            class="mt-0.5 font-mono font-bold break-all"
            :class="parsed.info.prefix >= 31 ? 'text-xs text-muted' : 'text-sm text-signal'"
          >
            {{
              parsed.info.prefix === 31
                ? "Tiada (point-to-point, RFC 3021)"
                : parsed.info.prefix === 32
                  ? "Tiada (host tunggal /32)"
                  : parsed.info.broadcast
            }}
          </div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Host Pertama – Akhir</div>
          <div class="mt-0.5 font-mono text-xs font-semibold text-fg break-all">
            {{ parsed.info.firstHost }} – {{ parsed.info.lastHost }}
          </div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Usable Hosts</div>
          <div class="mt-0.5 font-mono text-sm font-bold text-info">{{ parsed.info.usableHosts.toLocaleString() }}</div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Subnet Mask</div>
          <div class="mt-0.5 font-mono text-xs font-semibold text-fg break-all">{{ parsed.info.mask }}</div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Wildcard Mask</div>
          <div class="mt-0.5 font-mono text-xs font-semibold text-fg break-all">{{ parsed.info.wildcard }}</div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Kelas (sejarah)</div>
          <div class="mt-0.5 font-mono text-sm font-semibold text-fg">Class {{ parsed.info.ipClass }}</div>
        </div>
        <div class="rounded-xl border border-line bg-surface p-3">
          <div class="text-[11px] text-muted">Jenis IP</div>
          <div class="mt-0.5 font-mono text-sm font-semibold" :class="parsed.info.isPrivate ? 'text-accent' : 'text-info'">
            {{ parsed.info.isPrivate ? "Private (RFC 1918)" : "Public / Khas" }}
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
