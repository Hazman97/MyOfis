<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { RefreshCw } from "lucide-vue-next";
import { RouterLink } from "vue-router";
import PageHeader from "../components/PageHeader.vue";
import { api, type SystemHealthView } from "../api/http.ts";
import { fmtAgo } from "../format.ts";
import { isOwner } from "../me.ts";

const data = ref<SystemHealthView | null>(null);
const loading = ref(true);
const error = ref("");
const now = ref(Date.now());
let pollTimer: ReturnType<typeof setInterval> | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;

async function load(fresh = false) {
  loading.value = true;
  error.value = "";
  try {
    data.value = await api.systemHealth(fresh);
    now.value = Date.now();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (isOwner.value) void load(false);
  pollTimer = setInterval(() => {
    if (isOwner.value) void load(false);
  }, 30_000);
  tickTimer = setInterval(() => {
    now.value = Date.now();
  }, 15_000);
});

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer);
  if (tickTimer) clearInterval(tickTimer);
});

const counts = computed(() => {
  const items = data.value?.items ?? [];
  return {
    ok: items.filter((i) => i.state === "ok").length,
    warn: items.filter((i) => i.state === "warn").length,
    bad: items.filter((i) => i.state === "bad").length,
    off: items.filter((i) => i.state === "off").length,
  };
});

const DOT_CLASS: Record<"ok" | "warn" | "bad" | "off", string> = {
  ok: "bg-accent shadow-[0_0_8px_rgba(16,185,129,0.5)]",
  warn: "bg-signal shadow-[0_0_8px_rgba(245,158,11,0.5)]",
  bad: "bg-danger shadow-[0_0_8px_rgba(239,68,68,0.6)] animate-pulse",
  off: "bg-faint/50",
};

const STATE_LABEL: Record<"ok" | "warn" | "bad" | "off", string> = {
  ok: "OK",
  warn: "Warn",
  bad: "Bad",
  off: "Off",
};

const STATE_BADGE: Record<"ok" | "warn" | "bad" | "off", string> = {
  ok: "border-accent/30 bg-accent-soft text-accent",
  warn: "border-signal/30 bg-signal-soft text-signal",
  bad: "border-danger/30 bg-danger-soft text-danger",
  off: "border-line bg-surface-2 text-faint",
};
</script>

<template>
  <div class="space-y-6">
    <PageHeader sign="System" title="Health">
      <div class="flex flex-wrap items-center gap-2">
        <RouterLink to="/health/flows" class="btn">Aliran &amp; Canary</RouterLink>
        <button type="button" class="btn" :disabled="loading" @click="load(true)">
          <RefreshCw :size="14" :class="loading && 'animate-spin'" /> Refresh
        </button>
      </div>
    </PageHeader>

    <div v-if="!isOwner" class="card p-6 text-sm text-muted">Owner only.</div>

    <template v-else>
      <div v-if="error" class="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
        {{ error }}
      </div>

      <!-- Summary bar -->
      <div v-if="data" class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="chip border-accent/30 bg-accent-soft text-accent">{{ counts.ok }} OK</span>
          <span v-if="counts.warn" class="chip border-signal/30 bg-signal-soft text-signal">{{ counts.warn }} Warn</span>
          <span v-if="counts.bad" class="chip border-danger/30 bg-danger-soft text-danger font-semibold">{{ counts.bad }} Bad</span>
          <span v-if="counts.off" class="chip border-line bg-surface-2 text-faint">{{ counts.off }} Off</span>
        </div>
        <span class="font-mono text-[11px] text-faint">Updated {{ fmtAgo(data.generated_at, now) }}</span>
      </div>

      <!-- Cards grid -->
      <div v-if="data" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <article
          v-for="item in data.items"
          :key="item.key"
          class="card flex flex-col justify-between gap-2.5 p-4"
          :class="
            item.state === 'bad'
              ? 'border-danger/40 bg-danger-soft/15'
              : item.state === 'warn'
                ? 'border-signal/40 bg-signal-soft/15'
                : ''
          "
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2">
              <span class="size-2.5 shrink-0 rounded-full" :class="DOT_CLASS[item.state]" />
              <h2 class="truncate text-sm font-semibold text-fg">{{ item.label }}</h2>
            </div>
            <span class="shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase" :class="STATE_BADGE[item.state]">
              {{ STATE_LABEL[item.state] }}
            </span>
          </div>
          <p class="break-words text-xs leading-relaxed text-muted">{{ item.detail }}</p>
          <div class="flex items-center justify-between border-t border-line/60 pt-2 font-mono text-[10px] text-faint">
            <span>{{ item.key }}</span>
            <span v-if="item.since">{{ fmtAgo(item.since, now) }}</span>
            <span v-else>—</span>
          </div>
        </article>
      </div>

      <div v-else-if="loading" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="n in 6" :key="n" class="card h-28 animate-pulse bg-surface-2/50" />
      </div>
    </template>
  </div>
</template>
