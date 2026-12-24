<script setup lang="ts">
import { computed, ref } from "vue";
import { Check, Palette, Star } from "lucide-vue-next";

export interface ThemeCatalogItem {
  id: string;
  name: string;
  category: string;
  palette: {
    background: string;
    text: string;
    accent: string;
  };
}

const props = defineProps<{
  themes: ThemeCatalogItem[];
  selectedId: string;
  primaryColor: string;
  textColor: string;
  previewTitle?: string;
  favorites?: string[];
}>();

const emit = defineEmits<{
  "update:selectedId": [id: string];
  "update:primaryColor": [value: string];
  "update:textColor": [value: string];
  "update:favorites": [ids: string[]];
}>();

const themeFilter = ref("");
const categories = computed(() => [...new Set(props.themes.map((t) => t.category))]);
const FAV = "\u0000fav";
const favs = computed(() => new Set(props.favorites ?? []));
const favCount = computed(() => props.themes.filter((t) => favs.value.has(t.id)).length);
const visibleThemes = computed(() =>
  props.themes.filter((t) => !themeFilter.value || (themeFilter.value === FAV ? favs.value.has(t.id) : t.category === themeFilter.value)),
);
function toggleFav(id: string) {
  const cur = props.favorites ?? [];
  emit("update:favorites", cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
}
const sampleTitle = computed(() => props.previewTitle?.trim() || "Ali & Siti");
</script>

<template>
  <div>
    <!-- Category filter pills -->
    <div v-if="categories.length" class="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        class="chip min-h-10 cursor-pointer px-3 text-xs transition-colors"
        :class="!themeFilter ? 'border-accent/40 bg-accent-soft font-semibold text-accent' : 'hover:border-line-strong hover:text-fg'"
        @click="themeFilter = ''"
      >
        Semua ({{ themes.length }})
      </button>
      <button
        v-if="favCount || themeFilter === FAV"
        type="button"
        class="chip inline-flex min-h-10 cursor-pointer items-center gap-1.5 px-3 text-xs transition-colors"
        :class="themeFilter === FAV ? 'border-accent/40 bg-accent-soft font-semibold text-accent' : 'hover:border-line-strong hover:text-fg'"
        @click="themeFilter = FAV"
      >
        <Star :size="13" class="shrink-0 text-signal" :fill="themeFilter === FAV || favCount > 0 ? 'currentColor' : 'none'" />
        <span>Kegemaran ({{ favCount }})</span>
      </button>
      <button
        v-for="c in categories"
        :key="c"
        type="button"
        class="chip min-h-10 cursor-pointer px-3 text-xs capitalize transition-colors"
        :class="themeFilter === c ? 'border-accent/40 bg-accent-soft font-semibold text-accent' : 'hover:border-line-strong hover:text-fg'"
        @click="themeFilter = c"
      >
        {{ c }}
      </button>
    </div>

    <p v-if="!themes.length" class="mt-2.5 text-xs text-muted">
      Senarai tema muncul selepas booth sync kali pertama.
    </p>

    <!-- Mini-print theme cards -->
    <div class="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
      <div v-for="t in visibleThemes" :key="t.id" class="relative">
      <button
        type="button"
        class="group relative block w-full overflow-hidden rounded-xl border text-left transition-all"
        :class="
          selectedId === t.id
            ? 'border-accent ring-2 ring-accent/40'
            : 'border-line hover:border-line-strong'
        "
        :aria-pressed="selectedId === t.id"
        @click="emit('update:selectedId', t.id)"
      >
        <!-- Mini print preview -->
        <div
          class="relative flex h-24 flex-col items-center justify-between p-2.5 text-center"
          :style="{ backgroundColor: t.palette.background, color: t.palette.text }"
        >
          <!-- Subtle photo slot placeholders -->
          <div class="flex w-full gap-1.5 opacity-25">
            <span class="h-7 flex-1 rounded-xs border border-current" />
            <span class="h-7 flex-1 rounded-xs border border-current" />
          </div>
          <!-- Title & accent bar -->
          <div class="w-full">
            <div class="truncate font-serif text-sm font-semibold italic leading-tight">{{ sampleTitle }}</div>
            <div class="mx-auto mt-1 h-0.5 w-8 rounded-full" :style="{ backgroundColor: t.palette.accent }" />
          </div>
          <!-- Selected tick badge -->
          <span
            v-if="selectedId === t.id"
            class="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-accent text-accent-ink shadow-xs"
          >
            <Check :size="12" class="shrink-0" />
          </span>
        </div>

        <!-- Card footer -->
        <div class="flex items-center justify-between gap-1.5 border-t border-line bg-surface px-2.5 py-2">
          <span class="truncate text-xs font-medium text-fg">{{ t.name }}</span>
          <span class="size-2.5 shrink-0 rounded-full border border-line" :style="{ backgroundColor: t.palette.accent }" />
        </div>
      </button>
      <button
        type="button"
        class="absolute left-0 top-0 flex size-10 items-center justify-center rounded-tl-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        :aria-label="`Kegemaran: ${t.name}`"
        :aria-pressed="favs.has(t.id)"
        @click="toggleFav(t.id)"
      >
        <span
          class="flex size-7 items-center justify-center rounded-full border shadow-xs backdrop-blur-xs transition-colors"
          :class="
            favs.has(t.id)
              ? 'border-signal/40 bg-surface/95 text-signal'
              : 'border-line bg-surface/85 text-muted hover:text-fg'
          "
        >
          <Star :size="14" class="shrink-0" :fill="favs.has(t.id) ? 'currentColor' : 'none'" />
        </span>
      </button>
      </div>

      <!-- Custom colour card -->
      <button
        type="button"
        class="group relative overflow-hidden rounded-xl border text-left transition-all"
        :class="
          selectedId === 'custom'
            ? 'border-accent ring-2 ring-accent/40'
            : 'border-line hover:border-line-strong'
        "
        :aria-pressed="selectedId === 'custom'"
        @click="emit('update:selectedId', 'custom')"
      >
        <div
          class="relative flex h-24 flex-col items-center justify-center gap-1.5 p-2.5 text-center"
          :style="{ backgroundColor: primaryColor, color: textColor }"
        >
          <Palette :size="20" class="shrink-0 opacity-90" />
          <span class="truncate font-serif text-xs italic opacity-90">{{ sampleTitle }}</span>
          <span
            v-if="selectedId === 'custom'"
            class="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-accent text-accent-ink shadow-xs"
          >
            <Check :size="12" class="shrink-0" />
          </span>
        </div>
        <div class="flex items-center justify-between gap-1.5 border-t border-line bg-surface px-2.5 py-2">
          <span class="truncate text-xs font-medium text-fg">Warna sendiri</span>
          <Palette :size="12" class="shrink-0 text-faint" />
        </div>
      </button>
    </div>

    <!-- Custom colour pickers -->
    <div v-if="selectedId === 'custom'" class="mt-3 flex flex-wrap gap-4 rounded-xl border border-line bg-surface-2/40 p-3 text-xs">
      <label class="flex min-h-10 items-center gap-2.5 font-medium text-fg">
        <span>Warna latar</span>
        <input
          :value="primaryColor"
          type="color"
          class="size-10 cursor-pointer rounded-lg border border-line-strong bg-surface p-0.5"
          @input="emit('update:primaryColor', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="flex min-h-10 items-center gap-2.5 font-medium text-fg">
        <span>Warna teks</span>
        <input
          :value="textColor"
          type="color"
          class="size-10 cursor-pointer rounded-lg border border-line-strong bg-surface p-0.5"
          @input="emit('update:textColor', ($event.target as HTMLInputElement).value)"
        />
      </label>
    </div>
  </div>
</template>
