<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  Aperture,
  Calendar,
  Camera,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  LoaderCircle,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Smartphone,
  TriangleAlert,
} from "lucide-vue-next";
import ConfirmButton from "../components/ConfirmButton.vue";
import PageHeader from "../components/PageHeader.vue";
import BoothActionsPanel from "../components/booth/BoothActionsPanel.vue";
import BoothList from "../components/booth/BoothList.vue";
import BoothLogs from "../components/booth/BoothLogs.vue";
import BoothPairingCard from "../components/booth/BoothPairingCard.vue";
import BoothPhotos from "../components/booth/BoothPhotos.vue";
import BoothSharePanel from "../components/booth/BoothSharePanel.vue";
import BoothStatusHero from "../components/booth/BoothStatusHero.vue";
import EventStyleForm from "../components/booth/EventStyleForm.vue";
import GuestLayoutPicker from "../components/booth/GuestLayoutPicker.vue";
import TemplateThumb from "../components/booth/TemplateThumb.vue";
import ThemePicker from "../components/booth/ThemePicker.vue";
import { ApiError, api, type BoothActionType, type BoothDetail, type BoothEvent, type BoothEventStyle, type BoothPhoto, type BoothSettings, type BoothSummary } from "../api/http.ts";

// ------------------------------------------------------------------ state

const booths = ref<BoothSummary[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<BoothDetail | null>(null);
const loading = ref(true);
const error = ref("");
const now = ref(Date.now());

/** The settings being edited; `baseRev` is the hub revision they were loaded from. */
const draft = ref<BoothSettings | null>(null);
const baseRev = ref(0);
const loadedJson = ref("");
const saving = ref(false);
const saveMsg = ref("");
const conflict = ref(false);
const editEventId = ref<string | null>(null);

const photos = ref<BoothPhoto[]>([]);
const morePhotos = ref(true);
const lightbox = ref<(BoothPhoto & { booth_name?: string }) | null>(null);

const codeQuery = ref("");
const codeBusy = ref(false);
const codeError = ref("");
const codeCopied = ref(false);

const renaming = ref(false);
const newName = ref("");

const pairing = ref<{ code: string; expires_at: string } | null>(null);
const pairedId = ref<string | null>(null);
const hubUrl = ref(location.origin);
const authMode = ref("local");
const copied = ref(false);

let poll: ReturnType<typeof setInterval> | undefined;
let clock: ReturnType<typeof setInterval> | undefined;

// ------------------------------------------------------------------ loading

async function loadList() {
  booths.value = (await api.booths()).booths;
  if (!selectedId.value && booths.value.length) selectedId.value = booths.value[0]!.id;
  if (selectedId.value && !booths.value.some((b) => b.id === selectedId.value)) selectedId.value = booths.value[0]?.id ?? null;
}

async function loadDetail() {
  if (!selectedId.value) {
    detail.value = null;
    return;
  }
  const d = await api.booth(selectedId.value);
  if (d.id !== selectedId.value) return;
  const newestPhoto = d.last_photo?.upload_id;
  detail.value = d;
  // Never overwrite unsaved edits; flag that the tablet moved on instead.
  if (!dirty.value) resetDraft();
  else if (d.rev !== baseRev.value) conflict.value = true;
  if (newestPhoto && newestPhoto !== photos.value[0]?.upload_id) await loadPhotos(true);
}

async function refresh() {
  try {
    await loadList();
    await loadDetail();
    error.value = "";
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

function resetDraft() {
  const s = detail.value?.settings ?? null;
  draft.value = s ? (JSON.parse(JSON.stringify(s)) as BoothSettings) : null;
  loadedJson.value = s ? JSON.stringify(s) : "";
  baseRev.value = detail.value?.rev ?? 0;
  conflict.value = false;
  if (draft.value && !draft.value.events.some((e) => e.id === editEventId.value)) editEventId.value = draft.value.activeEventId;
}

async function loadPhotos(reset = false) {
  if (!selectedId.value) return;
  const before = reset ? undefined : photos.value.at(-1)?.taken_at;
  const page = (await api.boothPhotos(selectedId.value, { before, limit: 24 })).photos;
  photos.value = reset ? page : [...photos.value, ...page];
  morePhotos.value = page.length === 24;
}

onMounted(async () => {
  await refresh();
  try {
    const s = await api.settings();
    hubUrl.value = s.public_base_url || location.origin;
    authMode.value = s.auth_mode;
  } catch {
    /* defaults are fine */
  }
  poll = setInterval(() => void refresh(), 5_000);
  clock = setInterval(() => (now.value = Date.now()), 1_000);
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  clearInterval(poll);
  clearInterval(clock);
  window.removeEventListener("keydown", onKey);
});

watch(selectedId, async () => {
  detail.value = null;
  draft.value = null;
  photos.value = [];
  saveMsg.value = "";
  renaming.value = false;
  await loadDetail();
  await loadPhotos(true);
});

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") lightbox.value = null;
}

async function searchPhotoByCode() {
  const q = codeQuery.value.trim();
  if (!q) return;
  codeBusy.value = true;
  codeError.value = "";
  try {
    const r = await api.boothPhotoByCode(q);
    codeCopied.value = false;
    lightbox.value = r.photo;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      codeError.value = "Kod tidak dijumpai. Semak semula dengan tetamu.";
    } else {
      codeError.value = e instanceof Error ? e.message : String(e);
    }
  } finally {
    codeBusy.value = false;
  }
}

async function copyShareCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    codeCopied.value = true;
    setTimeout(() => (codeCopied.value = false), 2_000);
  } catch {
    codeCopied.value = false;
  }
}

// ------------------------------------------------------------------ derived

/** "baru tadi", "3 min lalu", "2 jam lalu", "4 hari lalu" (the shared helper in format.ts is English). */
function ago(iso: string) {
  const s = Math.max(0, Math.round((now.value - Date.parse(iso)) / 1000));
  if (s < 45) return "baru tadi";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.round(h / 24)} hari lalu`;
}

const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== loadedJson.value);
const catalog = computed(() => detail.value?.catalog ?? { themes: [], templates: [] });
const editEvent = computed<BoothEvent | null>(() => draft.value?.events.find((e) => e.id === editEventId.value) ?? null);
/** The tablet sends its own filter list; this one is for older apps. */
const filters = computed(
  () =>
    catalog.value.filters ?? [
      { id: "original", name: "Asli" },
      { id: "bw", name: "Hitam Putih" },
      { id: "warm", name: "Hangat" },
      { id: "cool", name: "Sejuk" },
      { id: "vintage", name: "Vintaj" },
      { id: "bright", name: "Cerah" },
      { id: "glam", name: "Glam" },
      { id: "film", name: "Filem" },
    ],
);
const pinError = computed(() => (draft.value && !/^\d{4,8}$/.test(draft.value.adminPin) ? "PIN mesti 4 hingga 8 digit" : ""));

const ACTIONS: { type: BoothActionType; label: string; icon: unknown; confirm?: string }[] = [
  { type: "restart_camera", label: "Mula semula kamera", icon: Camera },
  { type: "check_printer", label: "Semak printer", icon: Printer },
  { type: "test_print", label: "Cetak ujian", icon: ImageIcon },
  { type: "sync_themes", label: "Kemas kini tema", icon: Palette },
  { type: "reset_media", label: "Roll baru (reset kaunter)", icon: RotateCcw, confirm: "Pasti roll baru?" },
];
const actionBusy = ref<string | null>(null);

// ------------------------------------------------------------------ actions

async function runAction(type: BoothActionType) {
  if (!selectedId.value) return;
  actionBusy.value = type;
  try {
    await api.boothAction(selectedId.value, type);
    await loadDetail();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    actionBusy.value = null;
  }
}

const reprintMsg = ref("");
watch(lightbox, () => (reprintMsg.value = ""));
/** The booth that took the photo prints it (a code search can find another booth's photo). */
async function reprint(p: BoothPhoto) {
  try {
    await api.boothAction(p.booth_id, "reprint", { eventId: p.event_id, sessionId: p.session_id });
    reprintMsg.value = "Dihantar ke booth";
    await loadDetail();
  } catch (e) {
    reprintMsg.value = e instanceof Error ? e.message : String(e);
  }
}

async function saveLook(name: string) {
  if (!selectedId.value) return;
  try {
    await api.boothAction(selectedId.value, "save_look", { name });
    saveMsg.value = `Tema "${name}" sedang disimpan di booth. Ia muncul dalam senarai tema sekejap lagi.`;
    await loadDetail();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}

async function save() {
  if (!selectedId.value || !draft.value || pinError.value) return;
  saving.value = true;
  saveMsg.value = "";
  const snapshotJson = JSON.stringify(draft.value);
  const snapshot = JSON.parse(snapshotJson) as BoothSettings;
  try {
    const r = await api.saveBoothSettings(selectedId.value, snapshot, baseRev.value);
    baseRev.value = r.rev;
    loadedJson.value = snapshotJson;
    saveMsg.value = detail.value?.online
      ? "Disimpan. Booth akan guna setting baru dalam ~15 saat (selepas sesi tetamu, jika ada)."
      : "Disimpan. Booth offline: setting akan dihantar bila ia online semula.";
    await loadDetail();
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) conflict.value = true;
    else saveMsg.value = e instanceof Error ? e.message : String(e);
  } finally {
    saving.value = false;
  }
}

function addEvent() {
  if (!draft.value || !editEvent.value) return;
  const copy = JSON.parse(JSON.stringify(editEvent.value)) as BoothEvent;
  const id = `event_${Date.now()}`;
  copy.id = id;
  copy.name = "Event baru";
  copy.sessionCount = 0;
  copy.printCount = 0;
  draft.value.events.push(copy);
  editEventId.value = id;
}

/** Only the draft changes: "Batal" brings the event back until it is saved. */
function removeEvent() {
  const d = draft.value;
  if (!d || d.events.length < 2 || !editEvent.value) return;
  d.events = d.events.filter((e) => e.id !== editEventId.value);
  if (!d.events.some((e) => e.id === d.activeEventId)) d.activeEventId = d.events[0]!.id;
  editEventId.value = d.activeEventId;
}

function updateEditStyle(next: BoothEventStyle | undefined) {
  if (!editEvent.value) return;
  if (next && Object.keys(next).length) editEvent.value.style = next;
  else delete editEvent.value.style;
}

function updateEditGuestThemes(ids: string[]) {
  if (!editEvent.value) return;
  editEvent.value.guestThemeIds = ids;
}

function setExtraShots(raw: string) {
  if (!editEvent.value) return;
  const n = Math.round(Number(raw));
  editEvent.value.extraShots = Math.min(catalog.value.maxExtraShots ?? 0, Math.max(0, Number.isFinite(n) ? n : 0));
}
const extraShotsHint = computed(() => {
  const extra = editEvent.value?.extraShots ?? 0;
  const shots = catalog.value.templates.find((t) => t.id === editEvent.value?.templateId)?.shots ?? 0;
  return extra && shots ? `Ambil ${shots + extra}, tetamu pilih ${shots} terbaik.` : "0 = semua gambar terus digunakan.";
});

async function rename() {
  if (!selectedId.value || !newName.value.trim()) return;
  await api.renameBooth(selectedId.value, newName.value.trim());
  renaming.value = false;
  await refresh();
}

async function remove() {
  if (!selectedId.value) return;
  await api.removeBooth(selectedId.value);
  selectedId.value = null;
  await refresh();
}

// ------------------------------------------------------------------ pairing

const secondsLeft = computed(() => (pairing.value ? Math.max(0, Math.round((Date.parse(pairing.value.expires_at) - now.value) / 1000)) : 0));
const countdown = computed(() => `${Math.floor(secondsLeft.value / 60)}:${String(secondsLeft.value % 60).padStart(2, "0")}`);
let pairPoll: ReturnType<typeof setInterval> | undefined;

async function startPairing() {
  pairedId.value = null;
  pairing.value = await api.boothPairingCode();
  copied.value = false;
  clearInterval(pairPoll);
  pairPoll = setInterval(async () => {
    if (!pairing.value || !secondsLeft.value) return clearInterval(pairPoll);
    const st = await api.boothPairingState(pairing.value.code).catch(() => null);
    if (st?.used && st.booth_id) {
      clearInterval(pairPoll);
      pairedId.value = st.booth_id;
      await loadList();
      selectedId.value = st.booth_id;
    }
  }, 2_000);
}
onBeforeUnmount(() => clearInterval(pairPoll));
const pairedName = computed(() => booths.value.find((b) => b.id === pairedId.value)?.name ?? "Booth");

async function copyUrl() {
  try {
    await navigator.clipboard.writeText(hubUrl.value);
    copied.value = true;
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <div class="min-w-0">
    <PageHeader sign="Work" title="Photobooth" description="Pantau booth di event dan ubah setting dari jauh. Booth tetap jalan walaupun internet putus.">
      <button class="btn btn-primary min-h-10" @click="startPairing">
        <KeyRound :size="15" class="shrink-0" /> Sambung booth
      </button>
    </PageHeader>

    <!-- Error banner -->
    <p v-if="error" class="mb-4 flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger-soft p-3.5 text-sm text-danger" role="alert">
      <TriangleAlert :size="16" class="mt-0.5 shrink-0" />
      <span class="min-w-0 break-words">{{ error }}</span>
    </p>

    <!-- Pairing card -->
    <BoothPairingCard
      v-if="pairing"
      :pairing="pairing"
      :paired-id="pairedId"
      :paired-name="pairedName"
      :seconds-left="secondsLeft"
      :countdown="countdown"
      :hub-url="hubUrl"
      :auth-mode="authMode"
      :copied="copied"
      @close="pairing = null"
      @copy-url="copyUrl"
      @regenerate="startPairing"
    />

    <!-- Empty state -->
    <div v-if="!loading && !booths.length && !pairing" class="card flex flex-col items-center justify-center border-dashed p-10 text-center">
      <div class="mb-3 flex size-14 items-center justify-center rounded-2xl bg-surface-2 text-faint">
        <Aperture :size="26" class="shrink-0" />
      </div>
      <p class="text-base font-semibold text-fg">Belum ada booth</p>
      <p class="mt-1 max-w-sm text-xs text-muted">
        Tekan <b class="text-fg">Sambung booth</b> dan masukkan kod pairing di tablet photobooth anda.
      </p>
      <button class="btn btn-primary mt-4 min-h-10" @click="startPairing">
        <KeyRound :size="14" class="shrink-0" /> Sambung booth
      </button>
    </div>

    <!-- Main 2-column layout (list + detail) -->
    <div v-else-if="loading || booths.length" class="grid grid-cols-1 gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <!-- Booth list (desktop left column, phone horizontal scroller) -->
      <BoothList
        :booths="booths"
        :selected-id="selectedId"
        :loading="loading"
        :ago="ago"
        @select="selectedId = $event"
      />

      <!-- Booth detail -->
      <div v-if="detail" class="min-w-0 space-y-5">
        <!-- Status hero -->
        <BoothStatusHero
          :detail="detail"
          :draft="draft"
          :renaming="renaming"
          :new-name="newName"
          :ago="ago"
          @start-rename="(renaming = true), (newName = detail.name)"
          @cancel-rename="renaming = false"
          @submit-rename="rename"
          @update:new-name="newName = $event"
        />

        <!-- Remote actions + timeline -->
        <BoothActionsPanel
          :actions="ACTIONS"
          :history="detail.actions"
          :action-busy="actionBusy"
          :online="detail.online"
          :ago="ago"
          @run="runAction"
        />

        <!-- Settings form -->
        <section v-if="draft" class="card p-4 sm:p-5" aria-labelledby="bt-settings">
          <div class="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
            <div>
              <div class="sign">Konfigurasi</div>
              <h3 id="bt-settings" class="mt-0.5 text-base font-semibold text-fg">Setting booth</h3>
            </div>
            <span class="chip font-mono text-[11px]">Revisi {{ baseRev }}</span>
          </div>

          <p v-if="conflict" class="mb-5 flex flex-wrap items-center gap-2.5 rounded-xl border border-signal/40 bg-signal-soft/40 p-3.5 text-xs text-signal" role="alert">
            <TriangleAlert :size="15" class="shrink-0" />
            <span class="min-w-0 flex-1">Setting di booth berubah sejak anda mula edit. Muat semula untuk lihat versi terkini (perubahan anda dibuang).</span>
            <button class="btn btn-sm min-h-10 shrink-0" @click="resetDraft">
              <RefreshCw :size="13" class="shrink-0" /> Muat semula
            </button>
          </p>

          <!-- Section 1: Event -->
          <fieldset class="space-y-4">
            <legend class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
              <Calendar :size="14" class="shrink-0 text-accent" />
              <span>Event</span>
            </legend>

            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label class="block min-w-0">
                <span class="label">Event aktif (yang tetamu nampak)</span>
                <select v-model="draft.activeEventId" class="input min-h-10 w-full">
                  <option v-for="e in draft.events" :key="e.id" :value="e.id">{{ e.name }}</option>
                </select>
              </label>
              <div class="flex min-w-0 flex-wrap items-end gap-2">
                <label class="min-w-44 flex-1">
                  <span class="label">Edit event</span>
                  <select v-model="editEventId" class="input min-h-10 w-full">
                    <option v-for="e in draft.events" :key="e.id" :value="e.id">
                      {{ e.name }}{{ e.id === draft.activeEventId ? " (aktif)" : "" }}
                    </option>
                  </select>
                </label>
                <div class="flex shrink-0 items-center gap-2">
                  <button type="button" class="btn min-h-10 shrink-0" @click="addEvent">
                    <Plus :size="14" class="shrink-0" /> Event baru
                  </button>
                  <ConfirmButton v-if="draft.events.length > 1" class="min-h-10 shrink-0" confirm-label="Pasti padam?" @confirm="removeEvent">Padam</ConfirmButton>
                </div>
              </div>
            </div>

            <div v-if="editEvent" class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label class="block min-w-0">
                <span class="label">Nama event (untuk operator)</span>
                <input v-model="editEvent.name" class="input min-h-10 w-full" maxlength="200" />
              </label>
              <label class="block min-w-0">
                <span class="label">Tajuk (atas cetakan)</span>
                <input v-model="editEvent.title" class="input min-h-10 w-full" maxlength="200" />
              </label>
              <label class="block min-w-0">
                <span class="label">Sub-tajuk</span>
                <input v-model="editEvent.subtitle" class="input min-h-10 w-full" maxlength="200" />
              </label>
              <label class="block min-w-0">
                <span class="label">Teks butang skrin utama</span>
                <input v-model="editEvent.welcomeText" class="input min-h-10 w-full" placeholder="Kosong = ikut bahasa tetamu" maxlength="200" />
              </label>
              <label class="block min-w-0">
                <span class="label">Hashtag</span>
                <input
                  :value="editEvent.hashtag ?? ''"
                  class="input min-h-10 w-full"
                  placeholder="#AliSiti2026"
                  maxlength="100"
                  @input="editEvent.hashtag = ($event.target as HTMLInputElement).value"
                />
              </label>
              <div class="flex min-w-0 items-center rounded-xl border border-line bg-surface-2/30 px-3">
                <label class="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 text-sm">
                  <span>Tunjuk tarikh</span>
                  <input
                    type="checkbox"
                    class="size-4 shrink-0 accent-accent"
                    :checked="editEvent.showDate ?? true"
                    @change="editEvent.showDate = ($event.target as HTMLInputElement).checked"
                  />
                </label>
              </div>
              <label v-if="editEvent.showDate ?? true" class="block min-w-0 md:col-span-2">
                <span class="label">Tarikh majlis</span>
                <input
                  :value="editEvent.eventDate ?? ''"
                  class="input min-h-10 w-full"
                  placeholder="Kosong = tarikh hari gambar diambil"
                  maxlength="100"
                  @input="editEvent.eventDate = ($event.target as HTMLInputElement).value"
                />
              </label>
            </div>
          </fieldset>

          <!-- Section 2: Tema -->
          <fieldset v-if="editEvent" class="mt-6 space-y-3 border-t border-line pt-6">
            <legend class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
              <Palette :size="14" class="shrink-0 text-accent" />
              <span>Tema</span>
            </legend>
            <ThemePicker
              :themes="catalog.themes"
              :selected-id="editEvent.themeId"
              :primary-color="editEvent.primaryColor"
              :text-color="editEvent.textColor"
              :preview-title="editEvent.title || editEvent.name"
              @update:selected-id="editEvent.themeId = $event"
              @update:primary-color="editEvent.primaryColor = $event"
              @update:text-color="editEvent.textColor = $event"
              :favorites="draft.favoriteThemes ?? []"
              @update:favorites="draft.favoriteThemes = $event"
            />
          </fieldset>

          <!-- Section 2b & 2c: Gaya nama + Pilihan tetamu -->
          <EventStyleForm
            v-if="editEvent"
            :event="editEvent"
            :catalog="catalog"
            :booth-id="detail.id"
            :can-save-look="!dirty && editEvent.id === draft.activeEventId"
            @save-look="saveLook"
            @update:style="updateEditStyle"
            @update:guest-theme-ids="updateEditGuestThemes"
          />

          <!-- Section 3: Template -->
          <fieldset v-if="editEvent" class="mt-6 space-y-3 border-t border-line pt-6">
            <legend class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
              <LayoutGrid :size="14" class="shrink-0 text-accent" />
              <span>Template</span>
            </legend>
            <div v-if="catalog.templates.length" class="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <button
                v-for="t in catalog.templates"
                :key="t.id"
                type="button"
                class="flex min-h-12 items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-sm transition-colors"
                :class="
                  editEvent.templateId === t.id
                    ? 'border-accent bg-accent-soft/35 font-semibold text-fg ring-1 ring-accent/30'
                    : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2/40'
                "
                :aria-pressed="editEvent.templateId === t.id"
                @click="editEvent.templateId = t.id"
              >
                <span v-if="t.slots?.length" class="flex h-14 w-12 shrink-0 items-center justify-center text-muted"><TemplateThumb :template="t" /></span>
                <span v-else class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
                  <LayoutGrid :size="15" class="shrink-0" :class="editEvent.templateId === t.id ? 'text-accent' : ''" />
                </span>
                <span class="min-w-0 flex-1 leading-snug text-fg">{{ t.name }}</span>
                <span class="chip shrink-0 text-[11px]">{{ t.shots }} gambar</span>
              </button>
            </div>
            <p v-else class="text-xs text-muted">Senarai template muncul selepas booth sync kali pertama.</p>
            <GuestLayoutPicker :event="editEvent" :catalog="catalog" @update:guest-template-ids="editEvent.guestTemplateIds = $event" />
          </fieldset>

          <!-- Section 4: Sesi -->
          <fieldset v-if="editEvent" class="mt-6 space-y-4 border-t border-line pt-6">
            <legend class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
              <SlidersHorizontal :size="14" class="shrink-0 text-accent" />
              <span>Sesi</span>
            </legend>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="block min-w-0">
                <span class="label">Kiraan detik (saat)</span>
                <input v-model.number="editEvent.countdownSeconds" type="number" min="1" max="10" class="input min-h-10 w-full" />
              </label>
              <label class="block min-w-0">
                <span class="label">Had ambil semula</span>
                <input v-model.number="editEvent.maxRetakes" type="number" min="0" max="5" class="input min-h-10 w-full" />
              </label>
              <label v-if="catalog.maxExtraShots" class="block min-w-0">
                <span class="label">Gambar tambahan untuk dipilih</span>
                <input
                  :value="editEvent.extraShots ?? 0"
                  type="number"
                  min="0"
                  :max="catalog.maxExtraShots"
                  class="input min-h-10 w-full"
                  @change="setExtraShots(($event.target as HTMLInputElement).value)"
                />
                <span class="mt-1 block text-xs text-muted">{{ extraShotsHint }}</span>
              </label>
              <label class="block min-w-0">
                <span class="label">Salinan cetak</span>
                <input v-model.number="editEvent.copies" type="number" min="1" max="5" class="input min-h-10 w-full" />
              </label>
              <label class="block min-w-0">
                <span class="label">Bahasa tetamu</span>
                <select v-model="editEvent.language" class="input min-h-10 w-full">
                  <option value="ms">Bahasa Melayu</option>
                  <option value="en">English</option>
                </select>
              </label>
              <label class="block min-w-0 sm:col-span-2 md:col-span-1">
                <span class="label">Filter asal</span>
                <select v-model="editEvent.defaultFilter" class="input min-h-10 w-full">
                  <option v-for="f in filters" :key="f.id" :value="f.id">{{ f.name }}</option>
                </select>
              </label>
            </div>
            <div class="grid grid-cols-1 gap-2 rounded-xl border border-line bg-surface-2/30 p-3 text-sm sm:grid-cols-3">
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="editEvent.printEnabled" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Cetak gambar</span>
              </label>
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="editEvent.soundEnabled" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Bunyi</span>
              </label>
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="editEvent.guestFilters" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Tetamu boleh pilih filter</span>
              </label>
            </div>
          </fieldset>

          <!-- Section 5: Printer & kertas -->
          <fieldset class="mt-6 space-y-4 border-t border-line pt-6">
            <legend class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
              <Printer :size="14" class="shrink-0 text-accent" />
              <span>Printer &amp; kertas</span>
            </legend>
            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label class="block min-w-0">
                <span class="label">Jenis printer</span>
                <select v-model="draft.printer.type" class="input min-h-10 w-full">
                  <option value="none">Tiada printer (simpan sahaja)</option>
                  <option value="ipp">Printer Wi-Fi (senyap)</option>
                  <option value="system">Dialog print Android</option>
                </select>
              </label>
              <label class="block min-w-0">
                <span class="label">Keping satu roll (0 = tak kira)</span>
                <input v-model.number="draft.printer.mediaCapacity" type="number" min="0" max="2000" class="input min-h-10 w-full" />
              </label>
              <label v-if="draft.printer.type === 'ipp'" class="block min-w-0">
                <span class="label">IP printer</span>
                <input v-model="draft.printer.host" class="input min-h-10 w-full font-mono" placeholder="192.168.1.50" />
              </label>
              <label v-if="draft.printer.type === 'ipp'" class="block min-w-0">
                <span class="label">Port</span>
                <input v-model.number="draft.printer.port" type="number" class="input min-h-10 w-full font-mono" />
              </label>
              <label v-if="draft.printer.type === 'ipp'" class="block min-w-0">
                <span class="label">Path</span>
                <input v-model="draft.printer.path" class="input min-h-10 w-full font-mono" placeholder="/ipp/print" />
              </label>
              <label v-if="draft.printer.type === 'ipp'" class="block min-w-0">
                <span class="label">Saiz kertas (kod media)</span>
                <input v-model="draft.printer.media" class="input min-h-10 w-full font-mono" placeholder="Kosong = ikut printer" />
              </label>
            </div>
          </fieldset>

          <!-- Section 6: Booth -->
          <fieldset class="mt-6 space-y-4 border-t border-line pt-6">
            <legend class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg">
              <Smartphone :size="14" class="shrink-0 text-accent" />
              <span>Booth</span>
            </legend>
            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label class="block min-w-0">
                <span class="label">Sumber kamera</span>
                <select v-model="draft.camera.source" class="input min-h-10 w-full">
                  <option value="device">Kamera tablet</option>
                  <option value="mock">Mock (ujian)</option>
                </select>
              </label>
              <label class="block min-w-0">
                <span class="label">Orientasi skrin</span>
                <select v-model="draft.orientation" class="input min-h-10 w-full">
                  <option value="landscape">Landskap</option>
                  <option value="portrait">Potret</option>
                </select>
              </label>
              <label class="block min-w-0">
                <span class="label">Skrin "Terima kasih" (saat)</span>
                <input v-model.number="draft.resultSeconds" type="number" min="3" max="60" class="input min-h-10 w-full" />
              </label>
              <label class="block min-w-0">
                <span class="label">PIN operator</span>
                <input v-model="draft.adminPin" inputmode="numeric" maxlength="8" class="input min-h-10 w-full font-mono" :aria-invalid="!!pinError" />
                <span v-if="pinError" class="mt-1 block text-xs text-danger">{{ pinError }}</span>
                <span v-else-if="draft.adminPin === '1234'" class="mt-1 block text-xs text-signal">Masih PIN asal 1234: tukar sebelum event.</span>
              </label>
              <label class="block min-w-0">
                <span class="label">URL katalog tema</span>
                <input v-model="draft.themeCatalogUrl" class="input min-h-10 w-full" placeholder="https://…/catalog.json" />
              </label>
            </div>
            <div class="grid grid-cols-1 gap-2 rounded-xl border border-line bg-surface-2/30 p-3 text-sm sm:grid-cols-2">
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="draft.kioskLock" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Kunci kiosk (tetamu tak boleh keluar app)</span>
              </label>
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="draft.camera.useFrontCamera" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Kamera depan</span>
              </label>
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="draft.camera.highResolution" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Resolusi tinggi</span>
              </label>
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="draft.camera.mirrorPreview" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Flip preview</span>
              </label>
              <label class="flex min-h-10 cursor-pointer items-center gap-2.5">
                <input v-model="draft.camera.mirrorOutput" type="checkbox" class="size-4 shrink-0 accent-accent" />
                <span>Flip cetakan</span>
              </label>
            </div>
          </fieldset>

          <!-- Sticky save bar (stays above phone bottom nav: bottom-16 lg:bottom-0) -->
          <div class="sticky bottom-16 z-20 -mx-4 mt-6 flex flex-wrap items-center gap-3 rounded-b-xl border-t border-line bg-surface/95 px-4 py-3 shadow-sm backdrop-blur sm:-mx-5 sm:px-5 lg:bottom-0">
            <span class="flex min-w-0 basis-full items-center gap-2 text-xs sm:basis-auto sm:flex-1" :class="dirty ? 'font-medium text-signal' : 'text-muted'">
              <span v-if="dirty" class="size-2 shrink-0 rounded-full bg-signal" />
              <span class="min-w-0 break-words">{{ dirty ? "Ada perubahan belum disimpan" : saveMsg || "Semua setting sama dengan booth" }}</span>
            </span>
            <button type="button" class="btn min-h-10 max-sm:flex-1" :disabled="!dirty || saving" @click="resetDraft">
              <RotateCcw :size="14" class="shrink-0" /> Batal
            </button>
            <button type="button" class="btn btn-primary min-h-10 max-sm:flex-2" :disabled="!dirty || saving || !!pinError || conflict" @click="save">
              <LoaderCircle v-if="saving" :size="14" class="shrink-0 animate-spin" />
              <Save v-else :size="14" class="shrink-0" />
              Simpan &amp; hantar ke booth
            </button>
          </div>
        </section>

        <!-- Never synced state -->
        <section v-else class="card flex items-center gap-3 p-5 text-sm text-muted">
          <Aperture :size="18" class="shrink-0 text-faint" />
          <span>Setting akan muncul selepas booth sync kali pertama.</span>
        </section>

        <!-- Errors and problem reports from the tablet -->
        <BoothLogs :booth-id="detail.id" :booth-name="detail.name" />

        <!-- How guests get their photo (QR download, WhatsApp) -->
        <BoothSharePanel />

        <!-- Photos + search + lightbox -->
        <BoothPhotos
          :photos="photos"
          :more-photos="morePhotos"
          :lightbox="lightbox"
          :code-query="codeQuery"
          :code-busy="codeBusy"
          :code-error="codeError"
          :code-copied="codeCopied"
          :ago="ago"
          :can-reprint="!!catalog.features?.includes('reprint') && !!detail.settings && detail.settings.printer.type !== 'none'"
          :reprint-msg="reprintMsg"
          @reprint="reprint"
          @update:code-query="codeQuery = $event"
          @clear-code-error="codeError = ''"
          @search-code="searchPhotoByCode"
          @open-lightbox="(codeCopied = false), (lightbox = $event)"
          @close-lightbox="lightbox = null"
          @copy-code="copyShareCode"
          @load-more="loadPhotos()"
        />

        <!-- Danger zone -->
        <section class="card flex flex-wrap items-center gap-3 border-danger/20 p-4">
          <p class="min-w-0 flex-1 text-xs text-muted">
            Buang booth ini dari MyOfis: token tablet terus tak sah dan semua thumbnail dipadam. Setting dalam tablet kekal.
          </p>
          <ConfirmButton small class="min-h-10 shrink-0" confirm-label="Pasti buang?" @confirm="remove">Buang booth</ConfirmButton>
        </section>
      </div>

      <!-- Detail loading skeleton -->
      <div v-else class="min-w-0 space-y-5" aria-label="Memuatkan maklumat booth">
        <div class="card animate-pulse p-5">
          <div class="flex items-start justify-between gap-4">
            <div class="space-y-3">
              <div class="h-7 w-28 rounded-full bg-surface-2" />
              <div class="h-6 w-48 rounded bg-surface-2" />
              <div class="h-3.5 w-36 rounded bg-surface-2" />
            </div>
            <div class="hidden h-24 w-48 rounded-xl bg-surface-2 md:block" />
          </div>
          <div class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <div v-for="i in 4" :key="i" class="h-24 rounded-xl bg-surface-2" />
          </div>
          <div class="mt-4 h-16 rounded-xl bg-surface-2" />
        </div>
        <div class="card animate-pulse p-5">
          <div class="h-4 w-36 rounded bg-surface-2" />
          <div class="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
            <div v-for="i in 5" :key="i" class="h-16 rounded-lg bg-surface-2" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
