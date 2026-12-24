<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";
import { ArrowLeft, Binary, Calculator, Flame, Network, Plus, Trash2, TriangleAlert, Wrench } from "lucide-vue-next";
import { allocateVlsm } from "@agent-office/shared";
import BinaryConverter from "../../components/learn/BinaryConverter.vue";
import SubnetDrill from "../../components/learn/SubnetDrill.vue";
import SubnetVisualiser from "../../components/learn/SubnetVisualiser.vue";

// VLSM helper state
const vlsmBase = ref("192.168.10.0/24");
const vlsmRows = ref<{ id: number; name: string; hosts: number }[]>([
  { id: 1, name: "Sales", hosts: 100 },
  { id: 2, name: "HR", hosts: 50 },
  { id: 3, name: "IT", hosts: 25 },
  { id: 4, name: "WAN Link", hosts: 2 },
]);
let nextRowId = 5;

function addVlsmRow() {
  vlsmRows.value.push({ id: nextRowId++, name: `Subnet ${vlsmRows.value.length + 1}`, hosts: 10 });
}

function removeVlsmRow(id: number) {
  if (vlsmRows.value.length <= 1) return;
  vlsmRows.value = vlsmRows.value.filter((r) => r.id !== id);
}

const vlsmResult = computed(() => allocateVlsm(vlsmBase.value, vlsmRows.value));
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 pb-12">
    <!-- Header -->
    <header class="card p-5 sm:p-6 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="space-y-1">
          <div class="flex items-center gap-2 text-accent">
            <Wrench :size="18" class="shrink-0" />
            <span class="sign text-xs">BELAJAR · LAB TOOLS</span>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Alat Latihan Network</h1>
          <p class="text-sm text-muted">
            Kalkulator subnet 32-bit, latihan subnetting pantas, perancang VLSM dan penukar binary/hex — alat yang sama digunakan dalam pelajaran.
          </p>
        </div>
        <RouterLink to="/learn" class="btn min-h-10 shrink-0">
          <ArrowLeft :size="15" class="shrink-0" />
          <span>Kembali ke Laluan</span>
        </RouterLink>
      </div>
    </header>

    <!-- 1. Subnet Visualiser -->
    <section class="card p-4 sm:p-5 space-y-3" aria-labelledby="tool-vis">
      <div class="flex items-center gap-2">
        <Calculator :size="18" class="shrink-0 text-accent" />
        <h2 id="tool-vis" class="text-base font-bold text-fg">Subnet Visualiser (32-Bit &amp; CIDR)</h2>
      </div>
      <SubnetVisualiser />
    </section>

    <!-- 2. Subnet Drill -->
    <section class="card p-4 sm:p-5 space-y-3" aria-labelledby="tool-drill">
      <div class="flex items-center gap-2">
        <Flame :size="18" class="shrink-0 text-signal" />
        <h2 id="tool-drill" class="text-base font-bold text-fg">Latihan Subnetting Pantas (Drill)</h2>
      </div>
      <SubnetDrill />
    </section>

    <!-- 3. VLSM Helper -->
    <section class="card p-4 sm:p-5 space-y-4" aria-labelledby="tool-vlsm">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Network :size="18" class="shrink-0 text-info" />
          <h2 id="tool-vlsm" class="text-base font-bold text-fg">Perancang VLSM (Susun Terbesar Dahulu)</h2>
        </div>
        <button type="button" class="btn btn-sm min-h-10" @click="addVlsmRow">
          <Plus :size="14" class="shrink-0" /> Tambah subnet
        </button>
      </div>

      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label class="block min-w-0">
          <span class="label">Rangkaian Induk (CIDR)</span>
          <input v-model="vlsmBase" type="text" spellcheck="false" class="input min-h-10 font-mono text-sm" placeholder="192.168.10.0/24" />
        </label>
        <div class="flex items-end text-xs text-muted">
          VLSM menyusun keperluan host paling besar dahulu supaya sempadan blok kekal sejajar tanpa ruang terbazir.
        </div>
      </div>

      <!-- Editable host-count rows -->
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div v-for="row in vlsmRows" :key="row.id" class="flex items-center gap-2 rounded-lg border border-line bg-surface-2/50 p-2">
          <input v-model="row.name" type="text" class="input min-h-10 min-w-0 flex-1 text-sm" placeholder="Nama jabatan" aria-label="Nama subnet" />
          <input
            v-model.number="row.hosts"
            type="number"
            min="1"
            max="16000000"
            class="input min-h-10 w-24 shrink-0 font-mono text-sm"
            aria-label="Bilangan host"
          />
          <span class="shrink-0 text-xs text-muted">host</span>
          <button
            type="button"
            class="btn btn-ghost btn-sm min-h-10 min-w-10 shrink-0 text-muted hover:text-danger"
            :disabled="vlsmRows.length <= 1"
            aria-label="Buang subnet"
            @click="removeVlsmRow(row.id)"
          >
            <Trash2 :size="14" class="shrink-0" />
          </button>
        </div>
      </div>

      <!-- Error / Overflow banner -->
      <p v-if="vlsmResult.error" class="flex items-start gap-2 rounded-xl border border-danger/35 bg-danger-soft/50 p-3 text-xs text-danger" role="alert">
        <TriangleAlert :size="15" class="mt-0.5 shrink-0" />
        <span>{{ vlsmResult.error }}</span>
      </p>

      <!-- VLSM Result table -->
      <div v-if="vlsmResult.allocations.length" class="overflow-x-auto rounded-xl border border-line">
        <table class="w-full border-collapse text-left text-xs sm:text-sm">
          <thead>
            <tr class="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wider text-muted">
              <th class="px-3 py-2.5 font-semibold">Subnet</th>
              <th class="px-3 py-2.5 font-semibold">Diminta</th>
              <th class="px-3 py-2.5 font-semibold">Rangkaian / Prefix</th>
              <th class="px-3 py-2.5 font-semibold">Julat Host</th>
              <th class="px-3 py-2.5 font-semibold">Broadcast</th>
              <th class="px-3 py-2.5 font-semibold">Usable</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line font-mono">
            <tr
              v-for="(a, idx) in vlsmResult.allocations"
              :key="idx"
              :class="a.fits ? '' : 'bg-danger-soft/30 text-danger'"
            >
              <td class="px-3 py-2.5 font-sans font-semibold text-fg">{{ a.name }}</td>
              <td class="px-3 py-2.5">{{ a.requestedHosts }}</td>
              <td class="px-3 py-2.5 font-semibold" :class="a.fits ? 'text-accent' : 'text-danger'">
                {{ a.fits ? `${a.network}/${a.prefix}` : `Tidak muat (/${a.prefix})` }}
              </td>
              <td class="px-3 py-2.5 text-xs text-muted">{{ a.fits ? `${a.firstHost} – ${a.lastHost}` : "—" }}</td>
              <td class="px-3 py-2.5 text-xs text-muted">{{ a.broadcast }}</td>
              <td class="px-3 py-2.5">{{ a.usableHosts }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="vlsmResult.baseTotal > 0" class="flex flex-wrap gap-3 text-xs text-muted font-mono">
        <span>Induk: <b class="text-fg">{{ vlsmResult.baseNetwork }}/{{ vlsmResult.basePrefix }}</b> ({{ vlsmResult.baseTotal }} alamat)</span>
        <span>·</span>
        <span>Digunakan: <b class="text-accent">{{ vlsmResult.allocatedTotal }}</b></span>
        <span>·</span>
        <span>Baki: <b class="text-info">{{ vlsmResult.remainingAddresses }}</b></span>
      </div>
    </section>

    <!-- 4. Binary / Hex Converter -->
    <section class="card p-4 sm:p-5 space-y-3" aria-labelledby="tool-bin">
      <div class="flex items-center gap-2">
        <Binary :size="18" class="shrink-0 text-accent" />
        <h2 id="tool-bin" class="text-base font-bold text-fg">Penukar Binary ↔ Decimal ↔ Hex (8-Bit)</h2>
      </div>
      <BinaryConverter />
    </section>
  </div>
</template>
