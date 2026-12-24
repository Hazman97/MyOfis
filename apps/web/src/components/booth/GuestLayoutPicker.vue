<script setup lang="ts">
import { computed } from "vue";
import { Check } from "lucide-vue-next";
import type { BoothCatalog, BoothEvent } from "../../api/http.ts";
import TemplateThumb from "./TemplateThumb.vue";

/** Extra print layouts guests may choose on the booth before the first photo. */
const props = defineProps<{ event: BoothEvent; catalog: BoothCatalog }>();
const emit = defineEmits<{ "update:guestTemplateIds": [value: string[]] }>();

const max = computed(() => props.catalog.maxGuestTemplates ?? 0);
const options = computed(() => props.catalog.templates.filter((t) => t.id !== props.event.templateId));
const chosen = computed(() =>
  (props.event.guestTemplateIds ?? []).filter((id) => options.value.some((t) => t.id === id)).slice(0, max.value),
);
const full = computed(() => chosen.value.length >= max.value);

function toggle(id: string) {
  if (chosen.value.includes(id)) emit("update:guestTemplateIds", chosen.value.filter((x) => x !== id));
  else if (!full.value) emit("update:guestTemplateIds", [...chosen.value, id]);
}
</script>

<template>
  <div v-if="max > 0" class="space-y-3 pt-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="label">Susunan yang tetamu boleh pilih</span>
      <span
        class="chip text-xs font-semibold"
        :class="full ? 'bg-accent text-accent-ink' : chosen.length ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-muted'"
      >
        {{ chosen.length }} / {{ max }} dipilih
      </span>
    </div>
    <p class="text-xs text-muted">
      {{ chosen.length ? "Tetamu pilih susunan ini atau template di atas sebelum gambar pertama." : "Tiada pilihan: semua tetamu guna template di atas." }}
    </p>
    <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
      <button
        v-for="t in options"
        :key="t.id"
        type="button"
        class="relative flex min-h-12 flex-col items-center gap-2 rounded-xl border bg-surface p-3 text-xs transition-colors"
        :class="
          chosen.includes(t.id)
            ? 'border-accent bg-accent-soft/25 ring-2 ring-accent/40'
            : full
              ? 'cursor-not-allowed border-line opacity-45'
              : 'border-line hover:border-line-strong hover:bg-surface-2/40'
        "
        :disabled="full && !chosen.includes(t.id)"
        :aria-pressed="chosen.includes(t.id)"
        @click="toggle(t.id)"
      >
        <span class="flex h-20 w-full items-center justify-center text-muted"><TemplateThumb :template="t" /></span>
        <span class="w-full break-words text-center font-medium leading-snug text-fg">{{ t.name }}</span>
        <span v-if="chosen.includes(t.id)" class="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-accent text-accent-ink">
          <Check :size="12" class="shrink-0" />
        </span>
      </button>
    </div>
  </div>
</template>
