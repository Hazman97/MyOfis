<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ status: string; outcome?: string | null }>();

const tone: Record<string, string> = {
  queued: "bg-surface-2 text-muted",
  running: "bg-info-soft text-info",
  working: "bg-info-soft text-info",
  waiting_approval: "bg-signal-soft text-signal",
  done: "bg-accent-soft text-accent",
  online: "bg-accent-soft text-accent",
  failed: "bg-danger-soft text-danger",
  cancelled: "bg-surface-2 text-faint",
  offline: "bg-surface-2 text-faint",
  idle: "bg-surface-2 text-muted",
  away: "bg-surface-2 text-faint",
  pending: "bg-signal-soft text-signal",
  approved: "bg-accent-soft text-accent",
  rejected: "bg-danger-soft text-danger",
  expired: "bg-surface-2 text-faint",
  draft: "bg-signal-soft text-signal",
  edited: "bg-review-soft text-review",
  published: "bg-accent-soft text-accent",
};

const OUTCOME_INFO: Record<string, { label: string; cls: string }> = {
  completed: { label: "Siap", cls: "bg-accent-soft text-accent" },
  step_limit: { label: "Berhenti: had langkah", cls: "bg-signal-soft text-signal" },
  token_limit: { label: "Berhenti: had token", cls: "bg-signal-soft text-signal" },
  time_limit: { label: "Berhenti: had masa", cls: "bg-signal-soft text-signal" },
  stuck: { label: "Berhenti: tersangkut", cls: "bg-signal-soft text-signal" },
  cancelled: { label: "Berhenti: dibatalkan", cls: "bg-signal-soft text-signal" },
  failed: { label: "Gagal", cls: "bg-danger-soft text-danger" },
};

const resolved = computed(() => {
  if (props.outcome && OUTCOME_INFO[props.outcome]) return OUTCOME_INFO[props.outcome]!;
  if (props.outcome === null) {
    if (props.status === "done") return OUTCOME_INFO.completed!;
    if (props.status === "failed") return OUTCOME_INFO.failed!;
    if (props.status === "cancelled") return OUTCOME_INFO.cancelled!;
  }
  return {
    label: props.status === "waiting_approval" ? "needs you" : props.status,
    cls: tone[props.status] ?? tone.queued,
  };
});
const live = computed(() => ["running", "working", "waiting_approval"].includes(props.status));
</script>

<template>
  <span class="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-px text-[11px] leading-4.5 font-medium" :class="resolved.cls">
    <span v-if="live" class="size-1.5 animate-pulse rounded-full bg-current" />
    {{ resolved.label }}
  </span>
</template>
