<script setup lang="ts">
import { computed, ref } from "vue";
import { Image as ImageIcon, LoaderCircle, Trash2, Upload } from "lucide-vue-next";
import { api, type BoothAsset } from "../../api/http.ts";

/** One picture of the event's look (background or print frame): upload, reuse an earlier one, or take it off. */
const props = defineProps<{
  boothId: string;
  label: string;
  hint: string;
  /** `BoothAsset.ref`, a path on the tablet, or "" for none. */
  value: string;
  /** "image/png" for the frame: it needs a transparent middle. */
  accept: string;
  assets: BoothAsset[];
}>();
const emit = defineEmits<{ update: [ref: string | undefined]; changed: [] }>();

const busy = ref(false);
const error = ref("");
const input = ref<HTMLInputElement | null>(null);

const current = computed(() => props.assets.find((a) => a.ref === props.value));
const onTablet = computed(() => !!props.value && !props.value.startsWith("myofis:"));
const choices = computed(() => props.assets.filter((a) => props.accept !== "image/png" || a.ref.endsWith(".png")));

async function pick(e: Event) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  if (!file) return;
  busy.value = true;
  error.value = "";
  try {
    const a = await api.uploadBoothAsset(props.boothId, file);
    emit("changed");
    emit("update", a.ref);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function drop(a: BoothAsset) {
  error.value = "";
  try {
    await api.removeBoothAsset(props.boothId, a.id);
    emit("changed");
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <div class="min-w-0 rounded-xl border border-line bg-surface-2/30 p-3.5">
    <div class="flex items-center gap-3">
      <span
        class="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line text-faint"
        :class="current ? 'booth-checker bg-surface' : 'bg-surface'"
      >
        <img v-if="current" :src="api.uploadUrl(current.upload_id)" alt="" class="size-full object-contain" />
        <ImageIcon v-else :size="20" class="shrink-0" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="text-sm font-medium text-fg">{{ label }}</div>
        <p class="mt-0.5 break-words text-xs text-muted">{{ current ? current.name : onTablet ? "Fail yang dipilih di tablet" : value ? "Gambar ini tiada lagi" : hint }}</p>
      </div>
    </div>
    <div class="mt-3 flex flex-wrap gap-2">
      <input ref="input" type="file" class="hidden" :accept="accept" @change="pick" />
      <button type="button" class="btn btn-sm min-h-10" :disabled="busy" @click="input?.click()">
        <LoaderCircle v-if="busy" :size="14" class="shrink-0 animate-spin" />
        <Upload v-else :size="14" class="shrink-0" />
        Muat naik
      </button>
      <button v-if="value" type="button" class="btn btn-sm min-h-10" @click="emit('update', undefined)">Buang</button>
    </div>
    <div v-if="choices.length" class="mt-3 flex items-start gap-2.5 overflow-x-auto pb-1">
      <div
        v-for="a in choices"
        :key="a.id"
        class="flex shrink-0 flex-col overflow-hidden rounded-xl border bg-surface transition-colors"
        :class="a.ref === value ? 'border-accent ring-2 ring-accent/40' : 'border-line hover:border-line-strong'"
      >
        <button
          type="button"
          class="booth-checker flex size-16 items-center justify-center overflow-hidden"
          :aria-pressed="a.ref === value"
          :aria-label="`Guna ${a.name}`"
          @click="emit('update', a.ref)"
        >
          <img :src="api.uploadUrl(a.upload_id)" alt="" loading="lazy" class="size-full object-contain" />
        </button>
        <button
          v-if="a.ref !== value"
          type="button"
          class="flex min-h-10 w-16 items-center justify-center border-t border-line bg-surface-2/40 text-muted transition-colors hover:bg-danger-soft hover:text-danger"
          :aria-label="`Padam ${a.name}`"
          @click="drop(a)"
        >
          <Trash2 :size="14" class="shrink-0" />
        </button>
      </div>
    </div>
    <p v-if="error" class="mt-2 text-xs text-danger" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
/* Mid grey in light and dark mode: white and black frames both stand out. */
.booth-checker {
  background-color: #b4b9bd;
  background-image: repeating-conic-gradient(#959ba0 0% 25%, transparent 0% 50%);
  background-size: 12px 12px;
}
</style>
