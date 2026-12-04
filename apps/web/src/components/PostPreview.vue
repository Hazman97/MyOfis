<script setup lang="ts">
import { computed, ref } from "vue";
import { AlertTriangle, Bookmark, Heart, MessageCircle, Share2, Smartphone } from "lucide-vue-next";
import { previewModel, type PreviewAccountInput, type PreviewDraftInput } from "../preview.ts";

const props = defineProps<{
  draft: PreviewDraftInput;
  platform?: string;
  account?: PreviewAccountInput | null;
  mediaUrl?: string | null;
  mediaIsVideo?: boolean;
}>();

const expanded = ref(false);
const model = computed(() => previewModel(props.draft, props.platform, props.account));
</script>

<template>
  <div class="mx-auto w-full max-w-[300px] rounded-[26px] border-2 border-line bg-surface p-3 shadow-card space-y-2.5">
    <!-- Top bar: neutral smartphone icon + platform name as text (no third-party logos) -->
    <div class="flex items-center justify-between border-b border-line/60 pb-2 text-[11px]">
      <span class="inline-flex items-center gap-1.5 font-semibold text-fg">
        <Smartphone :size="13" class="text-accent" />
        {{ model.platformLabel }}
      </span>
      <span class="font-mono text-[10px]" :class="model.overLimit ? 'text-danger font-bold' : 'text-muted'">
        {{ model.charCount }} / {{ model.charLimit }}
      </span>
    </div>

    <!-- Account header -->
    <div class="flex items-center gap-2">
      <div class="size-7 rounded-full bg-accent-soft text-accent flex items-center justify-center text-xs font-bold shrink-0">
        {{ model.displayName.slice(0, 1).toUpperCase() }}
      </div>
      <div class="min-w-0">
        <div class="truncate text-xs font-semibold text-fg">{{ model.displayName }}</div>
        <div class="truncate text-[10px] text-muted">{{ model.handle }}</div>
      </div>
    </div>

    <!-- Media frame with accurate aspect ratio + TikTok/Reels safe-area overlay -->
    <div
      v-if="mediaUrl || model.showVerticalSafeArea || model.platform === 'pinterest' || model.platform === 'instagram'"
      class="relative w-full overflow-hidden rounded-xl border border-line bg-slate-900/90 flex items-center justify-center"
      :class="model.aspectClass"
    >
      <video v-if="mediaUrl && mediaIsVideo" :src="mediaUrl" muted playsinline class="h-full w-full object-cover" />
      <img v-else-if="mediaUrl" :src="mediaUrl" alt="Pratonton media" class="h-full w-full object-cover" />
      <span v-else class="text-[11px] font-mono text-white/60">{{ model.aspectClass.replace('aspect-', '') }}</span>

      <!-- Neutral TikTok/Reels safe-area overlay -->
      <template v-if="model.showVerticalSafeArea">
        <div class="pointer-events-none absolute right-2 bottom-16 flex flex-col items-center gap-2.5 text-white/80">
          <Heart :size="16" />
          <MessageCircle :size="16" />
          <Bookmark :size="16" />
          <Share2 :size="16" />
        </div>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 h-[18%] bg-gradient-to-t from-black/75 to-transparent p-2 flex items-end">
          <span class="text-[9px] font-mono text-white/75 truncate">{{ model.handle }} · zon UI</span>
        </div>
      </template>
    </div>

    <!-- Title (Pinterest / YouTube) -->
    <div v-if="(model.platform === 'pinterest' || model.platform === 'youtube') && model.title" class="text-xs font-bold text-fg leading-snug">
      {{ model.title }}
    </div>

    <!-- Caption with "see more" cut -->
    <div class="text-xs leading-relaxed text-fg whitespace-pre-wrap break-words">
      {{ expanded || !model.hasMore ? model.fullCaption : model.visibleCaption }}
      <button
        v-if="model.hasMore"
        type="button"
        class="ml-1 font-semibold text-accent hover:underline"
        @click="expanded = !expanded"
      >
        {{ expanded ? "kurangkan" : "lihat lagi" }}
      </button>
    </div>

    <!-- Neutral engagement bar -->
    <div class="flex items-center gap-4 border-t border-line/60 pt-2 text-muted">
      <Heart :size="14" />
      <MessageCircle :size="14" />
      <Share2 :size="14" />
    </div>

    <!-- Warnings -->
    <div v-if="model.warnings.length" class="rounded-lg border border-signal/40 bg-signal-soft p-2 text-[11px] text-fg space-y-0.5">
      <div class="flex items-center gap-1 font-semibold text-signal">
        <AlertTriangle :size="12" /> Semakan
      </div>
      <div v-for="(w, idx) in model.warnings" :key="idx" class="text-muted">{{ w }}</div>
    </div>
  </div>
</template>
