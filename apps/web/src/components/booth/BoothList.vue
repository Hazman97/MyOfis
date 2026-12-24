<script setup lang="ts">
import { Aperture, BatteryCharging, BatteryLow, BatteryMedium, Bug, Camera } from "lucide-vue-next";
import { api, type BoothSummary } from "../../api/http.ts";

const props = defineProps<{
  booths: BoothSummary[];
  selectedId: string | null;
  loading: boolean;
  ago: (iso: string) => string;
}>();

const emit = defineEmits<{
  select: [id: string];
}>();

function dotClass(b: BoothSummary) {
  if (!b.online) return "bg-faint";
  if (b.status?.screen === "session") return "bg-info animate-pulse";
  return "bg-accent";
}

function paperInfo(b: BoothSummary) {
  const m = b.status?.media;
  if (!m || m.capacity <= 0 || m.remaining === null) return null;
  const pct = Math.max(0, Math.min(100, Math.round((m.remaining / m.capacity) * 100)));
  const barTone = m.remaining <= 10 ? "bg-danger" : m.remaining <= 20 ? "bg-signal" : "bg-accent";
  const textTone = m.remaining <= 10 ? "text-danger font-semibold" : m.remaining <= 20 ? "text-signal font-medium" : "text-muted";
  return { remaining: m.remaining, capacity: m.capacity, pct, barTone, textTone };
}

function batteryTone(b: BoothSummary) {
  const bat = b.status?.battery;
  if (!bat || bat.charging) return "text-muted";
  if (bat.level <= 20) return "text-danger font-semibold";
  if (bat.level <= 35) return "text-signal";
  return "text-muted";
}

function batteryIcon(b: BoothSummary) {
  const bat = b.status?.battery;
  if (bat?.charging) return BatteryCharging;
  if (bat && bat.level <= 20) return BatteryLow;
  return BatteryMedium;
}
</script>

<template>
  <!-- Loading skeletons -->
  <nav v-if="loading && !booths.length" class="flex gap-3 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible" aria-label="Memuatkan senarai booth">
    <div v-for="i in 2" :key="i" class="card min-w-64 shrink-0 animate-pulse p-3.5 lg:min-w-0">
      <div class="flex items-center gap-3">
        <div class="size-12 shrink-0 rounded-lg bg-surface-2" />
        <div class="min-w-0 flex-1 space-y-2">
          <div class="h-3.5 w-28 rounded bg-surface-2" />
          <div class="h-3 w-20 rounded bg-surface-2" />
        </div>
      </div>
      <div class="mt-3 flex gap-3">
        <div class="h-3 w-12 rounded bg-surface-2" />
        <div class="h-3 w-14 rounded bg-surface-2" />
      </div>
      <div class="mt-2.5 h-1.5 w-full rounded-full bg-surface-2" />
    </div>
  </nav>

  <!-- Booth cards -->
  <nav v-else class="flex snap-x gap-3 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible" aria-label="Senarai booth">
    <button
      v-for="b in booths"
      :key="b.id"
      class="card relative min-w-64 shrink-0 snap-start p-3.5 text-left transition-all lg:min-w-0"
      :class="
        b.id === selectedId
          ? 'border-accent bg-accent-soft/20 ring-1 ring-accent/40'
          : 'hover:border-line-strong hover:bg-surface-2/40'
      "
      :aria-current="b.id === selectedId ? 'true' : undefined"
      @click="emit('select', b.id)"
    >
      <div class="flex items-center gap-3">
        <img
          v-if="b.last_photo"
          :src="api.uploadUrl(b.last_photo.upload_id)"
          alt=""
          class="size-12 shrink-0 rounded-lg border border-line object-cover"
        />
        <span v-else class="flex size-12 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-faint">
          <Aperture :size="20" class="shrink-0" />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="size-2 shrink-0 rounded-full" :class="dotClass(b)" />
            <span class="truncate text-sm font-semibold text-fg">{{ b.name }}</span>
          </div>
          <p class="mt-0.5 truncate text-xs text-muted">{{ b.active_event?.name ?? "Belum sync" }}</p>
        </div>
      </div>

      <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        <span v-if="b.status?.battery" class="inline-flex items-center gap-1" :class="batteryTone(b)">
          <component :is="batteryIcon(b)" :size="13" class="shrink-0" />
          {{ b.status.battery.level }}%
        </span>
        <span v-if="b.status?.event" class="inline-flex items-center gap-1">
          <Camera :size="12" class="shrink-0 text-faint" />
          {{ b.status.event.sessionCount }} sesi
        </span>
        <span v-if="b.open_logs" class="inline-flex items-center gap-1 font-medium text-danger">
          <Bug :size="12" class="shrink-0" /> {{ b.open_logs }} ralat
        </span>
        <span v-if="!b.online && b.last_seen_at" class="ml-auto text-faint">{{ props.ago(b.last_seen_at) }}</span>
        <span v-else-if="b.status?.screen === 'session'" class="ml-auto font-medium text-info">Bergambar</span>
      </div>

      <!-- Thin paper-left bar -->
      <div v-if="paperInfo(b)" class="mt-2.5">
        <div class="mb-1 flex items-center justify-between text-[11px]">
          <span class="text-faint">Kertas</span>
          <span :class="paperInfo(b)!.textTone">{{ paperInfo(b)!.remaining }}/{{ paperInfo(b)!.capacity }}</span>
        </div>
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
          <div
            class="h-full rounded-full transition-all"
            :class="paperInfo(b)!.barTone"
            :style="{ width: `${paperInfo(b)!.pct}%` }"
          />
        </div>
      </div>
    </button>
  </nav>
</template>
