<script setup lang="ts">
import { LoaderCircle, WifiOff } from "lucide-vue-next";
import ConfirmButton from "../ConfirmButton.vue";
import type { BoothAction, BoothActionType } from "../../api/http.ts";

export interface BoothActionDef {
  type: BoothActionType;
  label: string;
  icon: unknown;
  confirm?: string;
}

const props = defineProps<{
  actions: BoothActionDef[];
  history: BoothAction[];
  actionBusy: string | null;
  online: boolean;
  ago: (iso: string) => string;
}>();

const emit = defineEmits<{
  run: [type: BoothActionType];
}>();

const OTHER: Record<string, string> = { reprint: "Cetak semula", save_look: "Simpan tema" };
const actionLabel = (t: string) => props.actions.find((a) => a.type === t)?.label ?? OTHER[t] ?? t;

const actionState: Record<BoothAction["state"], { label: string; tone: string; dot: string }> = {
  queued: { label: "Menunggu booth", tone: "bg-surface-2 text-muted border-line", dot: "bg-faint" },
  sent: { label: "Sedang dibuat", tone: "bg-info-soft text-info border-info/30", dot: "bg-info animate-pulse" },
  done: { label: "Siap", tone: "bg-accent-soft text-accent border-accent/30", dot: "bg-accent" },
  failed: { label: "Gagal", tone: "bg-danger-soft text-danger border-danger/30", dot: "bg-danger" },
  timeout: { label: "Tiada jawapan", tone: "bg-signal-soft text-signal border-signal/30", dot: "bg-signal" },
};
</script>

<template>
  <section class="card p-4 sm:p-5" aria-labelledby="bt-actions">
    <div class="mb-3.5 flex flex-wrap items-center justify-between gap-2">
      <div>
        <div class="sign">Kawalan jauh</div>
        <h3 id="bt-actions" class="mt-0.5 text-sm font-semibold text-fg">Tindakan dari jauh</h3>
      </div>
      <span v-if="!online" class="chip border-line bg-surface-2 text-[11px] text-muted">
        <WifiOff :size="12" class="shrink-0" />
        Akan dibuat bila online
      </span>
    </div>

    <!-- Tidy action button grid: icon on top, label below on phone; compact on desktop -->
    <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
      <template v-for="a in actions" :key="a.type">
        <ConfirmButton
          v-if="a.confirm"
          class="flex h-auto! min-h-14 flex-col items-center justify-center gap-1.5 whitespace-normal! px-3 py-2.5 text-center leading-tight sm:min-h-16"
          :confirm-label="a.confirm"
          @confirm="emit('run', a.type)"
        >
          <component :is="a.icon" :size="18" class="shrink-0 text-muted" />
          <span class="text-xs font-medium">{{ a.label }}</span>
        </ConfirmButton>
        <button
          v-else
          class="btn flex h-auto! min-h-14 flex-col items-center justify-center gap-1.5 whitespace-normal! px-3 py-2.5 text-center leading-tight sm:min-h-16"
          :disabled="actionBusy === a.type"
          @click="emit('run', a.type)"
        >
          <LoaderCircle v-if="actionBusy === a.type" :size="18" class="shrink-0 animate-spin text-accent" />
          <component :is="a.icon" v-else :size="18" class="shrink-0 text-accent" />
          <span class="text-xs font-medium">{{ a.label }}</span>
        </button>
      </template>
    </div>

    <!-- Compact timeline of recent actions -->
    <div v-if="history.length" class="mt-4 border-t border-line pt-4">
      <div class="mb-2.5 text-[11px] font-medium uppercase tracking-wider text-faint">Aktiviti terkini</div>
      <ol class="relative space-y-2.5 border-l border-line pl-4">
        <li v-for="a in history.slice(0, 6)" :key="a.id" class="relative flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
          <span
            class="absolute -left-5 top-1.5 size-2 rounded-full ring-2 ring-surface"
            :class="actionState[a.state].dot"
          />
          <span class="font-medium text-fg">{{ actionLabel(a.type) }}</span>
          <span class="chip text-[11px]" :class="actionState[a.state].tone">{{ actionState[a.state].label }}</span>
          <span v-if="a.result" class="min-w-0 flex-1 truncate text-xs text-muted">{{ a.result }}</span>
          <span class="ml-auto text-[11px] text-faint">{{ props.ago(a.created_at) }}</span>
        </li>
      </ol>
    </div>
  </section>
</template>
