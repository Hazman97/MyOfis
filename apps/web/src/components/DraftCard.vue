<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { CalendarClock, Check, Copy, ExternalLink, Hash, LoaderCircle, ShieldCheck, TriangleAlert, X } from "lucide-vue-next";
import { applyHashtags, formatScriptDraftBody, placementCheck, supportsFirstComment, validateNumbersInFactSheet, type ContentDraft, type ExplainerScript, type HashtagSet, type WebPost } from "@agent-office/shared";
import AgentAvatar from "./AgentAvatar.vue";
import ConfirmButton from "./ConfirmButton.vue";
import PostPreview from "./PostPreview.vue";
import StatusBadge from "./StatusBadge.vue";
import { useTiktokTargets } from "../socialTargets.ts";
import { api } from "../api/http.ts";
import { useOffice } from "../stores/office.ts";
import { fmtDateTime } from "../format.ts";
import { openInOpenCut } from "../opencut.ts";
import { RouterLink } from "vue-router";

/** One Marketing draft: edit it in place, approve (with or without edits) or reject with feedback, copy it out. */
const props = defineProps<{ draft: ContentDraft; projectName?: string }>();
const emit = defineEmits<{ decided: [draft: ContentDraft] }>();
const office = useOffice();

const body = ref(props.draft.body);
const feedback = ref("");
const mode = ref<"idle" | "reject">("idle");
const busy = ref(false);
const error = ref("");
const copied = ref(false);
const showOriginal = ref(false);

const agent = computed(() => office.agentById[props.draft.agent_id]);
const runOutcome = computed(() => (props.draft.run_id ? office.state.runs[props.draft.run_id]?.outcome ?? null : null));
const runStopped = computed(() =>
  runOutcome.value !== null && ["step_limit", "token_limit", "time_limit", "stuck", "cancelled"].includes(runOutcome.value),
);
const pending = computed(() => props.draft.status === "draft");
const isVideoScript = computed(() => props.draft.kind === "video_script");
// Task 074: editable scenes & caption for `video_script` drafts before approving
const scriptDraft = ref<ExplainerScript | null>(
  props.draft.meta?.script ? JSON.parse(JSON.stringify(props.draft.meta.script)) : null,
);
const scriptCaption = ref(props.draft.meta?.caption ?? "");
const scriptUnverifiedWarning = computed(() => {
  if (!isVideoScript.value || !scriptDraft.value) return "";
  const check = validateNumbersInFactSheet(scriptDraft.value);
  return check.ok ? "" : `Amaran: nombor belum ada dalam lembaran fakta (${check.unverifiedNumbers.join(", ")}). Awak masih boleh luluskan.`;
});
const scriptEdited = computed(() => {
  if (!isVideoScript.value || !scriptDraft.value) return false;
  return (
    JSON.stringify(scriptDraft.value) !== JSON.stringify(props.draft.meta?.script) ||
    scriptCaption.value.trim() !== (props.draft.meta?.caption ?? "").trim()
  );
});
// the owner may edit the title and (website posts) every post field before approving
const title = ref(props.draft.title);

// TikTok: which account it goes to (Settings → Social accounts); changeable until it is posted
const { targets: tiktokTargets } = useTiktokTargets();
const account = ref(props.draft.meta?.social_account ?? "");
const showAccount = computed(() => props.draft.platform === "tiktok" && props.draft.status !== "published" && props.draft.status !== "rejected" && tiktokTargets.value.length > 0);
async function changeAccount() {
  error.value = "";
  try {
    await api.setDraftAccount(props.draft.id, account.value || null);
  } catch (e) {
    error.value = (e as Error).message;
    account.value = props.draft.meta?.social_account ?? "";
  }
}
const post = reactive({
  post_type: props.draft.meta?.post_type ?? "",
  excerpt: props.draft.meta?.excerpt ?? "",
  tags: (props.draft.meta?.tags ?? []).join(", "),
  event_date: props.draft.meta?.event_date ?? "",
  event_time: props.draft.meta?.event_time ?? "",
  location: props.draft.meta?.location ?? "",
  cover_upload_id: props.draft.meta?.cover_upload_id ?? null,
  first_comment: props.draft.meta?.first_comment ?? "",
});
const canFirstComment = computed(() => supportsFirstComment(props.draft.platform, props.draft.meta?.placement));
const hashtagMenuOpen = ref(false);
const showPreview = ref(false);
const hashtagSets = ref<HashtagSet[]>([]);
const hashtagLoaded = ref(false);
const hashtagWarnings = ref<string[]>([]);

async function toggleHashtagMenu() {
  hashtagMenuOpen.value = !hashtagMenuOpen.value;
  if (hashtagMenuOpen.value && !hashtagLoaded.value) {
    hashtagLoaded.value = true;
    const r = await api.brief(props.draft.project_id).catch(() => null);
    const all = (r?.brief?.hashtag_sets ?? []) as HashtagSet[];
    hashtagSets.value = all.filter((s) => !s.platforms?.length || s.platforms.includes(props.draft.platform as never));
  }
}

function insertHashtagSet(set: HashtagSet) {
  const res = applyHashtags(body.value, set.tags, props.draft.platform);
  body.value = res.caption;
  hashtagWarnings.value = res.warnings;
  hashtagMenuOpen.value = false;
}
const coverBusy = ref(false);
const postEdits = computed<Partial<WebPost> | undefined>(() => {
  const m = props.draft.meta;
  if (!m) return undefined;
  if (isVideoScript.value && scriptDraft.value) {
    if (!scriptEdited.value) return undefined;
    return {
      script: scriptDraft.value,
      caption: scriptCaption.value.trim(),
      ...(scriptUnverifiedWarning.value ? { owner_override: scriptUnverifiedWarning.value.slice(0, 500) } : { owner_override: null }),
    };
  }
  const next: Partial<WebPost> = {
    post_type: post.post_type.trim(),
    excerpt: post.excerpt.trim(),
    tags: post.tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
    event_date: post.event_date,
    event_time: post.event_time,
    location: post.location.trim(),
    cover_upload_id: post.cover_upload_id,
    ...(canFirstComment.value ? { first_comment: post.first_comment.trim() } : {}),
  };
  const same = (Object.keys(next) as (keyof WebPost)[]).every((k) => JSON.stringify(next[k]) === JSON.stringify(m[k]));
  return same ? undefined : next;
});
const titleEdited = computed(() => title.value.trim() !== props.draft.title);
const edited = computed(() => body.value.trim() !== props.draft.original_body.trim() || titleEdited.value || !!postEdits.value);
async function changeCover(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  coverBusy.value = true;
  error.value = "";
  try {
    post.cover_upload_id = (await api.uploadImage(file)).id;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    coverBusy.value = false;
  }
}
const rows = computed(() => Math.min(18, Math.max(4, body.value.split("\n").length + 1)));

const PLATFORM: Record<string, string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  threads: "Threads",
  youtube: "YouTube",
  whatsapp: "WhatsApp",
  landing_page: "Landing page",
  website: "Website",
  general: "General",
};
const kindLabel = (k: string) => k.replace(/_/g, " ");

const checks = computed(() => {
  const c = props.draft.self_check;
  if (!c) return [];
  return [
    { ok: c.facts_match_brief, label: "facts from brief" },
    { ok: c.only_released_features, label: "released features only" },
    { ok: c.no_overclaims, label: "no overclaims" },
    { ok: c.tone_and_language_match, label: "tone + language" },
  ];
});

// Website posts (Publisher): approving publishes them; a failed publish can be retried
const isWebPost = computed(() => props.draft.kind === "web_post" && !!props.draft.meta);
const factSheet = computed(() => {
  const meta = props.draft.meta as Record<string, unknown> | null;
  const list = meta?.fact_sheet;
  return Array.isArray(list) ? (list as { claim: string; value: string; source_url?: string; verified?: boolean }[]) : [];
});
const placementProblems = computed(() =>
  placementCheck({
    platform: props.draft.platform,
    kind: props.draft.kind,
    title: title.value,
    body: body.value,
    meta: props.draft.meta,
  }),
);
const eventLine = computed(() => {
  const m = props.draft.meta;
  return m ? [m.event_date, m.event_time, m.location].filter(Boolean).join(" · ") : "";
});
// "Schedule…": approve now, post later (website posts and connected social accounts)
const canSchedule = computed(() => props.draft.can_publish ?? (props.draft.kind === "web_post" || ["facebook", "instagram", "threads", "tiktok"].includes(props.draft.platform)));
const scheduling = ref(false);
const pad = (n: number) => String(n).padStart(2, "0");
/** A Date as the value of <input type="datetime-local"> (the browser's own time zone). */
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const minWhen = localInput(new Date(Date.now() + 5 * 60_000));
const when = ref(localInput(new Date(Date.now() + 3600_000)));
const publishAt = () => (scheduling.value && when.value ? new Date(when.value).toISOString() : undefined);

async function setSchedule(at: string | null) {
  busy.value = true;
  error.value = "";
  try {
    emit("decided", (await api.scheduleDraft(props.draft.id, at)).draft);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function publishAgain() {
  busy.value = true;
  error.value = "";
  try {
    if (isVideoScript.value) {
      emit("decided", (await api.retryRenderDraft(props.draft.id)).draft);
    } else {
      emit("decided", (await api.publishDraft(props.draft.id)).draft);
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(body.value);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    error.value = "Could not copy: select the text and copy it by hand.";
  }
}

// a post that is already on the website: edit it there, or take it down
const editingLive = ref(false);
const editable = computed(() => pending.value || editingLive.value);
const isLive = computed(() => props.draft.kind === "web_post" && props.draft.status === "published");
function startLiveEdit() {
  title.value = props.draft.title;
  body.value = props.draft.body;
  const m = props.draft.meta;
  Object.assign(post, {
    post_type: m?.post_type ?? "",
    excerpt: m?.excerpt ?? "",
    tags: (m?.tags ?? []).join(", "),
    event_date: m?.event_date ?? "",
    event_time: m?.event_time ?? "",
    location: m?.location ?? "",
    cover_upload_id: m?.cover_upload_id ?? null,
  });
  editingLive.value = true;
}
async function liveAction(fn: () => Promise<{ draft: ContentDraft }>) {
  busy.value = true;
  error.value = "";
  try {
    emit("decided", (await fn()).draft);
    editingLive.value = false;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const saveLive = () =>
  liveAction(() =>
    api.updatePublished(props.draft.id, {
      title: titleEdited.value ? title.value.trim() : undefined,
      body: body.value.trim() !== props.draft.body.trim() ? body.value : undefined,
      meta: postEdits.value,
    }),
  );
const takeDown = () => liveAction(() => api.takeDownPost(props.draft.id));

async function decide(decision: "approve" | "reject") {
  busy.value = true;
  error.value = "";
  try {
    const fb = feedback.value.trim() || undefined;
    const approveBody =
      isVideoScript.value && scriptDraft.value && scriptEdited.value
        ? formatScriptDraftBody(scriptDraft.value, scriptCaption.value)
        : body.value.trim() !== props.draft.original_body.trim()
          ? body.value
          : undefined;
    const res = (await api.decideDraft(
      props.draft.id,
      decision === "approve"
        ? {
            decision,
            body: approveBody,
            title: titleEdited.value ? title.value.trim() : undefined,
            meta: postEdits.value,
            feedback: fb,
            publish_at: publishAt(),
          }
        : { decision, feedback: fb },
    )) as { draft: ContentDraft; revision_refused?: string | null };
    if (res.revision_refused) error.value = res.revision_refused;
    emit("decided", res.draft);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <article class="card overflow-hidden transition-all duration-200" :class="pending ? 'shadow-card' : 'opacity-85'">
    <header class="flex flex-wrap items-center gap-2 border-b border-line/60 bg-surface-2/30 px-4 py-3">
      <AgentAvatar :name="agent?.name ?? 'Marketing'" :slug="agent?.slug" :size="26" />
      <span class="chip border-accent/40 bg-accent/10 text-accent font-semibold text-[11px]">{{ PLATFORM[draft.platform] ?? draft.platform }}</span>
      <span class="chip capitalize text-[11px] text-muted">{{ kindLabel(draft.kind) }}</span>
      <RouterLink
        v-if="draft.meta?.repost_of"
        :to="`/drafts?id=${encodeURIComponent(draft.meta.repost_of)}`"
        class="chip border-accent/40 bg-accent-soft text-accent text-[11px] font-semibold hover:underline"
        :title="`Repost daripada draf asal ${draft.meta.repost_of}`"
      >
        Repost{{ draft.meta.repost_original_views ? ` · asal ${draft.meta.repost_original_views.toLocaleString()} views` : "" }}
      </RouterLink>
      <span v-if="projectName" class="text-xs font-medium text-muted">· {{ projectName }}</span>
      <StatusBadge v-if="runStopped" status="done" :outcome="runOutcome" />
      <span class="ml-auto font-mono text-[11px] text-faint">{{ fmtDateTime(draft.created_at) }}</span>
    </header>
    <div v-if="placementProblems.length" class="mx-4 mt-3 rounded-lg border border-signal/40 bg-signal-soft px-3 py-2 text-xs text-fg space-y-0.5" role="alert">
      <div class="font-semibold text-signal flex items-center gap-1.5">
        <TriangleAlert :size="13" /> Semakan placement ({{ draft.meta?.placement ?? draft.platform }})
      </div>
      <ul class="list-disc pl-4 space-y-0.5 text-muted">
        <li v-for="(p, idx) in placementProblems" :key="idx">{{ p }}</li>
      </ul>
    </div>
    <div v-if="showAccount" class="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-xs">
      <label :for="`da-${draft.id}`" class="font-medium text-muted flex items-center gap-1.5 shrink-0">
        <span class="size-1.5 rounded-full bg-accent" /> Posts to:
      </label>
      <select :id="`da-${draft.id}`" v-model="account" class="input h-8 py-1 text-xs w-auto min-w-48 bg-surface" @change="changeAccount">
        <option value="">{{ tiktokTargets.length === 1 ? `${tiktokTargets[0]!.label} (the only account)` : "Pick an account…" }}</option>
        <option v-for="t in tiktokTargets" :key="t.id" :value="t.id">{{ t.label }} · @{{ t.username }}</option>
      </select>
    </div>
    <div v-if="draft.platform === 'gmail' && draft.meta?.gmail_to" class="mx-4 mt-3 rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-xs space-y-0.5">
      <div><span class="font-semibold text-muted">Kepada:</span> <span class="font-mono text-fg">{{ draft.meta.gmail_to }}</span></div>
      <div v-if="draft.meta.gmail_subject"><span class="font-semibold text-muted">Subjek:</span> <span class="text-fg">{{ draft.meta.gmail_subject }}</span></div>
      <div class="text-[11px] text-faint">Meluluskan draf ini akan menghantar emel melalui Gmail; menolak akan memadam draf Gmail.</div>
    </div>
    <div v-if="editable" class="px-4 pt-3">
      <label :for="`dt-${draft.id}`" class="sr-only">Title</label>
      <input :id="`dt-${draft.id}`" v-model="title" class="input text-sm font-semibold" maxlength="200" />
    </div>
    <h3 v-else class="px-4 pt-3 font-semibold text-sm tracking-tight text-fg">{{ draft.title }}</h3>

    <!-- website post: every field can be changed before approving -->
    <div v-if="editable && isWebPost" class="grid gap-3 px-4 pt-3 sm:grid-cols-2">
      <div class="sm:col-span-2">
        <label class="label mb-1">Cover photo</label>
        <div v-if="post.cover_upload_id" class="group relative overflow-hidden rounded-lg border border-line bg-sunken">
          <img :src="api.uploadUrl(post.cover_upload_id)" alt="Cover photo" class="max-h-56 w-full object-cover" />
          <div class="absolute right-2.5 bottom-2.5 flex items-center gap-1.5">
            <label class="btn btn-sm h-7 cursor-pointer border-white/20 bg-black/60 px-2.5 py-0 text-xs text-white shadow-sm backdrop-blur-sm hover:bg-black/80" :class="coverBusy && 'opacity-60'">
              <input type="file" accept="image/jpeg,image/png,image/webp" class="hidden" :disabled="coverBusy" @change="changeCover" />
              {{ coverBusy ? "Uploading…" : "Change cover" }}
            </label>
            <button type="button" class="btn btn-sm h-7 border-white/20 bg-black/60 px-2.5 py-0 text-xs text-white shadow-sm backdrop-blur-sm hover:bg-black/80" @click="post.cover_upload_id = null">
              Remove cover
            </button>
          </div>
        </div>
        <div v-else class="flex flex-col items-center justify-center rounded-lg border border-dashed border-line p-5 text-center">
          <p class="text-xs text-muted mb-2">No cover photo</p>
          <label class="btn btn-sm cursor-pointer shadow-sm" :class="coverBusy && 'opacity-60'">
            <input type="file" accept="image/jpeg,image/png,image/webp" class="hidden" :disabled="coverBusy" @change="changeCover" />
            {{ coverBusy ? "Uploading…" : "Add cover" }}
          </label>
        </div>
      </div>
      <div class="sm:col-span-2">
        <label :for="`dx-${draft.id}`" class="label">Summary (on the post card)</label>
        <textarea :id="`dx-${draft.id}`" v-model="post.excerpt" rows="2" maxlength="400" class="input text-sm" />
      </div>
      <div>
        <label :for="`dp-${draft.id}`" class="label">Post type</label>
        <input :id="`dp-${draft.id}`" v-model="post.post_type" class="input text-sm" maxlength="40" />
      </div>
      <div>
        <label :for="`dg-${draft.id}`" class="label">Tags (comma separated)</label>
        <input :id="`dg-${draft.id}`" v-model="post.tags" class="input text-sm" />
      </div>
      <div>
        <label :for="`dd-${draft.id}`" class="label">Event date</label>
        <input :id="`dd-${draft.id}`" v-model="post.event_date" type="date" class="input text-sm" />
      </div>
      <div>
        <label :for="`dm-${draft.id}`" class="label">Event time</label>
        <input :id="`dm-${draft.id}`" v-model="post.event_time" type="time" class="input text-sm" />
      </div>
      <div class="sm:col-span-2">
        <label :for="`dl-${draft.id}`" class="label">Location</label>
        <input :id="`dl-${draft.id}`" v-model="post.location" class="input text-sm" maxlength="200" />
      </div>
      <p class="text-xs text-info sm:col-span-2">Approving publishes this post to the website.</p>
    </div>
    <div v-if="!isWebPost && draft.meta?.video_upload_id" class="px-4 pt-2.5 space-y-1.5">
      <video :src="api.uploadUrl(draft.meta.video_upload_id)" controls preload="metadata" playsinline class="max-h-96 w-auto max-w-full rounded-lg border border-line bg-black shadow-sm" aria-label="Video for this caption" />
      <div class="flex flex-wrap items-center gap-2">
        <span
          v-if="draft.meta?.render_mode"
          class="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
          :class="draft.meta.render_mode === 'static' ? 'bg-signal-soft text-signal' : 'bg-accent-soft text-accent'"
        >
          {{ draft.meta.render_mode === "static" ? "Tanpa animasi" : "Animasi penuh" }}
        </span>
        <span
          v-if="draft.meta?.has_voice === false"
          class="rounded-full bg-signal-soft px-2.5 py-0.5 text-[11px] font-medium text-signal"
          title="Video ini tiada suara latar. Sambung TTS di Tetapan → Integrasi → TTS, kemudian render semula."
        >
          Tanpa suara
        </span>
        <RouterLink :to="{ name: 'studio', params: { id: draft.meta.video_upload_id }, query: draft.status === 'draft' ? { draft: draft.id } : {} }" class="btn btn-sm btn-primary">Open in Video Studio</RouterLink>
        <a :href="api.uploadUrl(draft.meta.video_upload_id, true)" class="btn btn-sm" download>Download video</a>
        <button type="button" class="btn btn-sm" @click="openInOpenCut(draft.meta.video_upload_id, `${draft.title}.mp4`)">Edit in OpenCut</button>
      </div>
    </div>
    <div v-else-if="!isWebPost && (draft.meta?.images?.length ?? 0) > 1" class="px-4 pt-2.5 space-y-1.5">
      <div class="flex gap-2 overflow-x-auto snap-x snap-mandatory pb-1" aria-label="Carousel images">
        <div v-for="(imgId, idx) in draft.meta!.images" :key="imgId + idx" class="relative shrink-0 snap-start">
          <img :src="api.uploadUrl(imgId)" :alt="`Slide ${idx + 1}`" class="h-52 w-auto rounded-lg border border-line object-cover shadow-sm" />
          <span class="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-mono text-white">{{ idx + 1 }}/{{ draft.meta!.images.length }}</span>
        </div>
      </div>
    </div>
    <div v-else-if="!isWebPost && (draft.meta?.images?.[0] || draft.meta?.cover_upload_id)" class="px-4 pt-2.5">
      <img :src="api.uploadUrl((draft.meta?.images?.[0] || draft.meta?.cover_upload_id)!)" alt="Photo for this caption" class="max-h-52 w-auto max-w-full rounded-lg border border-line object-cover shadow-sm" />
    </div>
    <!-- Task 074: Video Script Scenes & Caption Editor (edit narration/on-screen/caption before rendering) -->
    <div v-if="isVideoScript && scriptDraft" class="mx-4 mt-3 space-y-2.5 rounded-lg border border-accent/30 bg-surface-2/30 p-3 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="font-semibold text-fg">Skrip Babak Infografik ({{ scriptDraft.scenes.length }} babak)</span>
        <span v-if="draft.meta?.pillar" class="chip text-[10px] font-mono">{{ draft.meta.pillar }}</span>
      </div>
      <div class="space-y-2">
        <div v-for="(sc, idx) in scriptDraft.scenes" :key="sc.id" class="rounded-md border border-line bg-surface p-2.5 space-y-1.5">
          <div class="flex items-center justify-between text-[11px] text-muted">
            <span class="font-semibold text-fg">Babak {{ idx + 1 }}</span>
            <span class="font-mono">{{ sc.visual.template }}</span>
          </div>
          <template v-if="pending">
            <label class="block text-[10px] text-muted">Teks / nombor atas skrin</label>
            <input v-model="sc.on_screen" class="input py-1 text-xs" maxlength="120" />
            <label class="block text-[10px] text-muted">Narasi suara</label>
            <textarea v-model="sc.narration" rows="2" class="input py-1 text-xs" maxlength="600" />
          </template>
          <template v-else>
            <p class="font-medium text-fg">Skrin: {{ sc.on_screen }}</p>
            <p class="text-muted">{{ sc.narration }}</p>
          </template>
        </div>
      </div>
      <div v-if="pending" class="space-y-1">
        <label class="block text-[10px] font-medium text-muted">Kapsyen TikTok</label>
        <textarea v-model="scriptCaption" rows="3" class="input py-1.5 text-xs" maxlength="2200" />
      </div>
      <p v-if="scriptUnverifiedWarning" class="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-500">
        <TriangleAlert :size="13" class="mt-0.5 shrink-0" />
        <span>{{ scriptUnverifiedWarning }}</span>
      </p>
    </div>
    <!-- Fact Sheet (Task 029: Lembaran Fakta) -->
    <div v-if="factSheet.length || draft.meta?.unverified" class="mx-4 mt-3 rounded-lg border border-line bg-surface-2/40 p-3 text-xs">
      <div class="flex items-center gap-1.5 font-semibold text-fg mb-2">
        <ShieldCheck :size="14" class="text-accent" />
        <span>Lembaran Fakta / Fact Sheet</span>
        <span v-if="draft.meta?.unverified" class="ml-auto chip text-[10px] px-1.5 py-0 border-amber-500/40 bg-amber-500/10 text-amber-500 font-semibold">
          Skrip tampalan (belum disahkan)
        </span>
        <span v-else class="ml-auto text-[11px] font-mono text-muted">{{ factSheet.filter((f) => f.verified).length }}/{{ factSheet.length }} disahkan</span>
      </div>
      <div v-if="factSheet.length" class="divide-y divide-line/60">
        <div v-for="(fact, idx) in factSheet" :key="idx" class="py-2 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
          <div class="space-y-0.5 min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-medium text-fg">{{ fact.claim }}</span>
              <span class="chip text-[10px] px-1.5 py-0 font-mono bg-accent/10 text-accent font-semibold">{{ fact.value }}</span>
            </div>
            <a
              v-if="fact.source_url"
              :href="fact.source_url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-[11px] text-muted hover:text-accent underline transition-colors truncate max-w-full"
            >
              <ExternalLink :size="11" class="shrink-0" />
              <span class="truncate">{{ fact.source_url }}</span>
            </a>
          </div>
          <span
            class="chip text-[10px] px-1.5 py-0 shrink-0 font-medium"
            :class="fact.verified ? 'border-line bg-surface text-accent' : 'border-amber-500/40 bg-amber-500/10 text-amber-500'"
          >
            {{ fact.verified ? "✓ Sah" : "? Belum" }}
          </span>
        </div>
      </div>
    </div>
    <div v-if="!editable && isWebPost && draft.meta" class="px-4 pt-2.5 space-y-2">
      <img v-if="draft.meta.cover_upload_id" :src="api.uploadUrl(draft.meta.cover_upload_id)" alt="Cover photo" class="max-h-56 w-full rounded-lg border border-line object-cover" />
      <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span class="chip">{{ draft.meta.post_type }}</span>
        <span v-if="eventLine" class="chip">{{ eventLine }}</span>
        <span v-for="t in draft.meta.tags" :key="t" class="chip text-muted">#{{ t }}</span>
      </div>
      <p v-if="draft.meta.excerpt" class="text-sm text-muted italic">{{ draft.meta.excerpt }}</p>
      <p v-if="pending" class="text-xs text-info">Approving publishes this post to the website.</p>
    </div>

    <div class="px-4 pt-2.5 space-y-2">
      <div v-if="editable" class="relative flex items-center justify-end gap-2">
        <button
          v-if="draft.platform !== 'gmail' && draft.platform !== 'website'"
          type="button"
          class="btn btn-sm min-h-7 text-xs gap-1"
          @click="showPreview = !showPreview"
        >
          {{ showPreview ? "Tutup pratonton" : "Pratonton" }}
        </button>
        <button type="button" class="btn btn-sm min-h-7 text-xs gap-1" @click="toggleHashtagMenu">
          <Hash :size="12" class="text-accent" /> Hashtag
        </button>
        <div
          v-if="hashtagMenuOpen"
          class="absolute right-0 top-8 z-20 w-60 rounded-xl border border-line bg-surface p-1.5 shadow-card space-y-1"
        >
          <button
            v-for="s in hashtagSets"
            :key="s.name"
            type="button"
            class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-surface-2"
            @click="insertHashtagSet(s)"
          >
            <span class="font-medium text-fg truncate">{{ s.name }}</span>
            <span class="font-mono text-[10px] text-muted">{{ s.tags.length }} tag</span>
          </button>
          <div v-if="!hashtagSets.length" class="px-2.5 py-2 text-[11px] text-muted">
            Tiada set hashtag untuk {{ PLATFORM[draft.platform] ?? draft.platform }}. Tambah di Projects → Brief.
          </div>
        </div>
      </div>
      <textarea
        v-if="editable"
        v-model="body"
        :rows="rows"
        class="input font-sans text-[14px] leading-relaxed bg-surface/50 border-line focus:bg-surface transition-colors shadow-inner"
        :aria-label="`Draft text: ${draft.title}`"
      />
      <div v-else class="card p-3.5 text-[14px] leading-relaxed whitespace-pre-wrap bg-surface-2/40 border-line text-muted">
        {{ draft.body }}
      </div>
      <p v-for="(w, wi) in hashtagWarnings" :key="wi" class="text-xs text-signal">{{ w }}</p>

      <div v-if="showPreview" class="pt-1">
        <PostPreview
          :draft="{ platform: draft.platform, kind: draft.kind, title, body, meta: draft.meta }"
          :media-url="draft.meta?.video_upload_id ? api.uploadUrl(draft.meta.video_upload_id) : draft.meta?.cover_upload_id ? api.uploadUrl(draft.meta.cover_upload_id) : draft.meta?.images?.[0] ? api.uploadUrl(draft.meta.images[0]) : null"
          :media-is-video="Boolean(draft.meta?.video_upload_id)"
        />
      </div>

      <!-- First comment field (Task 051, hidden for TikTok & Stories) -->
      <div v-if="canFirstComment" class="rounded-lg border border-line/70 bg-surface-2/30 p-2.5 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <label :for="`fc-${draft.id}`" class="text-[11px] font-semibold text-muted">Komen pertama (automatik melalui Zernio)</label>
          <span
            v-if="draft.meta?.first_comment_status"
            class="chip chip-sm text-[10px]"
            :class="draft.meta.first_comment_status.status === 'posted' ? 'bg-accent-soft text-accent' : draft.meta.first_comment_status.status === 'failed' ? 'bg-danger-soft text-danger' : 'text-muted'"
          >
            {{ draft.meta.first_comment_status.status === 'posted' ? 'Komen disiarkan' : draft.meta.first_comment_status.status === 'failed' ? `Gagal: ${draft.meta.first_comment_status.message ?? ''}` : 'Tidak disokong' }}
          </span>
        </div>
        <textarea
          v-if="editable"
          :id="`fc-${draft.id}`"
          v-model="post.first_comment"
          rows="2"
          maxlength="1000"
          class="input text-xs bg-surface"
          placeholder="Pilihan: pautan tempahan atau hashtag tambahan…"
        />
        <div v-else-if="draft.meta?.first_comment" class="text-xs text-fg whitespace-pre-wrap">{{ draft.meta.first_comment }}</div>
      </div>

      <p v-if="pending && draft.kind === 'style_guide'" class="mt-2 text-xs text-info flex items-center gap-1.5">
        Approving saves this as the project brief's style notes.
      </p>
      <p v-if="pending && edited" class="mt-2 text-xs text-review flex items-center gap-1.5">
        Edited. Your version is saved and Marketing learns from the change.
      </p>
    </div>

    <!-- Self checks -->
    <div v-if="checks.length" class="flex flex-wrap items-center gap-1.5 px-4 pt-3 text-[11px]">
      <ShieldCheck :size="13" class="text-faint shrink-0" />
      <span
        v-for="c in checks"
        :key="c.label"
        class="chip text-[10px] px-2 py-0.5 font-medium transition-colors"
        :class="c.ok ? 'border-line bg-surface text-muted' : 'border-red-500/40 bg-red-500/10 text-red-500 font-semibold'"
      >
        {{ c.ok ? "✓" : "✗" }} {{ c.label }}
      </span>
    </div>

    <!-- Warning notes in amber -->
    <p v-if="draft.self_check?.notes" class="mx-4 mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-500">
      <TriangleAlert :size="14" class="mt-0.5 shrink-0" />
      <span class="leading-relaxed">{{ draft.self_check.notes }}</span>
    </p>

    <!-- Decided feedback -->
    <div v-if="!pending" class="px-4 pt-3 text-xs text-muted space-y-1">
      <p v-if="draft.owner_feedback"><span class="font-medium text-fg">Your feedback:</span> {{ draft.owner_feedback }}</p>
      <button v-if="draft.status === 'edited'" class="mt-1 text-accent font-medium hover:underline inline-block" @click="showOriginal = !showOriginal">
        {{ showOriginal ? "Hide" : "Show" }} Marketing's original
      </button>
      <div v-if="showOriginal" class="mt-1.5 rounded-lg border border-dashed border-line bg-surface-2/30 p-3 text-muted whitespace-pre-wrap">
        {{ draft.original_body }}
      </div>
    </div>

    <!-- Pending feedback input -->
    <div v-if="pending" class="px-4 pt-3">
      <label class="label" :for="`fb-${draft.id}`">{{ mode === "reject" ? "What is wrong? (Marketing reads this next time)" : "Feedback · optional" }}</label>
      <input
        :id="`fb-${draft.id}`"
        v-model="feedback"
        class="input text-xs py-1.5"
        :placeholder="mode === 'reject' ? 'e.g. too salesy, price is wrong, use more Manglish' : 'e.g. love the hook, keep it this short'"
      />
    </div>

    <div v-if="!pending && draft.status !== 'rejected' && (draft.kind === 'web_post' || draft.published_url || draft.publish_error || draft.publish_at)" class="mx-4 mt-2 text-xs">
      <a
        v-if="draft.published_url?.startsWith('http')"
        :href="draft.published_url"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-1 font-medium text-accent hover:underline"
      >
        <span>{{ draft.kind === 'web_post' ? 'View it on the website' : `View it on ${PLATFORM[draft.platform] ?? draft.platform}` }}</span>
        <ExternalLink :size="12" />
      </a>
      <div v-else-if="draft.publish_error" class="flex flex-wrap items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-danger">
        <span class="min-w-0 flex-1">{{ isVideoScript ? "Render gagal" : "Not published" }}: {{ draft.publish_error }}</span>
        <button class="btn btn-sm" :disabled="busy" @click="publishAgain">
          <LoaderCircle v-if="busy" :size="13" class="motion-safe:animate-spin" />
          {{ isVideoScript ? "Cuba render semula" : "Publish again" }}
        </button>
      </div>
      <div v-else-if="draft.publish_at" class="flex flex-wrap items-center gap-2 rounded-md border border-info/30 bg-info-soft px-3 py-2 text-info">
        <CalendarClock :size="14" class="shrink-0" />
        <span class="min-w-0 flex-1">Scheduled for <strong>{{ fmtDateTime(draft.publish_at) }}</strong></span>
        <button class="btn btn-sm btn-ghost" :disabled="busy" @click="setSchedule(null)">Cancel schedule</button>
        <button class="btn btn-sm" :disabled="busy" @click="publishAgain">
          <LoaderCircle v-if="busy" :size="13" class="motion-safe:animate-spin" />
          Publish now
        </button>
      </div>
      <div v-else-if="draft.status !== 'published'" class="flex flex-wrap items-center gap-2 rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-signal">
        <span class="min-w-0 flex-1">Approved but not on the website yet.</span>
        <button class="btn btn-sm" :disabled="busy" @click="publishAgain">
          <LoaderCircle v-if="busy" :size="13" class="motion-safe:animate-spin" />
          Publish now
        </button>
      </div>
    </div>
    <p v-if="error" class="mx-4 mt-2 text-xs text-danger">{{ error }}</p>

    <!-- Footer -->
    <footer class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2/40 px-4 py-2.5">
      <button class="btn btn-sm" @click="copy">
        <component :is="copied ? Check : Copy" :size="13" /> {{ copied ? "Copied" : "Copy" }}
      </button>

      <template v-if="pending">
        <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
          <template v-if="mode === 'reject'">
            <button class="btn btn-sm btn-ghost" :disabled="busy" @click="mode = 'idle'">Back</button>
            <button class="btn btn-sm btn-danger" :disabled="busy" @click="decide('reject')"><X :size="13" /> Reject</button>
          </template>
          <template v-else>
            <button class="btn btn-sm btn-danger" :disabled="busy" @click="mode = 'reject'"><X :size="13" /> Reject…</button>
            <label v-if="scheduling" class="sr-only" :for="`when-${draft.id}`">Post at</label>
            <input v-if="scheduling" :id="`when-${draft.id}`" v-model="when" type="datetime-local" :min="minWhen" class="input py-1 text-xs w-auto" />
            <button v-if="canSchedule && !isVideoScript" class="btn btn-sm" :class="scheduling && 'btn-ghost'" :disabled="busy" :aria-pressed="scheduling" @click="scheduling = !scheduling">
              <CalendarClock :size="13" /> {{ scheduling ? "Post now instead" : "Schedule…" }}
            </button>
            <button class="btn btn-sm btn-primary shadow-sm" :disabled="busy || !body.trim() || (scheduling && !when)" @click="decide('approve')">
              <LoaderCircle v-if="busy" :size="13" class="motion-safe:animate-spin" />
              <Check v-else :size="13" /> {{ isVideoScript ? "Lulus → buat video" : scheduling ? "Approve & schedule" : edited ? "Approve my edit" : "Approve" }}
            </button>
          </template>
        </div>
      </template>

      <div v-else-if="isLive && editingLive" class="ml-auto flex items-center gap-2">
        <button class="btn btn-sm btn-ghost" :disabled="busy" @click="editingLive = false">Cancel</button>
        <button class="btn btn-sm btn-primary" :disabled="busy || !edited" @click="saveLive">
          <LoaderCircle v-if="busy" :size="13" class="motion-safe:animate-spin" /> Save to website
        </button>
      </div>
      <div v-else-if="isLive" class="ml-auto flex items-center gap-2">
        <ConfirmButton small confirm-label="Take it off the website?" @confirm="takeDown">Take down</ConfirmButton>
        <button class="btn btn-sm" :disabled="busy" @click="startLiveEdit">Edit live post</button>
      </div>
      <span v-else class="ml-auto inline-flex items-center gap-2 text-xs text-muted">
        <StatusBadge :status="draft.status" />
        <span v-if="draft.decided_at" class="font-mono text-[11px] text-faint">{{ fmtDateTime(draft.decided_at) }}</span>
      </span>
    </footer>
  </article>
</template>
