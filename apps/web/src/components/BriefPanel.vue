<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { RouterLink } from "vue-router";
import { AlertTriangle, ExternalLink, Image, LoaderCircle, Plus, Sparkles, Trash2, Upload } from "lucide-vue-next";
import {
  BRAND_FONTS,
  BRAND_FONT_IDS,
  DEFAULT_BRAND_KIT,
  DESIGN_ICONS,
  DESIGN_ICON_NAMES,
  Platform,
  contrastRatio,
  type BrandHighlight,
  type BrandKit,
  type BrandStyle,
  type ContentLanguage,
  type FeatureNote,
  type Project,
  type ProjectBriefInput,
} from "@agent-office/shared";
import SidePanel from "./SidePanel.vue";
import PublishSettings from "./PublishSettings.vue";
import ProjectDocs from "./ProjectDocs.vue";
import ProjectLog from "./ProjectLog.vue";
import FacebookSettings from "./FacebookSettings.vue";
import SocialSettings from "./SocialSettings.vue";
import TikTokSettings from "./TikTokSettings.vue";
import BioSettings from "./BioSettings.vue";
import { api } from "../api/http.ts";
import { isOwner } from "../me.ts";
import { fmtDateTime } from "../format.ts";

/** Brief editor (projects/<slug>/brief.yaml) and the project's feature log. */
const props = defineProps<{ project: Project; tab?: "brief" | "brand" | "bio" | "features" }>();
const emit = defineEmits<{ close: [] }>();

const tab = ref<"brief" | "brand" | "bio" | "features" | "website" | "docs" | "log">(props.tab ?? "brief");
const loaded = ref(false);
const exists = ref(false);
const path = ref("");
const example = ref<ProjectBriefInput | null>(null);
const error = ref("");
const saved = ref(false);
const busy = ref(false);

const PLATFORMS = Platform.options.filter((p) => p !== "general");
const PLATFORM_LABEL: Record<string, string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  threads: "Threads",
  youtube: "YouTube",
  whatsapp: "WhatsApp",
  landing_page: "Landing page",
};
const LANGS: { value: ContentLanguage; label: string }[] = [
  { value: "manglish", label: "Manglish" },
  { value: "bahasa_melayu", label: "Bahasa Melayu" },
  { value: "english", label: "English" },
];

const form = reactive({
  project: "",
  one_liner: "",
  target: "",
  pain_point: "",
  pricing: "",
  location: "",
  call_to_action: "",
  facts: "",
  tone: "",
  platforms: [] as string[],
  languages: {} as Record<string, ContentLanguage>,
  do_not: "",
  good_examples: [] as string[],
  style_notes: "",
  brand: {
    colors: { ...DEFAULT_BRAND_KIT.colors },
    fonts: { ...DEFAULT_BRAND_KIT.fonts },
    logo_upload_id: null as string | null,
    style: DEFAULT_BRAND_KIT.style as BrandStyle,
    handle: "",
    highlights: [] as BrandHighlight[],
    video: {
      watermark: { ...DEFAULT_BRAND_KIT.video.watermark },
      intro: { ...DEFAULT_BRAND_KIT.video.intro },
      outro: { ...DEFAULT_BRAND_KIT.video.outro, text: DEFAULT_BRAND_KIT.video.outro.text ?? "" },
      explainer_theme: (DEFAULT_BRAND_KIT.video.explainer_theme ?? "clean") as "clean" | "glow" | "paper",
    },
  } as BrandKit,
  hashtag_sets: [] as { name: string; tagsText: string; platforms: ("facebook" | "instagram" | "threads" | "tiktok" | "youtube")[] }[],
  first_comment_template: "",
});
const ZERNIO_PLATS = ["tiktok", "instagram", "facebook", "threads", "youtube"] as const;
function toggleSetPlatform(setIdx: number, p: (typeof ZERNIO_PLATS)[number]) {
  const s = form.hashtag_sets[setIdx];
  if (!s) return;
  const i = s.platforms.indexOf(p);
  if (i >= 0) s.platforms.splice(i, 1);
  else s.platforms.push(p);
}
const brandLogoBusy = ref(false);
const brandContrast = computed(() => contrastRatio(form.brand.colors.text, form.brand.colors.background));
const BRAND_STYLES: BrandStyle[] = ["minimal", "bold", "soft", "playful"];

async function uploadBrandLogo(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  brandLogoBusy.value = true;
  error.value = "";
  try {
    const up = await api.uploadImage(file);
    form.brand.logo_upload_id = up.id;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    brandLogoBusy.value = false;
  }
}

function addHighlight() {
  if (form.brand.highlights.length >= 12) return;
  form.brand.highlights.push({ label: "Info", icon: "info" });
}

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

function fill(b: ProjectBriefInput) {
  Object.assign(form, {
    project: b.project ?? props.project.name,
    one_liner: b.one_liner ?? "",
    target: b.target ?? "",
    pain_point: b.pain_point ?? "",
    pricing: b.pricing ?? "",
    location: b.location ?? "",
    call_to_action: b.call_to_action ?? "",
    facts: (b.facts ?? []).join("\n"),
    tone: b.tone ?? "",
    platforms: [...(b.platforms ?? [])],
    languages: { ...(b.languages ?? {}) } as Record<string, ContentLanguage>,
    do_not: (b.do_not ?? []).join("\n"),
    good_examples: [...(b.good_examples ?? [])],
    style_notes: b.style_notes ?? "",
    brand: {
      colors: { ...DEFAULT_BRAND_KIT.colors, ...(b.brand?.colors ?? {}) },
      fonts: { ...DEFAULT_BRAND_KIT.fonts, ...(b.brand?.fonts ?? {}) },
      logo_upload_id: b.brand?.logo_upload_id ?? null,
      style: (b.brand?.style ?? DEFAULT_BRAND_KIT.style) as BrandStyle,
      handle: b.brand?.handle ?? "",
      highlights: (b.brand?.highlights ?? []).map((h) => ({ ...h })),
      video: {
        watermark: { ...DEFAULT_BRAND_KIT.video.watermark, ...(b.brand?.video?.watermark ?? {}) },
        intro: { ...DEFAULT_BRAND_KIT.video.intro, ...(b.brand?.video?.intro ?? {}) },
        outro: { ...DEFAULT_BRAND_KIT.video.outro, ...(b.brand?.video?.outro ?? {}), text: b.brand?.video?.outro?.text ?? "" },
        explainer_theme: (b.brand?.video?.explainer_theme ?? "clean") as "clean" | "glow" | "paper",
      },
    },
    hashtag_sets: (b.hashtag_sets ?? []).map((s) => ({
      name: s.name,
      tagsText: (s.tags ?? []).map((t) => `#${t}`).join(" "),
      platforms: [...(s.platforms ?? [])],
    })),
    first_comment_template: b.first_comment_template ?? "",
  });
}

onMounted(async () => {
  try {
    const r = await api.brief(props.project.id);
    exists.value = !!r.brief;
    path.value = r.path;
    example.value = r.example;
    fill(r.brief ?? { project: props.project.name });
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loaded.value = true;
  }
  void loadFeatures();
});

function togglePlatform(p: string) {
  const i = form.platforms.indexOf(p);
  if (i >= 0) form.platforms.splice(i, 1);
  else {
    form.platforms.push(p);
    form.languages[p] ??= "manglish";
  }
}

async function save() {
  error.value = "";
  saved.value = false;
  busy.value = true;
  try {
    const languages = Object.fromEntries(form.platforms.filter((p) => form.languages[p]).map((p) => [p, form.languages[p]!]));
    await api.saveBrief(props.project.id, {
      project: form.project.trim() || props.project.name,
      one_liner: form.one_liner.trim(),
      target: form.target.trim(),
      pain_point: form.pain_point.trim(),
      pricing: form.pricing.trim(),
      location: form.location.trim(),
      call_to_action: form.call_to_action.trim(),
      facts: lines(form.facts),
      tone: form.tone.trim(),
      platforms: form.platforms as ProjectBriefInput["platforms"],
      languages,
      do_not: lines(form.do_not),
      good_examples: form.good_examples.map((e) => e.trim()).filter(Boolean),
      style_notes: form.style_notes.trim(),
      brand: {
        colors: { ...form.brand.colors },
        fonts: { ...form.brand.fonts },
        logo_upload_id: form.brand.logo_upload_id,
        style: form.brand.style,
        handle: form.brand.handle.trim(),
        highlights: form.brand.highlights.filter((h) => h.label.trim()).map((h) => ({ label: h.label.trim(), icon: h.icon })),
        video: {
          watermark: {
            enabled: form.brand.video.watermark.enabled,
            position: form.brand.video.watermark.position,
            size_pct: Number(form.brand.video.watermark.size_pct) || 12,
            opacity: Number(form.brand.video.watermark.opacity) || 0.85,
            margin_pct: Number(form.brand.video.watermark.margin_pct) || 4,
          },
          intro: {
            enabled: form.brand.video.intro.enabled,
            seconds: Number(form.brand.video.intro.seconds) || 2,
          },
          outro: {
            enabled: form.brand.video.outro.enabled,
            seconds: Number(form.brand.video.outro.seconds) || 2.5,
            ...(form.brand.video.outro.text?.trim() ? { text: form.brand.video.outro.text.trim() } : {}),
          },
          explainer_theme: form.brand.video.explainer_theme,
        },
      },
      hashtag_sets: form.hashtag_sets
        .filter((s) => s.name.trim())
        .map((s) => ({
          name: s.name.trim(),
          tags: s.tagsText
            .split(/[\s,]+/)
            .map((t) => t.trim().replace(/^#/, ""))
            .filter(Boolean)
            .slice(0, 30),
          ...(s.platforms.length ? { platforms: s.platforms } : {}),
        })),
      first_comment_template: form.first_comment_template.trim(),
    });
    exists.value = true;
    saved.value = true;
    setTimeout(() => (saved.value = false), 2500);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

// ---- feature log
const features = ref<FeatureNote[]>([]);
const note = reactive({ title: "", user_facing_note: "" });
const noteError = ref("");
const noteBusy = ref(false);
const loadFeatures = async () => (features.value = (await api.features(props.project.id)).features);
async function addNote() {
  noteError.value = "";
  noteBusy.value = true;
  try {
    await api.addFeature(props.project.id, { title: note.title, user_facing_note: note.user_facing_note });
    note.title = "";
    note.user_facing_note = "";
    await loadFeatures();
  } catch (e) {
    noteError.value = (e as Error).message;
  } finally {
    noteBusy.value = false;
  }
}
const artifactUrl = (p: string) => `/api/${p}`;
const briefIsEmpty = computed(() => !form.one_liner && !form.target && !form.pricing && !form.good_examples.length);
</script>

<template>
  <SidePanel :title="project.name" sign="Project" wide @close="emit('close')">
    <div class="mb-5 flex rounded-xl border border-line bg-surface-2/60 p-1" role="tablist">
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'brief' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'brief'"
        @click="tab = 'brief'"
      >
        Brief
      </button>
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'brand' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'brand'"
        @click="tab = 'brand'"
      >
        Brand
      </button>
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'bio' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'bio'"
        @click="tab = 'bio'"
      >
        Bio
      </button>
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'features' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'features'"
        @click="tab = 'features'"
      >
        Feature log
        <span class="ml-1 font-mono text-[10px]" :class="tab === 'features' ? 'text-accent-ink/80' : 'text-faint'">({{ features.length }})</span>
      </button>
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'website' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'website'"
        @click="tab = 'website'"
      >
        Website
      </button>
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'docs' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'docs'"
        @click="tab = 'docs'"
      >
        Docs
      </button>
      <button
        role="tab"
        class="flex-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 text-center"
        :class="tab === 'log' ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-fg hover:bg-surface-2'"
        :aria-selected="tab === 'log'"
        @click="tab = 'log'"
      >
        Log
      </button>
    </div>

    <!-- PROJECT ASSISTANT: documents and the project log -->
    <ProjectDocs v-if="tab === 'docs'" :project="project" />
    <ProjectLog v-if="tab === 'log'" :project="project" />

    <!-- WEBSITE PUBLISHING (Publisher) -->
    <template v-if="tab === 'website'">
      <PublishSettings :project="project" />
      <FacebookSettings :project="project" class="mt-6" />
      <SocialSettings :project="project" class="mt-6" />
      <TikTokSettings :project="project" class="mt-6" />
    </template>

    <!-- BRIEF -->
    <form v-if="tab === 'brief' && loaded" id="brief-form" class="space-y-5" @submit.prevent="save">
      <p class="text-xs text-muted leading-relaxed">
        Everything Marketing knows about <span class="font-medium text-fg">{{ project.name }}</span>. It only states facts written here or in the feature log. Saved to <code class="text-[11px]">{{ path }}</code>.
      </p>

      <div v-if="!exists && briefIsEmpty && example" class="flex flex-wrap items-center gap-2 rounded-xl border border-info/30 bg-info-soft p-3 text-xs text-info">
        <Sparkles :size="15" class="shrink-0" />
        <span>New brief.</span>
        <button type="button" class="font-semibold underline hover:opacity-85" @click="fill({ ...example, project: project.name })">
          Start from the example (Sewa Kamera)
        </button>
      </div>

      <!-- Section: The product -->
      <fieldset class="card p-4 space-y-3.5 bg-surface/70 border-line">
        <legend class="sign text-[10px] tracking-wider text-accent px-1">The product</legend>
        <div><label class="label" for="b-name">Name</label><input id="b-name" v-model="form.project" class="input" /></div>
        <div>
          <label class="label" for="b-one">One line · what it is</label>
          <input id="b-one" v-model="form.one_liner" class="input" maxlength="300" placeholder="Sewa kamera vlog + flash + tripod untuk content creator dan event" />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <div><label class="label" for="b-target">Who it is for</label><textarea id="b-target" v-model="form.target" class="input min-h-16 text-xs" maxlength="500" /></div>
          <div><label class="label" for="b-pain">Their problem</label><textarea id="b-pain" v-model="form.pain_point" class="input min-h-16 text-xs" maxlength="500" /></div>
        </div>
      </fieldset>

      <!-- Section: Facts -->
      <fieldset class="card p-4 space-y-3.5 bg-surface/70 border-line">
        <legend class="sign text-[10px] tracking-wider text-accent px-1">Facts Marketing may use</legend>
        <div>
          <label class="label" for="b-price">Prices</label>
          <textarea id="b-price" v-model="form.pricing" class="input min-h-16 text-xs" maxlength="1000" placeholder="RM80 sehari, RM200 3 hari, deposit RM300" />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <div><label class="label" for="b-loc">Location</label><input id="b-loc" v-model="form.location" class="input" maxlength="300" placeholder="Shah Alam, pickup / COD Klang Valley" /></div>
          <div><label class="label" for="b-cta">Call to action</label><input id="b-cta" v-model="form.call_to_action" class="input" maxlength="300" placeholder="WhatsApp 012-345 6789" /></div>
        </div>
        <div>
          <label class="label" for="b-facts">Other facts · one per line</label>
          <textarea id="b-facts" v-model="form.facts" class="input min-h-20 text-xs font-mono" placeholder="Set lengkap: Sony ZV-E10 + flash + tripod&#10;Free memory card 64GB" />
        </div>
      </fieldset>

      <!-- Section: Voice -->
      <fieldset class="card p-4 space-y-3.5 bg-surface/70 border-line">
        <legend class="sign text-[10px] tracking-wider text-accent px-1">Voice</legend>
        <div>
          <label class="label" for="b-tone">Tone</label>
          <input id="b-tone" v-model="form.tone" class="input" maxlength="300" placeholder="santai, Manglish, mesra, tak overclaim" />
        </div>
        <div>
          <span class="label">Platforms and language</span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="p in PLATFORMS"
              :key="p"
              type="button"
              class="chip cursor-pointer px-3 py-1 text-xs font-medium transition-all active:scale-95"
              :class="form.platforms.includes(p) ? 'border-emerald-500/50 bg-accent text-accent-ink font-semibold shadow-sm' : 'border-line bg-surface text-muted hover:bg-surface-2 hover:text-fg'"
              :aria-pressed="form.platforms.includes(p)"
              @click="togglePlatform(p)"
            >
              {{ PLATFORM_LABEL[p] }}
            </button>
          </div>
          <div v-if="form.platforms.length" class="mt-3 grid gap-2.5 sm:grid-cols-2">
            <label v-for="p in form.platforms" :key="p" class="flex items-center gap-2 rounded-lg border border-line/60 bg-surface-2/40 px-3 py-1.5 text-xs">
              <span class="w-24 shrink-0 font-medium text-fg">{{ PLATFORM_LABEL[p] }}</span>
              <select v-model="form.languages[p]" class="input py-1 text-xs">
                <option v-for="l in LANGS" :key="l.value" :value="l.value">{{ l.label }}</option>
              </select>
            </label>
          </div>
        </div>
        <div>
          <label class="label" for="b-dont">Never say · one per line</label>
          <textarea id="b-dont" v-model="form.do_not" class="input min-h-16 text-xs font-mono" placeholder='guna "terbaik di Malaysia"&#10;janji benda yang tak boleh tunai' />
          <p class="mt-1 text-[11px] text-faint">Words in "quotes" are blocked word for word: Marketing cannot save a draft that contains them.</p>
        </div>
      </fieldset>

      <!-- Section: Style examples -->
      <fieldset class="card p-4 space-y-3.5 bg-surface/70 border-line">
        <legend class="sign text-[10px] tracking-wider text-accent px-1">Posts you like (style examples)</legend>
        <p class="text-xs text-muted leading-relaxed">
          Paste 3–10 posts whose style you want: your own best posts or ones you admire. Marketing learns the style (hooks, rhythm, emoji, CTA); it is blocked from copying their sentences.
        </p>
        <div v-for="(_, i) in form.good_examples" :key="i" class="flex items-start gap-2">
          <textarea
            v-model="form.good_examples[i]"
            class="input min-h-24 font-mono text-xs leading-relaxed bg-surface/50 focus:bg-surface transition-colors shadow-inner"
            :aria-label="`Example post ${i + 1}`"
          />
          <button type="button" class="btn btn-ghost btn-sm size-8 p-0 text-muted hover:text-danger transition-colors" aria-label="Remove example" title="Remove example" @click="form.good_examples.splice(i, 1)">
            <Trash2 :size="14" />
          </button>
        </div>
        <button type="button" class="btn btn-sm" :disabled="form.good_examples.length >= 20" @click="form.good_examples.push('')">
          <Plus :size="13" /> Add example post
        </button>
        <div class="pt-2 border-t border-line/60">
          <label class="label" for="b-style">Style notes</label>
          <textarea id="b-style" v-model="form.style_notes" class="input min-h-28 text-xs leading-relaxed font-mono" maxlength="6000" placeholder="Written by Marketing from the examples, or by you." />
          <p class="mt-1 text-[11px] text-faint">
            Let Marketing write these: give it a <b>Writing-style analysis</b> job (or ask in
            <RouterLink :to="{ path: '/chat', query: { agent: 'marketing' } }" class="text-accent hover:underline font-medium">Chat</RouterLink>). Approving that draft fills this box.
          </p>
        </div>
      </fieldset>

      <!-- Section: Hashtag sets & First comment template (Task 051) -->
      <fieldset class="card p-4 space-y-3.5 bg-surface/70 border-line">
        <legend class="sign text-[10px] tracking-wider text-accent px-1">Hashtag &amp; Komen Pertama</legend>
        <p class="text-xs text-muted leading-relaxed">
          Simpan set hashtag mengikut projek untuk dimasukkan dengan satu ketikan di Drafts &amp; Quick Post (maksimum 20 set, 30 tag setiap set).
        </p>

        <div v-for="(s, idx) in form.hashtag_sets" :key="idx" class="rounded-xl border border-line bg-surface p-3 space-y-2">
          <div class="flex items-center gap-2">
            <input v-model="s.name" class="input h-8 text-xs font-semibold flex-1" maxlength="40" placeholder="Nama set (cth. Utama, Promo)" />
            <button type="button" class="btn btn-ghost btn-sm size-8 p-0 text-muted hover:text-danger" aria-label="Buang set" @click="form.hashtag_sets.splice(idx, 1)">
              <Trash2 :size="13" />
            </button>
          </div>
          <textarea
            v-model="s.tagsText"
            rows="2"
            class="input font-mono text-xs"
            placeholder="#kopikl #fypmalaysia #kedaikopi (dipisahkan ruang atau koma)"
          />
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="zp in ZERNIO_PLATS"
              :key="zp"
              type="button"
              class="rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize transition-colors"
              :class="s.platforms.includes(zp) ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface-2/40 text-muted hover:text-fg'"
              @click="toggleSetPlatform(idx, zp)"
            >
              {{ zp }}
            </button>
            <span class="text-[10px] text-faint self-center ml-1">(kosong = semua platform)</span>
          </div>
        </div>

        <button
          type="button"
          class="btn btn-sm"
          :disabled="form.hashtag_sets.length >= 20"
          @click="form.hashtag_sets.push({ name: '', tagsText: '', platforms: [] })"
        >
          <Plus :size="13" /> Tambah set hashtag
        </button>

        <div class="pt-2 border-t border-line/60 space-y-1.5">
          <label class="label text-xs" for="b-fc-tpl">Templat komen pertama lalai (IG / FB / YouTube / Threads)</label>
          <input
            id="b-fc-tpl"
            v-model="form.first_comment_template"
            class="input h-9 text-xs font-mono"
            maxlength="1000"
            placeholder="Tempah di sini: {bio_link} {hashtags:Utama}"
          />
          <p class="text-[11px] text-faint">
            Pemegang tempat disokong: <code>{bio_link}</code>, <code>{short_link}</code>, <code>{hashtags:NamaSet}</code>. Tidak digunakan pada TikTok atau Story.
          </p>
        </div>
      </fieldset>
    </form>

    <!-- FEATURE LOG -->
    <div v-else-if="tab === 'features'" class="space-y-5">
      <p class="text-xs text-muted leading-relaxed">
        What changed for customers, newest first. Coder adds a note after one of its pull requests is merged and CI passes. Each note asks Tester for a screenshot and Marketing for announcement drafts.
      </p>

      <!-- release notes are the owner's (members get 403) -->
      <form v-if="isOwner" class="card space-y-3 p-4 bg-surface/70 border-line" @submit.prevent="addNote">
        <div class="sign text-[10px] tracking-wider text-accent">Add a note yourself</div>
        <input v-model="note.title" class="input" required minlength="3" maxlength="160" placeholder="Booking boleh pilih masa sendiri" aria-label="Title" />
        <textarea v-model="note.user_facing_note" class="input min-h-16 text-xs" required minlength="10" maxlength="2000" placeholder="Plain words for customers: what they can do now." aria-label="Note" />
        <div class="flex items-center gap-2">
          <p v-if="noteError" class="min-w-0 flex-1 truncate text-xs text-danger">{{ noteError }}</p>
          <button class="btn btn-primary btn-sm ml-auto shadow-sm" :disabled="noteBusy">
            <LoaderCircle v-if="noteBusy" :size="13" class="motion-safe:animate-spin" />
            Release note
          </button>
        </div>
      </form>

      <!-- Vertical Timeline -->
      <ol class="relative ml-3 space-y-5 border-l border-line pl-5">
        <li v-for="f in features" :key="f.id" class="relative group">
          <span class="absolute -left-6.75 top-1.5 size-3 rounded-full border-2 border-surface bg-accent shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
          <div class="card p-3.5 space-y-2">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <span class="font-semibold text-sm text-fg">{{ f.title }}</span>
              <span class="font-mono text-[11px] text-faint">{{ fmtDateTime(f.released_at) }}</span>
            </div>
            <p class="text-xs text-muted leading-relaxed">{{ f.user_facing_note }}</p>
            <div class="flex flex-wrap items-center gap-3 pt-1 border-t border-line/50 text-xs">
              <span v-if="f.announced" class="chip text-[10px] border-accent/40 bg-accent/10 text-accent font-medium">announced</span>
              <a v-if="f.source_pr_url" :href="f.source_pr_url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-accent hover:underline font-medium">
                <ExternalLink :size="12" /> Pull request
              </a>
              <a v-if="f.screenshot_path" :href="artifactUrl(f.screenshot_path)" target="_blank" class="inline-flex items-center gap-1 text-accent hover:underline font-medium">
                <Image :size="12" /> Screenshot
              </a>
            </div>
          </div>
        </li>
        <li v-if="!features.length" class="text-xs text-faint">No releases yet.</li>
      </ol>
    </div>

    <!-- Bio Tab (Task 049) -->
    <BioSettings v-if="tab === 'bio'" :project="project" />

    <!-- Brand Kit Tab (Task 040) -->
    <form v-if="tab === 'brand'" id="brand-form" class="space-y-5" @submit.prevent="save">
      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label class="label" for="bk-handle">Handle</label>
          <input id="bk-handle" v-model="form.brand.handle" class="input text-sm" maxlength="60" placeholder="@namajenama" />
        </div>
        <div>
          <label class="label" for="bk-style">Style</label>
          <select id="bk-style" v-model="form.brand.style" class="input text-sm">
            <option v-for="s in BRAND_STYLES" :key="s" :value="s">{{ s }}</option>
          </select>
        </div>
      </div>

      <!-- Colours -->
      <div class="space-y-2.5">
        <span class="label">Colours (hex)</span>
        <div class="grid gap-2.5 sm:grid-cols-5">
          <div v-for="k in (['primary', 'secondary', 'accent', 'background', 'text'] as const)" :key="k" class="space-y-1">
            <label :for="`bk-c-${k}`" class="block text-[11px] font-medium capitalize text-muted">{{ k }}</label>
            <div class="flex items-center gap-1.5">
              <input :id="`bk-c-${k}`" v-model="form.brand.colors[k]" type="color" class="h-9 w-9 cursor-pointer rounded border border-line bg-transparent p-0.5" />
              <input v-model="form.brand.colors[k]" class="input h-9 px-2 text-xs font-mono" maxlength="7" />
            </div>
          </div>
        </div>
        <div
          v-if="brandContrast < 4.5"
          class="flex items-start gap-2 rounded-lg border border-signal/40 bg-signal-soft p-2.5 text-xs text-fg"
          role="alert"
        >
          <AlertTriangle :size="14" class="mt-0.5 shrink-0 text-signal" />
          <span>Kontras teks pada latar belakang rendah ({{ brandContrast }}:1, bawah WCAG AA 4.5:1). Pilih warna teks lebih gelap atau latar lebih cerah.</span>
        </div>
      </div>

      <!-- Fonts + Live Sample -->
      <div class="space-y-2.5">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="label" for="bk-fh">Heading font</label>
            <select id="bk-fh" v-model="form.brand.fonts.heading" class="input text-sm">
              <option v-for="f in BRAND_FONT_IDS" :key="f" :value="f">{{ BRAND_FONTS[f].label }}</option>
            </select>
          </div>
          <div>
            <label class="label" for="bk-fb">Body font</label>
            <select id="bk-fb" v-model="form.brand.fonts.body" class="input text-sm">
              <option v-for="f in BRAND_FONT_IDS" :key="f" :value="f">{{ BRAND_FONTS[f].label }}</option>
            </select>
          </div>
        </div>
        <div
          class="rounded-xl border border-line p-4 space-y-1.5"
          :style="{ backgroundColor: form.brand.colors.background, color: form.brand.colors.text }"
        >
          <span class="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold" :style="{ backgroundColor: form.brand.colors.accent, color: form.brand.colors.secondary }">
            {{ form.brand.style.toUpperCase() }}
          </span>
          <div class="text-lg font-bold" :style="{ fontFamily: BRAND_FONTS[form.brand.fonts.heading].cssFamily }">
            Contoh Tajuk {{ form.project || project.name }}
          </div>
          <p class="text-xs opacity-85" :style="{ fontFamily: BRAND_FONTS[form.brand.fonts.body].cssFamily }">
            Teks isi menggunakan {{ BRAND_FONTS[form.brand.fonts.body].label }} · kontras {{ brandContrast }}:1
          </p>
        </div>
      </div>

      <!-- Logo -->
      <div class="space-y-2">
        <span class="label">Logo</span>
        <div class="flex flex-wrap items-center gap-3">
          <img v-if="form.brand.logo_upload_id" :src="api.uploadUrl(form.brand.logo_upload_id)" alt="Brand logo" class="h-12 w-12 rounded-lg border border-line object-contain bg-surface-2 p-1" />
          <label class="btn btn-sm min-h-9 cursor-pointer gap-1.5">
            <LoaderCircle v-if="brandLogoBusy" :size="14" class="animate-spin" />
            <Upload v-else :size="14" />
            <span>{{ form.brand.logo_upload_id ? "Tukar logo" : "Muat naik logo" }}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" @change="uploadBrandLogo" />
          </label>
          <button v-if="form.brand.logo_upload_id" type="button" class="btn btn-sm min-h-9 text-danger" @click="form.brand.logo_upload_id = null">Buang</button>
        </div>
      </div>

      <!-- Highlights (<= 12) -->
      <div class="space-y-2.5">
        <div class="flex items-center justify-between">
          <span class="label mb-0!">Highlights ({{ form.brand.highlights.length }}/12)</span>
          <button type="button" class="btn btn-sm min-h-8 gap-1" :disabled="form.brand.highlights.length >= 12" @click="addHighlight">
            <Plus :size="13" /> Tambah
          </button>
        </div>
        <div v-if="form.brand.highlights.length" class="space-y-2">
          <div v-for="(h, idx) in form.brand.highlights" :key="idx" class="flex items-center gap-2">
            <div
              class="h-9 w-9 rounded-full border-2 flex items-center justify-center shrink-0"
              :style="{ background: `linear-gradient(150deg, ${form.brand.colors.primary}, ${form.brand.colors.secondary})`, borderColor: form.brand.colors.accent }"
            >
              <svg class="h-4 w-4 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="DESIGN_ICONS[h.icon] ?? DESIGN_ICONS.star" />
            </div>
            <input v-model="h.label" class="input h-9 text-xs flex-1" maxlength="30" placeholder="Label (cth. Harga)" />
            <select v-model="h.icon" class="input h-9 text-xs w-32">
              <option v-for="ic in DESIGN_ICON_NAMES" :key="ic" :value="ic">{{ ic }}</option>
            </select>
            <button type="button" class="btn btn-sm h-9 text-danger" @click="form.brand.highlights.splice(idx, 1)">
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </div>

      <!-- Video (Watermark + Intro/Outro + Live Browser Preview, Task 052) -->
      <div class="rounded-xl border border-line bg-surface-2/25 p-4 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-xs font-semibold uppercase tracking-wide text-accent">Video</h3>
            <p class="text-[11px] text-muted">Logo watermark dan kad intro/outro ditambah secara automatik semasa compress HD.</p>
          </div>
        </div>

        <div class="grid gap-4 sm:grid-cols-[1fr_140px] items-start">
          <div class="space-y-3">
            <!-- Watermark -->
            <div class="space-y-2.5 rounded-lg border border-line bg-surface p-3">
              <label class="flex items-center gap-2 text-xs font-semibold text-fg cursor-pointer">
                <input v-model="form.brand.video.watermark.enabled" type="checkbox" class="size-4 accent-accent rounded" />
                <span>Letak watermark logo pada video</span>
              </label>
              <p v-if="form.brand.video.watermark.enabled && !form.brand.logo_upload_id" class="text-[11px] text-signal">
                Muat naik logo di atas dahulu. Jika tiada logo, watermark akan dilangkau tanpa gagal.
              </p>
              <div v-if="form.brand.video.watermark.enabled" class="space-y-2.5 pt-1">
                <div class="space-y-1">
                  <span class="text-[11px] font-medium text-muted">Penjuru (TikTok: atas kiri disyorkan; bawah kekal ≥ 12% dari tepi)</span>
                  <div class="grid grid-cols-4 gap-1.5">
                    <button
                      v-for="pos in ([{ id: 'tl', label: 'Atas Kiri' }, { id: 'tr', label: 'Atas Kanan' }, { id: 'bl', label: 'Bawah Kiri' }, { id: 'br', label: 'Bawah Kanan' }] as const)"
                      :key="pos.id"
                      type="button"
                      class="btn btn-sm min-h-8 text-[11px] px-1.5"
                      :class="form.brand.video.watermark.position === pos.id ? 'border-accent bg-accent text-accent-ink font-semibold' : ''"
                      @click="form.brand.video.watermark.position = pos.id"
                    >
                      {{ pos.label }}
                    </button>
                  </div>
                </div>
                <div class="grid grid-cols-3 gap-2">
                  <label class="space-y-1 text-[11px] text-muted">
                    <span>Saiz: {{ form.brand.video.watermark.size_pct }}%</span>
                    <input v-model.number="form.brand.video.watermark.size_pct" type="range" min="6" max="20" step="1" class="w-full accent-accent" />
                  </label>
                  <label class="space-y-1 text-[11px] text-muted">
                    <span>Kelegapan: {{ Math.round(form.brand.video.watermark.opacity * 100) }}%</span>
                    <input v-model.number="form.brand.video.watermark.opacity" type="range" min="0.3" max="1" step="0.05" class="w-full accent-accent" />
                  </label>
                  <label class="space-y-1 text-[11px] text-muted">
                    <span>Jarak tepi: {{ form.brand.video.watermark.margin_pct }}%</span>
                    <input v-model.number="form.brand.video.watermark.margin_pct" type="range" min="1" max="15" step="1" class="w-full accent-accent" />
                  </label>
                </div>
              </div>
            </div>

            <!-- Intro -->
            <div class="space-y-2 rounded-lg border border-line bg-surface p-3">
              <div class="flex items-center justify-between gap-2">
                <label class="flex items-center gap-2 text-xs font-semibold text-fg cursor-pointer">
                  <input v-model="form.brand.video.intro.enabled" type="checkbox" class="size-4 accent-accent rounded" />
                  <span>Kad intro jenama</span>
                </label>
                <div v-if="form.brand.video.intro.enabled" class="flex items-center gap-1.5 text-xs">
                  <input v-model.number="form.brand.video.intro.seconds" type="number" min="1" max="3" step="0.5" class="input h-8 w-16 text-xs text-center" />
                  <span class="text-muted">saat</span>
                </div>
              </div>
            </div>

            <!-- Outro -->
            <div class="space-y-2 rounded-lg border border-line bg-surface p-3">
              <div class="flex items-center justify-between gap-2">
                <label class="flex items-center gap-2 text-xs font-semibold text-fg cursor-pointer">
                  <input v-model="form.brand.video.outro.enabled" type="checkbox" class="size-4 accent-accent rounded" />
                  <span>Kad outro jenama</span>
                </label>
                <div v-if="form.brand.video.outro.enabled" class="flex items-center gap-1.5 text-xs">
                  <input v-model.number="form.brand.video.outro.seconds" type="number" min="1" max="4" step="0.5" class="input h-8 w-16 text-xs text-center" />
                  <span class="text-muted">saat</span>
                </div>
              </div>
              <input
                v-if="form.brand.video.outro.enabled"
                v-model="form.brand.video.outro.text"
                type="text"
                maxlength="60"
                class="input h-8 text-xs"
                placeholder="Teks outro (pilihan, ≤ 60 aksara, cth. Tempah di link bio)"
              />
            </div>

            <!-- Explainer default theme (Task 087 M1) -->
            <div class="space-y-1.5 rounded-lg border border-line bg-surface p-3">
              <label for="bk-explainer-theme" class="block text-xs font-semibold text-fg">Tema Video Infografik lalai</label>
              <select id="bk-explainer-theme" v-model="form.brand.video.explainer_theme" class="input h-8 text-xs">
                <option value="clean">Clean (gelap standard)</option>
                <option value="glow">Glow (gelap berzarah)</option>
                <option value="paper">Paper (kertas hangat &amp; serif)</option>
              </select>
            </div>
          </div>

          <!-- Live 9:16 browser preview -->
          <div class="mx-auto w-[132px] space-y-1.5">
            <div
              class="relative aspect-9/16 w-full overflow-hidden rounded-xl border border-line shadow-sm"
              :style="{ background: `linear-gradient(160deg, ${form.brand.colors.secondary} 0%, ${form.brand.colors.primary} 100%)` }"
            >
              <!-- Subtle TikTok bottom UI safe zone guide (12%) -->
              <div class="pointer-events-none absolute inset-x-0 bottom-0 h-[12%] border-t border-dashed border-white/30 bg-black/25 flex items-center justify-center">
                <span class="text-[8px] font-mono uppercase tracking-wider text-white/60">UI TikTok</span>
              </div>
              <!-- Watermark overlay preview -->
              <div
                v-if="form.brand.video.watermark.enabled"
                class="pointer-events-none absolute flex items-center justify-center rounded"
                :style="{
                  width: `${form.brand.video.watermark.size_pct}%`,
                  opacity: form.brand.video.watermark.opacity,
                  left: form.brand.video.watermark.position === 'tl' || form.brand.video.watermark.position === 'bl' ? `${form.brand.video.watermark.margin_pct}%` : undefined,
                  right: form.brand.video.watermark.position === 'tr' || form.brand.video.watermark.position === 'br' ? `${form.brand.video.watermark.margin_pct}%` : undefined,
                  top: form.brand.video.watermark.position === 'tl' || form.brand.video.watermark.position === 'tr' ? `${form.brand.video.watermark.margin_pct}%` : undefined,
                  bottom: form.brand.video.watermark.position === 'bl' || form.brand.video.watermark.position === 'br' ? `${Math.max(12, form.brand.video.watermark.margin_pct)}%` : undefined,
                }"
              >
                <img
                  v-if="form.brand.logo_upload_id"
                  :src="api.uploadUrl(form.brand.logo_upload_id)"
                  alt="Pratonton watermark"
                  class="w-full h-auto object-contain drop-shadow"
                />
                <span
                  v-else
                  class="w-full aspect-square rounded bg-white/90 text-[7px] font-bold text-slate-900 flex items-center justify-center shadow"
                >
                  LOGO
                </span>
              </div>
            </div>
            <div class="text-center text-[10px] text-muted">Pratonton 9:16</div>
          </div>
        </div>
      </div>
    </form>

    <template v-if="tab === 'brief' || tab === 'brand'" #footer>
      <p v-if="error" class="min-w-0 flex-1 truncate text-xs text-danger" :title="error">{{ error }}</p>
      <p v-else-if="saved" class="min-w-0 flex-1 text-xs font-semibold text-accent">Saved.</p>
      <button type="button" class="btn ml-auto" @click="emit('close')">Close</button>
      <button :form="tab === 'brand' ? 'brand-form' : 'brief-form'" class="btn btn-primary shadow-sm" :disabled="busy">
        <LoaderCircle v-if="busy" :size="14" class="motion-safe:animate-spin" />
        {{ tab === 'brand' ? 'Save brand' : 'Save brief' }}
      </button>
    </template>
  </SidePanel>
</template>
