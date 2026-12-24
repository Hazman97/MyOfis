<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Check, RotateCcw, Sparkles, Type, Users } from "lucide-vue-next";
import { api, type BoothAsset, type BoothCatalog, type BoothEvent, type BoothEventStyle } from "../../api/http.ts";
import BoothImageField from "./BoothImageField.vue";

const props = defineProps<{
  event: BoothEvent;
  catalog: BoothCatalog;
  boothId: string;
  /** This is the active event and nothing is unsaved: the tablet saves what it shows. */
  canSaveLook: boolean;
}>();

const emit = defineEmits<{
  "update:style": [value: BoothEventStyle | undefined];
  "update:guestThemeIds": [value: string[]];
  saveLook: [name: string];
}>();

const assets = ref<BoothAsset[]>([]);
async function loadAssets() {
  const id = props.boothId;
  // An older hub has no such route: the pickers then just show no earlier pictures.
  const r = await api.boothAssets(id).catch(() => ({ assets: [] }));
  if (id === props.boothId) assets.value = r.assets;
}
watch(() => props.boothId, loadAssets, { immediate: true });

const lookName = ref("");
function saveLook() {
  emit("saveLook", lookName.value.trim());
  lookName.value = "";
}

const hasStyleLists = computed(
  () =>
    !!(
      props.catalog.fonts?.length ||
      props.catalog.titleLayouts?.length ||
      props.catalog.titleEffects?.length ||
      props.catalog.ornaments?.length ||
      (props.catalog.maxGuestThemes ?? 0) > 0
    ),
);

const style = computed<BoothEventStyle>(() => props.event.style ?? {});

const activeTheme = computed(() => props.catalog.themes.find((t) => t.id === props.event.themeId));

const fontGroups = computed(() => {
  const map = new Map<string, { id: string; name: string; group: string }[]>();
  for (const f of props.catalog.fonts ?? []) {
    const list = map.get(f.group) ?? [];
    list.push(f);
    map.set(f.group, list);
  }
  return [...map.entries()];
});

const hasResettableStyle = computed(() => {
  const s = props.event.style;
  if (!s) return false;
  return Object.keys(s).some((k) => k !== "backgroundImage" && k !== "printOverlay");
});

function patchStyle(mutate: (next: BoothEventStyle) => void) {
  const next: BoothEventStyle = { ...(props.event.style ?? {}) };
  mutate(next);
  emit("update:style", Object.keys(next).length ? next : undefined);
}

function setOrDelete<K extends keyof BoothEventStyle>(key: K, value: BoothEventStyle[K] | undefined) {
  patchStyle((next) => {
    if (value === undefined || value === "") delete next[key];
    else next[key] = value;
  });
}

function setSize(raw: string) {
  const v = Math.round(Number(raw) * 100) / 100;
  if (!Number.isFinite(v) || Math.abs(v - 1) < 0.005) setOrDelete("titleSize", undefined);
  else setOrDelete("titleSize", Math.min(1.4, Math.max(0.7, v)));
}

function setOrnamentStrength(raw: string) {
  const v = Math.round(Number(raw) * 100) / 100;
  if (!Number.isFinite(v) || Math.abs(v - 1) < 0.005) setOrDelete("ornamentStrength", undefined);
  else setOrDelete("ornamentStrength", Math.min(2, Math.max(0, v)));
}

function toggleColor(key: "titleColor" | "accent", enabled: boolean) {
  if (!enabled) {
    setOrDelete(key, undefined);
    return;
  }
  const fallback =
    key === "titleColor"
      ? (activeTheme.value?.palette.text ?? props.event.textColor ?? "#222222")
      : (activeTheme.value?.palette.accent ?? props.event.primaryColor ?? "#B08D57");
  setOrDelete(key, fallback);
}

function resetToTheme() {
  patchStyle((next) => {
    for (const k of Object.keys(next) as (keyof BoothEventStyle)[]) {
      if (k !== "backgroundImage" && k !== "printOverlay") delete next[k];
    }
  });
}

// ------------------------------------------------------------ guest designs

const maxGuestThemes = computed(() => props.catalog.maxGuestThemes ?? 0);
const validThemeIds = computed(() => new Set(props.catalog.themes.map((t) => t.id)));

const chosenGuestIds = computed(() =>
  (props.event.guestThemeIds ?? [])
    .filter((id) => id !== props.event.themeId && validThemeIds.value.has(id))
    .slice(0, maxGuestThemes.value),
);

const guestOptions = computed(() => props.catalog.themes.filter((t) => t.id !== props.event.themeId));
const guestLimitReached = computed(() => maxGuestThemes.value > 0 && chosenGuestIds.value.length >= maxGuestThemes.value);

function toggleGuestTheme(id: string) {
  const current = chosenGuestIds.value;
  if (current.includes(id)) {
    emit(
      "update:guestThemeIds",
      current.filter((x) => x !== id),
    );
    return;
  }
  if (current.length >= maxGuestThemes.value) return;
  emit("update:guestThemeIds", [...current, id]);
}
</script>

<template>
  <!-- Old tablet fallback -->
  <p v-if="!hasStyleLists" class="mt-6 border-t border-line pt-5 text-xs text-muted">
    Kemas kini app booth untuk ubah gaya dari sini.
  </p>

  <template v-else>
    <!-- Gaya nama & hiasan -->
    <fieldset class="mt-6 space-y-5 border-t border-line pt-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <legend class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
          <Type :size="14" class="shrink-0 text-accent" />
          <span>Gaya nama</span>
        </legend>
        <button
          type="button"
          class="btn btn-sm min-h-10 shrink-0"
          :disabled="!hasResettableStyle"
          @click="resetToTheme"
        >
          <RotateCcw :size="13" class="shrink-0" /> Ikut tema asal
        </button>
      </div>

      <!-- Font & Size -->
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div v-if="catalog.fonts?.length" class="min-w-0">
          <label class="block">
            <span class="label">Fon nama</span>
            <select
              class="input min-h-10 w-full"
              :value="style.titleFont ?? ''"
              @change="setOrDelete('titleFont', ($event.target as HTMLSelectElement).value || undefined)"
            >
              <option value="">Ikut tema</option>
              <optgroup v-for="[group, list] in fontGroups" :key="group" :label="group">
                <option v-for="f in list" :key="f.id" :value="f.id">{{ f.name }}</option>
              </optgroup>
            </select>
          </label>
          <p class="mt-1 text-xs text-muted">Rupa sebenar dilihat pada booth.</p>
        </div>

        <div class="min-w-0">
          <div class="flex items-center justify-between gap-2">
            <label for="bt-title-size" class="label">Saiz nama</label>
            <div class="flex items-center gap-2">
              <span class="font-mono text-xs font-semibold text-fg">{{ Math.round((style.titleSize ?? 1) * 100) }}%</span>
              <button
                v-if="style.titleSize !== undefined"
                type="button"
                class="text-xs font-medium text-accent hover:underline"
                @click="setOrDelete('titleSize', undefined)"
              >
                Reset
              </button>
            </div>
          </div>
          <input
            id="bt-title-size"
            type="range"
            min="0.7"
            max="1.4"
            step="0.05"
            class="mt-2 h-10 w-full cursor-pointer accent-accent"
            :value="style.titleSize ?? 1"
            @input="setSize(($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>

      <!-- Layout -->
      <div v-if="catalog.titleLayouts?.length" class="min-w-0">
        <span class="label">Susunan nama</span>
        <div class="mt-1.5 flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-sm min-h-10"
            :class="!style.titleLayout ? 'border-accent bg-accent-soft/40 font-semibold text-accent' : ''"
            :aria-pressed="!style.titleLayout"
            @click="setOrDelete('titleLayout', undefined)"
          >
            Ikut tema
          </button>
          <button
            v-for="l in catalog.titleLayouts"
            :key="l.id"
            type="button"
            class="btn btn-sm min-h-10"
            :class="style.titleLayout === l.id ? 'border-accent bg-accent-soft/40 font-semibold text-accent' : ''"
            :aria-pressed="style.titleLayout === l.id"
            @click="setOrDelete('titleLayout', l.id)"
          >
            {{ l.name }}
          </button>
        </div>
      </div>

      <!-- Effect -->
      <div v-if="catalog.titleEffects?.length" class="min-w-0">
        <span class="label">Kesan teks</span>
        <div class="mt-1.5 flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-sm min-h-10"
            :class="!style.titleEffect ? 'border-accent bg-accent-soft/40 font-semibold text-accent' : ''"
            :aria-pressed="!style.titleEffect"
            @click="setOrDelete('titleEffect', undefined)"
          >
            Ikut tema
          </button>
          <button
            v-for="ef in catalog.titleEffects"
            :key="ef.id"
            type="button"
            class="btn btn-sm min-h-10"
            :class="style.titleEffect === ef.id ? 'border-accent bg-accent-soft/40 font-semibold text-accent' : ''"
            :aria-pressed="style.titleEffect === ef.id"
            @click="setOrDelete('titleEffect', ef.id)"
          >
            {{ ef.name }}
          </button>
        </div>
      </div>

      <!-- Colors (titleColor + accent) -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class="rounded-xl border border-line bg-surface-2/30 p-3">
          <label class="flex min-h-10 cursor-pointer items-center justify-between gap-2 text-sm">
            <span class="font-medium text-fg">Warna nama sendiri</span>
            <input
              type="checkbox"
              class="size-4 shrink-0 accent-accent"
              :checked="!!style.titleColor"
              @change="toggleColor('titleColor', ($event.target as HTMLInputElement).checked)"
            />
          </label>
          <div v-if="style.titleColor" class="mt-2 flex items-center gap-3">
            <input
              type="color"
              aria-label="Warna nama"
              class="size-10 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-0.5"
              :value="style.titleColor"
              @input="setOrDelete('titleColor', ($event.target as HTMLInputElement).value.toUpperCase())"
            />
            <span class="font-mono text-xs text-muted">{{ style.titleColor.toUpperCase() }}</span>
          </div>
          <p v-else class="text-xs text-muted">Ikut warna teks tema</p>
        </div>

        <div class="rounded-xl border border-line bg-surface-2/30 p-3">
          <label class="flex min-h-10 cursor-pointer items-center justify-between gap-2 text-sm">
            <span class="font-medium text-fg">Warna aksen sendiri</span>
            <input
              type="checkbox"
              class="size-4 shrink-0 accent-accent"
              :checked="!!style.accent"
              @change="toggleColor('accent', ($event.target as HTMLInputElement).checked)"
            />
          </label>
          <div v-if="style.accent" class="mt-2 flex items-center gap-3">
            <input
              type="color"
              aria-label="Warna aksen"
              class="size-10 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-0.5"
              :value="style.accent"
              @input="setOrDelete('accent', ($event.target as HTMLInputElement).value.toUpperCase())"
            />
            <span class="font-mono text-xs text-muted">{{ style.accent.toUpperCase() }}</span>
          </div>
          <p v-else class="text-xs text-muted">Ikut warna aksen tema</p>
        </div>
      </div>

      <!-- Ornament & strength -->
      <div v-if="catalog.ornaments?.length" class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label class="block min-w-0">
          <span class="label flex items-center gap-1.5">
            <Sparkles :size="13" class="shrink-0 text-accent" /> Hiasan
          </span>
          <select
            class="input mt-1 min-h-10 w-full"
            :value="style.ornament ?? ''"
            @change="setOrDelete('ornament', ($event.target as HTMLSelectElement).value || undefined)"
          >
            <option value="">Ikut tema</option>
            <option v-for="o in catalog.ornaments" :key="o.id" :value="o.id">{{ o.name }}</option>
          </select>
        </label>

        <div class="min-w-0">
          <div class="flex items-center justify-between gap-2">
            <label for="bt-ornament-strength" class="label">Kekuatan hiasan</label>
            <div class="flex items-center gap-2">
              <span class="font-mono text-xs font-semibold text-fg">{{ Math.round((style.ornamentStrength ?? 1) * 100) }}%</span>
              <button
                v-if="style.ornamentStrength !== undefined"
                type="button"
                class="text-xs font-medium text-accent hover:underline"
                @click="setOrDelete('ornamentStrength', undefined)"
              >
                Reset
              </button>
            </div>
          </div>
          <input
            id="bt-ornament-strength"
            type="range"
            min="0"
            max="2"
            step="0.1"
            class="mt-2 h-10 w-full cursor-pointer accent-accent"
            :value="style.ornamentStrength ?? 1"
            @input="setOrnamentStrength(($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>

      <!-- Own pictures -->
      <div v-if="catalog.features?.includes('assets')" class="space-y-2.5">
        <span class="label block">Gambar sendiri</span>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <BoothImageField
            :booth-id="boothId"
            label="Gambar latar"
            hint="PNG atau JPEG, untuk skrin dan cetakan"
            accept="image/png,image/jpeg"
            :value="style.backgroundImage ?? ''"
            :assets="assets"
            @update="setOrDelete('backgroundImage', $event)"
            @changed="loadAssets"
          />
          <BoothImageField
            :booth-id="boothId"
            label="Frame PNG"
            hint="PNG lutsinar, dicetak di atas gambar"
            accept="image/png"
            :value="style.printOverlay ?? ''"
            :assets="assets"
            @update="setOrDelete('printOverlay', $event)"
            @changed="loadAssets"
          />
        </div>
      </div>
      <p v-else class="text-xs text-muted">Kemas kini app booth untuk muat naik gambar latar dan frame dari sini.</p>

      <!-- Save as "Tema saya" -->
      <form
        v-if="catalog.features?.includes('save_look')"
        class="rounded-xl border border-line bg-surface-2/30 p-3.5"
        @submit.prevent="saveLook"
      >
        <span class="label block">Simpan gaya event aktif sebagai tema</span>
        <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            v-model="lookName"
            aria-label="Simpan gaya event aktif sebagai tema"
            class="input min-h-10 min-w-0 flex-1"
            maxlength="60"
            placeholder="Contoh: Klien Ali"
            :disabled="!canSaveLook"
          />
          <button
            type="submit"
            class="btn min-h-10 shrink-0 justify-center px-4"
            :disabled="!canSaveLook || !lookName.trim()"
          >
            Simpan tema
          </button>
        </div>
        <p v-if="!canSaveLook" class="mt-2 text-xs text-muted">Pilih event aktif dan simpan semua perubahan dahulu.</p>
      </form>
    </fieldset>

    <!-- Pilihan tetamu -->
    <fieldset v-if="maxGuestThemes > 0 && guestOptions.length" class="mt-6 space-y-3 border-t border-line pt-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <legend class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
          <Users :size="14" class="shrink-0 text-accent" />
          <span>Pilihan tetamu</span>
        </legend>
        <span
          class="chip text-xs font-semibold"
          :class="guestLimitReached ? 'bg-accent text-accent-ink' : chosenGuestIds.length ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-muted'"
        >
          {{ chosenGuestIds.length }} / {{ maxGuestThemes }} dipilih
        </span>
      </div>
      <p class="text-xs text-muted">
        {{
          guestLimitReached
            ? "Had maksimum dipilih. Nyahpilih satu tema untuk tukar pilihan."
            : `Tetamu boleh pilih sehingga ${maxGuestThemes} reka bentuk tambahan selain tema utama event ini.`
        }}
      </p>

      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
        <button
          v-for="t in guestOptions"
          :key="t.id"
          type="button"
          class="relative min-h-10 overflow-hidden rounded-xl border text-left transition-all"
          :class="
            chosenGuestIds.includes(t.id)
              ? 'border-accent ring-2 ring-accent/40'
              : guestLimitReached
                ? 'cursor-not-allowed border-line opacity-45'
                : 'border-line hover:border-line-strong'
          "
          :disabled="guestLimitReached && !chosenGuestIds.includes(t.id)"
          :aria-pressed="chosenGuestIds.includes(t.id)"
          @click="toggleGuestTheme(t.id)"
        >
          <div class="flex h-14 flex-col items-center justify-center gap-1 px-2" :style="{ background: t.palette.background, color: t.palette.text }">
            <span class="truncate font-serif text-sm italic leading-none">{{ event.title || event.name || "Ali & Siti" }}</span>
            <span class="h-0.5 w-7 rounded" :style="{ background: t.palette.accent }" />
          </div>
          <div class="flex items-center gap-1.5 bg-surface px-2.5 py-1.5 text-xs">
            <span
              v-if="chosenGuestIds.includes(t.id)"
              class="flex size-4 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink"
            >
              <Check :size="11" class="shrink-0" />
            </span>
            <span class="min-w-0 flex-1 truncate font-medium text-fg">{{ t.name }}</span>
          </div>
        </button>
      </div>
    </fieldset>
  </template>
</template>
