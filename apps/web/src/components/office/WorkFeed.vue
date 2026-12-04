<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coffee,
  FileText,
  Sparkles,
  XCircle,
} from "lucide-vue-next";
import { useOffice } from "../../stores/office.ts";
import { feedCounts, workFeedPartitioned, type FeedItem, type FeedKind } from "../../workFeed.ts";
import { fmtAgo } from "../../format.ts";
import AgentAvatar from "../AgentAvatar.vue";

const props = withDefaults(defineProps<{ layout?: "stack" | "strip" }>(), {
  layout: "stack",
});

const office = useOffice();
const router = useRouter();
const now = ref(Date.now());
const showOld = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
  }, 30_000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

const split = computed(() => workFeedPartitioned(office.state, now.value, props.layout === "strip" ? 6 : 12));
const visibleFresh = computed(() => split.value.fresh);
const counts = computed(() => feedCounts(office.state));

const KIND_STYLE: Record<
  FeedKind,
  {
    icon: any;
    label: string;
    badgeClass: string;
  }
> = {
  needs_you: {
    icon: AlertCircle,
    label: "Needs you",
    badgeClass: "bg-signal-soft text-signal border-signal/30",
  },
  draft: {
    icon: FileText,
    label: "Draft",
    badgeClass: "bg-review-soft text-review border-review/30",
  },
  working: {
    icon: Sparkles,
    label: "Working",
    badgeClass: "bg-accent-soft text-accent border-accent/30",
  },
  queued: {
    icon: Clock,
    label: "Queued",
    badgeClass: "bg-surface-2 text-muted border-line",
  },
  schedule: {
    icon: CalendarClock,
    label: "Scheduled",
    badgeClass: "bg-surface-2 text-muted border-line",
  },
  done: {
    icon: CheckCircle2,
    label: "Done",
    badgeClass: "bg-accent-soft text-accent border-accent/20",
  },
  failed: {
    icon: XCircle,
    label: "Failed",
    badgeClass: "bg-danger-soft text-danger border-danger/30",
  },
};

function onItemClick(item: FeedItem) {
  void router.push(item.to);
}
</script>

<template>
  <div class="card flex flex-col overflow-hidden bg-surface shadow-sm" :class="props.layout === 'stack' ? 'h-full' : ''">
    <!-- Header -->
    <div
      class="flex border-b border-line px-3.5 py-2.5"
      :class="props.layout === 'strip' ? 'flex-wrap items-center justify-between gap-2' : 'flex-col gap-2'"
    >
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <span class="sign">Work Feed</span>
          <span class="size-1.5 rounded-full bg-accent animate-pulse" />
        </div>
        <span class="font-mono text-[11px] text-faint tabular-nums">{{ split.fresh.length }} recent</span>
      </div>

      <!-- Count chips -->
      <div class="flex flex-wrap items-center gap-1.5" aria-label="Work status summary">
        <span
          v-if="counts.needs_you > 0"
          class="chip border-signal/40 bg-signal-soft font-semibold text-signal text-[11px] py-0.5 px-2"
        >
          <span class="size-1.5 rounded-full bg-signal animate-ping" />
          {{ counts.needs_you }} needs you
        </span>

        <span
          v-if="counts.working > 0"
          class="chip border-accent/30 bg-accent-soft font-medium text-accent text-[11px] py-0.5 px-2"
        >
          <span class="size-1.5 rounded-full bg-accent animate-pulse" />
          {{ counts.working }} working
        </span>

        <span
          v-if="counts.queued > 0"
          class="chip border-line bg-surface-2 text-muted text-[11px] py-0.5 px-2"
        >
          {{ counts.queued }} queued
        </span>

        <span
          v-if="counts.needs_you === 0 && counts.working === 0 && counts.queued === 0"
          class="chip border-line bg-surface-2 text-faint text-[11px] py-0.5 px-2"
        >
          All quiet
        </span>
      </div>
    </div>

    <!-- Feed list -->
    <div
      v-if="visibleFresh.length > 0"
      :class="
        props.layout === 'strip'
          ? 'grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6'
          : 'flex-1 overflow-y-auto divide-y divide-line min-h-60 max-h-125 xl:max-h-none'
      "
      role="feed"
      aria-label="Live work items"
    >
      <div
        v-for="item in visibleFresh"
        :key="item.key"
        role="button"
        tabindex="0"
        class="group flex items-start gap-2.5 transition-colors hover:bg-surface-2/60 cursor-pointer min-h-12 focus-visible:outline-none focus-visible:bg-surface-2"
        :class="props.layout === 'strip' ? 'rounded-lg border border-line bg-surface-2/25 p-2.5 hover:border-line-strong' : 'p-3'"
        @click="onItemClick(item)"
        @keydown.enter="onItemClick(item)"
        @keydown.space.prevent="onItemClick(item)"
      >
        <!-- Kind icon / indicator -->
        <div class="relative shrink-0 mt-0.5">
          <span
            class="flex size-7 items-center justify-center rounded-lg border shadow-2xs transition-transform group-hover:scale-105"
            :class="KIND_STYLE[item.kind].badgeClass"
          >
            <component :is="KIND_STYLE[item.kind].icon" :size="14" />
          </span>
        </div>

        <!-- Content -->
        <div class="min-w-0 flex-1">
          <div class="flex items-baseline justify-between gap-2">
            <span class="font-medium text-xs text-fg group-hover:text-accent transition-colors line-clamp-1">
              {{ item.title }}
            </span>
            <span class="shrink-0 font-mono text-[10px] text-faint whitespace-nowrap">
              {{ fmtAgo(item.at, now) }}
            </span>
          </div>

          <!-- Agent attribution -->
          <div class="mt-1 flex items-center gap-1.5">
            <template v-if="item.agent_id && office.agentById[item.agent_id]">
              <AgentAvatar
                :name="office.agentById[item.agent_id]!.name"
                :slug="office.agentById[item.agent_id]!.slug"
                :size="16"
              />
              <span class="truncate text-[11px] text-muted font-medium">
                {{ office.agentById[item.agent_id]!.name }}
              </span>
            </template>
            <span v-else class="text-[11px] text-faint italic">System</span>

            <span class="text-faint text-[10px]">·</span>
            <span class="text-[10px] font-medium capitalize text-muted">
              {{ KIND_STYLE[item.kind].label }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Empty state -->
    <div
      v-else
      class="flex flex-1 flex-col items-center justify-center text-center"
      :class="props.layout === 'strip' ? 'px-6 py-5' : 'p-8 min-h-60'"
      aria-live="polite"
    >
      <div class="flex size-10 items-center justify-center rounded-full bg-surface-2 text-faint mb-2 shadow-inner">
        <Coffee :size="18" class="text-muted" />
      </div>
      <p class="font-semibold text-sm text-fg">All quiet</p>
      <p class="mt-0.5 text-xs text-muted max-w-64 leading-relaxed">
        No approvals waiting and no active jobs in the queue.
      </p>
    </div>

    <!-- Collapsed > 7 days old items -->
    <div v-if="split.old.length > 0" class="border-t border-line bg-surface-2/30 px-3.5 py-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-muted">Lama ({{ split.old.length }})</span>
        <button
          type="button"
          class="btn btn-sm btn-ghost h-6 px-2 text-xs text-accent"
          :aria-expanded="showOld"
          @click="showOld = !showOld"
        >
          {{ showOld ? "Sorok" : "Tunjuk" }}
        </button>
      </div>
      <div
        v-if="showOld"
        class="mt-2"
        :class="
          props.layout === 'strip'
            ? 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6'
            : 'divide-y divide-line'
        "
      >
        <div
          v-for="item in split.old"
          :key="item.key"
          role="button"
          tabindex="0"
          class="group flex items-start gap-2.5 opacity-80 transition-colors hover:bg-surface-2/60 hover:opacity-100 cursor-pointer focus-visible:outline-none focus-visible:bg-surface-2"
          :class="props.layout === 'strip' ? 'rounded-lg border border-line bg-surface p-2' : 'py-2'"
          @click="onItemClick(item)"
          @keydown.enter="onItemClick(item)"
          @keydown.space.prevent="onItemClick(item)"
        >
          <span
            class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border"
            :class="KIND_STYLE[item.kind].badgeClass"
          >
            <component :is="KIND_STYLE[item.kind].icon" :size="12" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-baseline justify-between gap-2">
              <span class="line-clamp-1 text-xs font-medium text-fg">{{ item.title }}</span>
              <span class="shrink-0 font-mono text-[10px] text-faint whitespace-nowrap">{{ fmtAgo(item.at, now) }}</span>
            </div>
            <div class="mt-0.5 text-[10px] text-muted">
              {{ item.agent_id && office.agentById[item.agent_id] ? office.agentById[item.agent_id]!.name : "System" }} · {{ KIND_STYLE[item.kind].label }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
