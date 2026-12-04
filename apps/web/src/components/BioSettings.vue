<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { Check, Copy, ExternalLink, GripVertical, LoaderCircle, Plus, QrCode, Trash2, Upload } from "lucide-vue-next";
import {
  BIO_LINK_KINDS,
  DEFAULT_BRAND_KIT,
  DESIGN_ICON_NAMES,
  encodeQrMatrix,
  renderBioPageHtml,
  type BioLinkKind,
  type Project,
} from "@agent-office/shared";
import { api } from "../api/http.ts";

const props = defineProps<{ project: Project }>();

interface EditableLink {
  id?: string;
  short_id?: string;
  label: string;
  url: string;
  icon: string;
  kind: BioLinkKind;
  price_text: string;
  image_upload_id: string | null;
  enabled: boolean;
}

const loading = ref(true);
const saving = ref(false);
const saved = ref(false);
const copied = ref(false);
const error = ref("");
const statsDays = ref<7 | 30>(30);
const publicUrl = ref("");
const theme = ref(DEFAULT_BRAND_KIT);

const form = reactive({
  slug: "",
  title: "",
  intro: "",
  avatar_upload_id: null as string | null,
  published: false,
  show_latest_posts: true,
  shorten_links: true,
});
const links = ref<EditableLink[]>([]);
const clicksByShort = reactive<Record<string, { clicks: number; unique: number }>>({});
const totalClicks = ref(0);
const totalUnique = ref(0);

const dragIdx = ref<number | null>(null);

const previewHtml = computed(() =>
  renderBioPageHtml({
    slug: form.slug || props.project.slug,
    title: form.title || props.project.name,
    intro: form.intro,
    avatarImgUrl: form.avatar_upload_id ? api.uploadUrl(form.avatar_upload_id) : null,
    theme: theme.value,
    links: links.value
      .filter((l) => l.enabled && l.label.trim())
      .map((l) => ({
        label: l.label,
        href: "#",
        icon: l.icon,
        kind: l.kind,
        price_text: l.price_text.trim() || null,
        imgUrl: l.image_upload_id ? api.uploadUrl(l.image_upload_id) : null,
      })),
    latestPosts: form.show_latest_posts ? [{ title: "Contoh pos terkini anda", platform: "tiktok", url: "#" }] : [],
  }),
);

async function loadStats() {
  const st = await api.linkStats(props.project.id, statsDays.value).catch(() => null);
  if (!st) return;
  totalClicks.value = st.total_clicks;
  totalUnique.value = st.total_unique;
  for (const k of Object.keys(clicksByShort)) delete clicksByShort[k];
  for (const row of st.by_link) {
    clicksByShort[row.id] = { clicks: row.clicks, unique: row.unique };
  }
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const res = await api.projectBio(props.project.id);
    form.slug = res.page.slug;
    form.title = res.page.title;
    form.intro = res.page.intro;
    form.avatar_upload_id = res.page.avatar_upload_id;
    form.published = res.page.published;
    form.show_latest_posts = res.page.show_latest_posts;
    form.shorten_links = res.page.shorten_links;
    theme.value = { ...DEFAULT_BRAND_KIT, colors: res.page.theme?.colors ?? DEFAULT_BRAND_KIT.colors };
    publicUrl.value = res.public_url;
    links.value = res.links.map((l) => ({
      id: l.id,
      short_id: l.short_id,
      label: l.label,
      url: l.url,
      icon: l.icon,
      kind: l.kind,
      price_text: l.price_text ?? "",
      image_upload_id: l.image_upload_id,
      enabled: l.enabled,
    }));
    await loadStats();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(load);

function addLink() {
  links.value.push({
    label: "",
    url: "https://",
    icon: "star",
    kind: "link",
    price_text: "",
    image_upload_id: null,
    enabled: true,
  });
}

function removeLink(idx: number) {
  links.value.splice(idx, 1);
}

function onDragStart(idx: number) {
  dragIdx.value = idx;
}

function onDrop(targetIdx: number) {
  const from = dragIdx.value;
  dragIdx.value = null;
  if (from === null || from === targetIdx) return;
  const [moved] = links.value.splice(from, 1);
  if (moved) links.value.splice(targetIdx, 0, moved);
}

async function uploadAvatar(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = "";
  if (!file) return;
  try {
    const up = await api.uploadImage(file);
    form.avatar_upload_id = up.id;
  } catch (err) {
    error.value = (err as Error).message;
  }
}

async function uploadLinkImg(idx: number, e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = "";
  if (!file) return;
  try {
    const up = await api.uploadImage(file);
    links.value[idx]!.image_upload_id = up.id;
  } catch (err) {
    error.value = (err as Error).message;
  }
}

async function save() {
  saving.value = true;
  saved.value = false;
  error.value = "";
  try {
    const res = await api.saveProjectBio(props.project.id, {
      slug: form.slug.trim().toLowerCase(),
      title: form.title.trim(),
      intro: form.intro.trim(),
      avatar_upload_id: form.avatar_upload_id,
      published: form.published,
      show_latest_posts: form.show_latest_posts,
      shorten_links: form.shorten_links,
      links: links.value.map((l, idx) => ({
        ...(l.id ? { id: l.id } : {}),
        label: l.label.trim(),
        url: l.url.trim(),
        icon: l.icon,
        kind: l.kind,
        price_text: l.price_text.trim() || null,
        image_upload_id: l.image_upload_id,
        sort: idx,
        enabled: l.enabled,
      })),
    });
    publicUrl.value = res.public_url;
    saved.value = true;
    await load();
    setTimeout(() => (saved.value = false), 2500);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}

async function copyUrl() {
  if (!publicUrl.value) return;
  await navigator.clipboard.writeText(publicUrl.value).catch(() => {});
  copied.value = true;
  setTimeout(() => (copied.value = false), 2000);
}

function downloadQrPng() {
  const url = publicUrl.value || `${window.location.origin}/l/${form.slug}`;
  const matrix = encodeQrMatrix(url);
  const quiet = 4;
  const scale = 12;
  const size = (matrix.length + quiet * 2) * scale;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#0f172a";
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r]![c]) {
        ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
    }
  }
  canvas.toBlob((blob) => {
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `qr-${form.slug || "bio"}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }, "image/png");
}

function switchDays(d: 7 | 30) {
  statsDays.value = d;
  void loadStats();
}
</script>

<template>
  <div v-if="loading" class="py-10 text-center text-xs text-muted">Memuatkan halaman Bio…</div>
  <div v-else class="space-y-5">
    <div v-if="error" class="rounded-xl border border-danger/30 bg-danger-soft p-3 text-xs text-danger" role="alert">
      {{ error }}
    </div>

    <!-- Public URL & Publish Bar -->
    <div class="rounded-xl border border-line bg-surface-2/40 p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <label class="inline-flex items-center gap-2 text-xs font-semibold text-fg cursor-pointer">
          <input v-model="form.published" type="checkbox" class="size-4 accent-accent rounded" />
          <span>Terbitkan halaman awam (/l/{{ form.slug }})</span>
        </label>
        <div class="flex items-center gap-1.5 text-xs">
          <span class="chip chip-sm font-mono">{{ totalClicks }} klik ({{ totalUnique }} unik)</span>
          <button type="button" class="btn btn-ghost btn-sm text-[11px]" :class="statsDays === 7 ? 'text-accent font-semibold' : ''" @click="switchDays(7)">7h</button>
          <button type="button" class="btn btn-ghost btn-sm text-[11px]" :class="statsDays === 30 ? 'text-accent font-semibold' : ''" @click="switchDays(30)">30h</button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input :value="publicUrl" readonly class="input h-9 flex-1 font-mono text-xs min-w-48" />
        <button type="button" class="btn btn-sm min-h-9 gap-1" @click="copyUrl">
          <Check v-if="copied" :size="13" class="text-accent" />
          <Copy v-else :size="13" />
          {{ copied ? "Disalin" : "Salin URL" }}
        </button>
        <button type="button" class="btn btn-sm min-h-9 gap-1" @click="downloadQrPng">
          <QrCode :size="13" /> QR PNG
        </button>
        <a v-if="form.published" :href="`/l/${form.slug}`" target="_blank" rel="noopener" class="btn btn-sm min-h-9 gap-1">
          <ExternalLink :size="13" /> Buka
        </a>
      </div>
    </div>

    <div class="grid gap-5 lg:grid-cols-[1fr_290px]">
      <!-- Editor column -->
      <div class="space-y-4">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="label text-xs" for="bio-slug">Slug awam</label>
            <input id="bio-slug" v-model="form.slug" class="input h-9 font-mono text-xs" pattern="[a-z0-9][a-z0-9\-]{1,48}[a-z0-9]" required />
          </div>
          <div>
            <label class="label text-xs" for="bio-title">Tajuk halaman</label>
            <input id="bio-title" v-model="form.title" class="input h-9 text-xs" maxlength="120" required />
          </div>
        </div>

        <div>
          <label class="label text-xs" for="bio-intro">Pengenalan ringkas</label>
          <textarea id="bio-intro" v-model="form.intro" rows="2" class="input text-xs" maxlength="400" placeholder="Kopi segar, tempahan & pautan rasmi kami." />
        </div>

        <div class="flex flex-wrap items-center gap-4 text-xs">
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input v-model="form.show_latest_posts" type="checkbox" class="size-3.5 accent-accent" />
            <span>Papar 6 pos terkini</span>
          </label>
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input v-model="form.shorten_links" type="checkbox" class="size-3.5 accent-accent" />
            <span>Pendekkan link dalam kapsyen (IG/FB/Threads/YT)</span>
          </label>
          <label class="btn btn-sm min-h-8 gap-1 cursor-pointer">
            <Upload :size="12" /> {{ form.avatar_upload_id ? "Tukar avatar" : "Muat naik avatar" }}
            <input type="file" accept="image/*" class="sr-only" @change="uploadAvatar" />
          </label>
        </div>

        <!-- Links list (drag-sortable) -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-semibold uppercase tracking-wide text-muted">Pautan Bio (seret untuk susun)</h3>
            <button type="button" class="btn btn-sm min-h-8 gap-1" @click="addLink">
              <Plus :size="13" /> Tambah pautan
            </button>
          </div>

          <div
            v-for="(l, idx) in links"
            :key="l.id ?? idx"
            draggable="true"
            class="rounded-xl border border-line bg-surface p-3 space-y-2.5"
            @dragstart="onDragStart(idx)"
            @dragover.prevent
            @drop="onDrop(idx)"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <GripVertical :size="14" class="text-muted cursor-grab" />
                <select v-model="l.kind" class="input h-7 text-xs w-28">
                  <option v-for="k in BIO_LINK_KINDS" :key="k" :value="k">{{ k }}</option>
                </select>
                <select v-model="l.icon" class="input h-7 text-xs w-28">
                  <option v-for="ic in DESIGN_ICON_NAMES" :key="ic" :value="ic">{{ ic }}</option>
                </select>
                <span v-if="l.short_id && clicksByShort[l.short_id]" class="chip chip-sm font-mono text-[10px] text-accent">
                  {{ clicksByShort[l.short_id]!.clicks }} klik
                </span>
              </div>
              <div class="flex items-center gap-2">
                <label class="inline-flex items-center gap-1 text-[11px] text-muted cursor-pointer">
                  <input v-model="l.enabled" type="checkbox" class="accent-accent" /> Aktif
                </label>
                <button type="button" class="btn btn-ghost btn-sm p-1 text-muted hover:text-danger" aria-label="Buang" @click="removeLink(idx)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>

            <div class="grid gap-2 sm:grid-cols-2">
              <input v-model="l.label" class="input h-8 text-xs" placeholder="Label (cth. Order WhatsApp)" maxlength="120" />
              <input v-model="l.url" class="input h-8 font-mono text-xs" placeholder="https://wa.me/60…" maxlength="2000" />
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <input v-model="l.price_text" class="input h-7 text-xs w-36" placeholder="Harga (pilihan, cth. RM 15)" maxlength="40" />
              <label class="btn btn-sm min-h-7 text-[11px] gap-1 cursor-pointer">
                <Upload :size="11" /> {{ l.image_upload_id ? "Gambar sedia" : "Gambar produk" }}
                <input type="file" accept="image/*" class="sr-only" @change="uploadLinkImg(idx, $event)" />
              </label>
            </div>
          </div>

          <div v-if="!links.length" class="rounded-xl border border-dashed border-line p-5 text-center text-xs text-muted">
            Belum ada pautan. Tekan <strong>Tambah pautan</strong> untuk masukkan produk, tempahan, atau WhatsApp.
          </div>
        </div>

        <div class="flex items-center gap-3 pt-1">
          <button type="button" class="btn btn-primary min-h-10 px-4 gap-1.5" :disabled="saving" @click="save">
            <LoaderCircle v-if="saving" :size="14" class="motion-safe:animate-spin" />
            <Check v-else-if="saved" :size="14" />
            <span>{{ saved ? "Disimpan" : "Simpan halaman Bio" }}</span>
          </button>
        </div>
      </div>

      <!-- Sandboxed live phone preview -->
      <div class="space-y-2">
        <div class="text-xs font-semibold uppercase tracking-wide text-muted">Pratonton telefon</div>
        <div class="rounded-3xl border-4 border-line bg-surface overflow-hidden shadow-card">
          <iframe
            title="Pratonton Bio"
            sandbox=""
            :srcdoc="previewHtml"
            class="w-full h-130 border-0"
          />
        </div>
      </div>
    </div>
  </div>
</template>
