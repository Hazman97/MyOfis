<script setup lang="ts">
import { computed } from "vue";
import {
  BatteryCharging,
  BatteryLow,
  BatteryMedium,
  Camera,
  Check,
  Clock,
  Layers,
  Pencil,
  Printer,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from "lucide-vue-next";
import type { BoothDetail, BoothSettings } from "../../api/http.ts";

const props = defineProps<{
  detail: BoothDetail;
  draft: BoothSettings | null;
  renaming: boolean;
  newName: string;
  ago: (iso: string) => string;
}>();

const emit = defineEmits<{
  startRename: [];
  cancelRename: [];
  submitRename: [];
  "update:newName": [value: string];
}>();

const status = computed(() => props.detail.status ?? null);

const stateInfo = computed(() => {
  if (!props.detail.online) {
    return {
      label: "Offline",
      chipClass: "border-line-strong bg-surface-2 text-muted",
      dotClass: "bg-faint",
      icon: WifiOff,
    };
  }
  if (status.value?.screen === "session") {
    return {
      label: "Tetamu sedang bergambar",
      chipClass: "border-info/30 bg-info-soft text-info",
      dotClass: "bg-info animate-pulse",
      icon: Sparkles,
    };
  }
  return {
    label: "Online",
    chipClass: "border-accent/30 bg-accent-soft text-accent",
    dotClass: "bg-accent",
    icon: Wifi,
  };
});

const batteryTile = computed(() => {
  const bat = status.value?.battery;
  if (!bat) return { value: "—", sub: "Tiada maklumat", tone: "text-muted", cardTone: "border-line bg-surface-2/40", icon: BatteryMedium };
  const isDanger = !bat.charging && bat.level <= 20;
  const isWarn = !bat.charging && bat.level > 20 && bat.level <= 35;
  return {
    value: `${bat.level}%`,
    sub: bat.charging ? "Sedang dicas" : isDanger ? "Bateri lemah!" : "Tidak dicas",
    tone: isDanger ? "text-danger" : isWarn ? "text-signal" : bat.charging ? "text-accent" : "text-fg",
    cardTone: isDanger
      ? "border-danger/35 bg-danger-soft/40"
      : isWarn
        ? "border-signal/35 bg-signal-soft/35"
        : "border-line bg-surface-2/40",
    icon: bat.charging ? BatteryCharging : isDanger ? BatteryLow : BatteryMedium,
  };
});

const cameraTile = computed(() => {
  const cam = status.value?.camera;
  const ready = !!cam?.ready;
  return {
    value: ready ? "Sedia" : "Tidak sedia",
    sub: cam?.source === "mock" ? "Mod ujian" : "Kamera tablet",
    tone: ready ? "text-accent" : "text-danger",
    cardTone: ready ? "border-line bg-surface-2/40" : "border-danger/35 bg-danger-soft/40",
  };
});

const printerTile = computed(() => {
  const pr = status.value?.printer;
  const h = pr?.health;
  const text = pr?.type === "none" ? "Tiada printer" : (pr?.message ?? "Belum disemak");
  const isError = h === "error";
  const isWarn = h === "busy" || h === "warning";
  const isOk = h === "ok";
  return {
    value: text,
    markers: pr?.markers ?? [],
    tone: isOk ? "text-accent" : isWarn ? "text-signal" : isError ? "text-danger" : "text-muted",
    cardTone: isError
      ? "border-danger/35 bg-danger-soft/40"
      : isWarn
        ? "border-signal/35 bg-signal-soft/35"
        : "border-line bg-surface-2/40",
  };
});

const paperInfo = computed(() => {
  const m = status.value?.media;
  if (!m || m.capacity <= 0 || m.remaining === null) return null;
  const pct = Math.max(0, Math.min(100, Math.round((m.remaining / m.capacity) * 100)));
  const isDanger = m.remaining <= 10;
  const isWarn = !isDanger && m.remaining <= 20;
  return {
    remaining: m.remaining,
    capacity: m.capacity,
    pct,
    barTone: isDanger ? "bg-danger" : isWarn ? "bg-signal" : "bg-accent",
    boxTone: isDanger
      ? "border-danger/35 bg-danger-soft/30"
      : isWarn
        ? "border-signal/35 bg-signal-soft/30"
        : "border-line bg-surface-2/30",
    badgeText: isDanger ? "Hampir habis" : isWarn ? "Makin kurang" : `${pct}% berbaki`,
    badgeClass: isDanger
      ? "border-danger/30 bg-danger-soft text-danger"
      : isWarn
        ? "border-signal/30 bg-signal-soft text-signal"
        : "border-line bg-surface text-muted",
  };
});

/** Preview of what guests currently see on the booth (active event + theme palette). */
const activeThemePreview = computed(() => {
  const src = props.draft ?? props.detail.settings;
  if (!src) return null;
  const activeEv = src.events.find((e) => e.id === src.activeEventId) ?? src.events[0];
  if (!activeEv) return null;
  const catalogTheme = props.detail.catalog?.themes.find((t) => t.id === activeEv.themeId);
  const bg = catalogTheme ? catalogTheme.palette.background : activeEv.primaryColor || "#1f2937";
  const text = catalogTheme ? catalogTheme.palette.text : activeEv.textColor || "#f9fafb";
  const accent = catalogTheme ? catalogTheme.palette.accent : activeEv.textColor || "#10b981";
  const themeName = catalogTheme ? catalogTheme.name : activeEv.themeId === "custom" ? "Warna sendiri" : activeEv.themeId;
  return {
    title: activeEv.title || activeEv.name,
    subtitle: activeEv.subtitle,
    themeName,
    bg,
    text,
    accent,
  };
});
</script>

<template>
  <section class="card p-4 sm:p-5">
    <!-- Top row: identity + large status chip + active theme swatch -->
    <div class="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
      <div class="min-w-0 flex-1">
        <!-- Prominent status pill -->
        <div class="flex flex-wrap items-center gap-2">
          <span
            class="inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-semibold"
            :class="stateInfo.chipClass"
          >
            <span class="size-2.5 shrink-0 rounded-full" :class="stateInfo.dotClass" />
            <component :is="stateInfo.icon" :size="15" class="shrink-0" />
            <span>{{ stateInfo.label }}</span>
          </span>
          <span v-if="status?.app?.model" class="chip text-[11px]">
            {{ status.app.model }} · v{{ status.app.version }}
          </span>
        </div>

        <!-- Booth name / rename -->
        <div class="mt-3">
          <div v-if="!renaming" class="flex items-center gap-1.5">
            <h2 class="truncate text-xl font-bold tracking-tight text-fg sm:text-2xl">{{ detail.name }}</h2>
            <button
              class="btn btn-ghost btn-sm min-h-10 min-w-10 shrink-0 text-muted hover:text-fg"
              aria-label="Tukar nama"
              @click="emit('startRename')"
            >
              <Pencil :size="15" class="shrink-0" />
            </button>
          </div>
          <form v-else class="flex items-center gap-2" @submit.prevent="emit('submitRename')">
            <input
              :value="newName"
              class="input min-h-10 min-w-0 flex-1"
              maxlength="80"
              aria-label="Nama booth"
              @input="emit('update:newName', ($event.target as HTMLInputElement).value)"
            />
            <button class="btn btn-primary btn-sm min-h-10 min-w-10 shrink-0" type="submit" aria-label="Simpan nama">
              <Check :size="15" class="shrink-0" />
            </button>
            <button class="btn btn-ghost btn-sm min-h-10 min-w-10 shrink-0" type="button" aria-label="Batal tukar nama" @click="emit('cancelRename')">
              <X :size="15" class="shrink-0" />
            </button>
          </form>
          <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            <span class="inline-flex items-center gap-1">
              <Clock :size="12" class="shrink-0 text-faint" />
              {{ detail.last_seen_at ? `Sync terakhir ${props.ago(detail.last_seen_at)}` : "Belum pernah sync" }}
            </span>
            <span v-if="detail.active_event?.name" class="text-faint">·</span>
            <span v-if="detail.active_event?.name" class="font-medium text-fg">{{ detail.active_event.name }}</span>
          </p>
        </div>
      </div>

      <!-- Active theme mini-print preview -->
      <div
        v-if="activeThemePreview"
        class="w-full shrink-0 overflow-hidden rounded-xl border border-line-strong shadow-xs md:w-52"
      >
        <div
          class="flex min-h-22 flex-col items-center justify-center gap-1 px-4 py-3 text-center"
          :style="{ backgroundColor: activeThemePreview.bg, color: activeThemePreview.text }"
        >
          <span class="max-w-full truncate font-serif text-base font-semibold italic leading-tight">
            {{ activeThemePreview.title }}
          </span>
          <span v-if="activeThemePreview.subtitle" class="max-w-full truncate text-[10px] opacity-80">
            {{ activeThemePreview.subtitle }}
          </span>
          <span class="mt-0.5 h-0.5 w-10 rounded-full" :style="{ backgroundColor: activeThemePreview.accent }" />
        </div>
        <div class="flex items-center justify-between gap-2 border-t border-line bg-surface px-3 py-1.5 text-[11px]">
          <span class="text-faint">Tema aktif</span>
          <span class="truncate font-medium text-fg">{{ activeThemePreview.themeName }}</span>
        </div>
      </div>
    </div>

    <!-- 4 Status tiles -->
    <div v-if="status" class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
      <!-- Bateri -->
      <div class="rounded-xl border p-3.5 transition-colors" :class="batteryTile.cardTone">
        <div class="flex items-center justify-between gap-2">
          <span class="label mb-0!">Bateri</span>
          <component :is="batteryTile.icon" :size="16" class="shrink-0" :class="batteryTile.tone" />
        </div>
        <div class="mt-2 text-2xl font-bold tracking-tight" :class="batteryTile.tone">{{ batteryTile.value }}</div>
        <div class="mt-0.5 truncate text-[11px] text-muted">{{ batteryTile.sub }}</div>
      </div>

      <!-- Sesi event ini -->
      <div class="rounded-xl border border-line bg-surface-2/40 p-3.5">
        <div class="flex items-center justify-between gap-2">
          <span class="label mb-0!">Sesi event ini</span>
          <Layers :size="16" class="shrink-0 text-accent" />
        </div>
        <div class="mt-2 text-2xl font-bold tracking-tight text-fg">{{ status.event?.sessionCount ?? 0 }}</div>
        <div class="mt-0.5 truncate text-[11px] text-muted">
          {{ status.event?.printCount ?? 0 }} cetakan{{ status.lastSessionAt ? ` · ${props.ago(status.lastSessionAt)}` : "" }}
        </div>
      </div>

      <!-- Kamera -->
      <div class="rounded-xl border p-3.5 transition-colors" :class="cameraTile.cardTone">
        <div class="flex items-center justify-between gap-2">
          <span class="label mb-0!">Kamera</span>
          <Camera :size="16" class="shrink-0" :class="cameraTile.tone" />
        </div>
        <div class="mt-2 text-lg font-bold leading-tight sm:text-xl" :class="cameraTile.tone">{{ cameraTile.value }}</div>
        <div class="mt-1 truncate text-[11px] text-muted">{{ cameraTile.sub }}</div>
      </div>

      <!-- Printer -->
      <div class="rounded-xl border p-3.5 transition-colors" :class="printerTile.cardTone">
        <div class="flex items-center justify-between gap-2">
          <span class="label mb-0!">Printer</span>
          <Printer :size="16" class="shrink-0" :class="printerTile.tone" />
        </div>
        <div class="mt-2 line-clamp-2 text-sm font-semibold leading-snug" :class="printerTile.tone">{{ printerTile.value }}</div>
        <div v-if="printerTile.markers.length" class="mt-1 truncate text-[11px] text-muted">
          {{ printerTile.markers.join(" · ") }}
        </div>
      </div>
    </div>

    <!-- Prominent paper-roll bar -->
    <div v-if="paperInfo" class="mt-4 rounded-xl border p-4" :class="paperInfo.boxTone">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted">Roll kertas</span>
          <span class="chip text-[11px]" :class="paperInfo.badgeClass">{{ paperInfo.badgeText }}</span>
        </div>
        <div class="text-sm text-muted">
          <b class="text-xl font-bold text-fg">{{ paperInfo.remaining }}</b>
          <span> / {{ paperInfo.capacity }} keping</span>
        </div>
      </div>
      <div
        class="mt-2.5 h-3 overflow-hidden rounded-full bg-surface-2"
        role="progressbar"
        :aria-valuenow="paperInfo.pct"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="h-full rounded-full transition-all duration-300" :class="paperInfo.barTone" :style="{ width: `${paperInfo.pct}%` }" />
      </div>
    </div>

    <!-- Pending photos notice -->
    <p
      v-if="status?.pendingPhotos"
      class="mt-3 flex items-center gap-2 rounded-lg border border-signal/30 bg-signal-soft/40 px-3 py-2 text-xs font-medium text-signal"
    >
      <Clock :size="14" class="shrink-0" />
      <span>{{ status.pendingPhotos }} gambar masih menunggu dihantar dari booth.</span>
    </p>
  </section>
</template>
