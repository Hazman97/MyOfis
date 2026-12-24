<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Bug, Check, Copy, Flag, TriangleAlert } from "lucide-vue-next";
import { ApiError, api, type BoothLog } from "../../api/http.ts";
import { fmtDateTime } from "../../format.ts";

/** Errors and "Lapor masalah" reports sent by the tablet; "Salin log" gives text to paste to whoever fixes them. */
const props = defineProps<{ boothId: string; boothName: string }>();

const logs = ref<BoothLog[]>([]);
const all = ref(false);
const error = ref("");
const copied = ref(false);
let poll: ReturnType<typeof setInterval> | undefined;

async function load() {
  const id = props.boothId;
  try {
    const r = await api.boothLogs(id, all.value);
    if (id !== props.boothId) return;
    logs.value = r.logs;
    error.value = "";
  } catch (e) {
    error.value =
      e instanceof ApiError && e.status === 404
        ? "Server MyOfis masih versi lama. Restart hub untuk guna log ralat."
        : e instanceof Error
          ? e.message
          : String(e);
  }
}
onMounted(() => {
  void load();
  poll = setInterval(() => void load(), 15_000);
});
onBeforeUnmount(() => clearInterval(poll));
watch([() => props.boothId, all], () => {
  logs.value = [];
  void load();
});

const open = computed(() => logs.value.filter((l) => !l.resolved_at));
const LEVEL = {
  error: { label: "Ralat", icon: Bug, tone: "border-danger/30 bg-danger-soft text-danger" },
  report: { label: "Laporan", icon: Flag, tone: "border-info/30 bg-info-soft text-info" },
  warn: { label: "Amaran", icon: TriangleAlert, tone: "border-signal/30 bg-signal-soft text-signal" },
} as const;

const asText = (list: BoothLog[]) =>
  [
    `Log photobooth: ${props.boothName} (${list.length} rekod)`,
    ...list.map((l) =>
      [
        `--- ${l.level.toUpperCase()} | ${l.area} | ${l.last_at} | ${l.count}x | app ${l.app_version || "?"} | ${l.model || "?"}`,
        l.message,
        l.detail,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n\n");

async function copy(list: BoothLog[]) {
  try {
    await navigator.clipboard.writeText(asText(list));
    copied.value = true;
    setTimeout(() => (copied.value = false), 2_000);
  } catch {
    error.value = "Tak dapat salin. Buka MyOfis melalui https dan cuba lagi.";
  }
}

async function resolve(ids?: string[]) {
  try {
    await api.resolveBoothLogs(props.boothId, ids);
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}
</script>

<template>
  <section class="card p-4 sm:p-5" aria-labelledby="bt-logs">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <Bug :size="16" class="shrink-0 text-accent" />
        <h3 id="bt-logs" class="text-sm font-semibold text-fg">Log ralat &amp; laporan</h3>
        <span v-if="open.length" class="chip text-[11px]">{{ open.length }}</span>
      </div>
      <div class="flex flex-wrap gap-2">
        <button v-if="logs.length" type="button" class="btn btn-sm min-h-10" @click="copy(logs)">
          <component :is="copied ? Check : Copy" :size="14" class="shrink-0" /> {{ copied ? "Disalin" : "Salin log" }}
        </button>
        <button v-if="open.length" type="button" class="btn btn-sm min-h-10" @click="resolve()">
          <Check :size="14" class="shrink-0" /> Semua selesai
        </button>
      </div>
    </div>
    <label class="mb-2 flex min-h-10 w-fit cursor-pointer items-center gap-2.5 text-sm">
      <input v-model="all" type="checkbox" class="size-4 shrink-0 accent-accent" /> Tunjuk yang dah selesai
    </label>
    <p v-if="error" class="mb-3 text-xs text-danger" role="alert">{{ error }}</p>
    <p v-if="!logs.length && !error" class="rounded-xl border border-dashed border-line py-6 text-center text-sm text-muted">Tiada ralat. Booth berjalan dengan baik.</p>
    <ul class="space-y-2.5">
      <li
        v-for="l in logs"
        :key="l.id"
        class="overflow-hidden rounded-xl border border-line transition-colors"
        :class="l.resolved_at ? 'bg-surface-2/30 opacity-60' : 'bg-surface'"
      >
        <details class="group">
          <summary class="flex min-h-12 cursor-pointer flex-col gap-1.5 px-3.5 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2 sm:contents">
              <div class="flex items-center gap-1.5">
                <span class="chip shrink-0 text-[11px]" :class="LEVEL[l.level].tone">
                  <component :is="LEVEL[l.level].icon" :size="12" class="shrink-0" />
                  {{ LEVEL[l.level].label }}
                </span>
                <span v-if="l.resolved_at" class="chip shrink-0 bg-surface-2 text-[11px] text-muted">Selesai</span>
              </div>
              <span class="text-xs text-muted sm:order-3 sm:shrink-0">
                {{ l.area }}<template v-if="l.count > 1"> · {{ l.count }} kali</template> · {{ fmtDateTime(l.last_at) }}
              </span>
            </div>
            <span class="min-w-0 flex-1 break-words font-medium text-fg sm:order-2">{{ l.message }}</span>
          </summary>
          <div class="border-t border-line bg-surface-2/25 p-3.5">
            <pre class="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-relaxed text-muted">{{ l.detail || "Tiada butiran lanjut." }}</pre>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-sm min-h-10" @click="copy([l])"><Copy :size="14" class="shrink-0" /> Salin</button>
              <button v-if="!l.resolved_at" type="button" class="btn btn-sm min-h-10" @click="resolve([l.id])"><Check :size="14" class="shrink-0" /> Selesai</button>
              <span class="ml-auto text-xs text-faint">App {{ l.app_version || "?" }} · {{ l.model || "?" }}</span>
            </div>
          </div>
        </details>
      </li>
    </ul>
  </section>
</template>
