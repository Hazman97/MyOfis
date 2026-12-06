<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { Archive, Film, GitBranch, Globe, LoaderCircle, Send, Volume2 } from "lucide-vue-next";
import ConfirmButton from "../components/ConfirmButton.vue";
import PageHeader from "../components/PageHeader.vue";
import McpServersCard from "../components/McpServersCard.vue";
import GoogleSettingsCard from "../components/GoogleSettingsCard.vue";
import WhatsAppCard from "../components/WhatsAppCard.vue";
import OffsiteBackupCard from "../components/OffsiteBackupCard.vue";
import SettingsTabs from "../components/SettingsTabs.vue";
import { api, type BackupInfo, type GiteaSettings, type TelegramSettings, type TtsSettings, type WebSearchProvider, type WebSearchSettings } from "../api/http.ts";
import { fmtBytes, fmtDateTime } from "../format.ts";

const gitea = ref<GiteaSettings | null>(null);
const telegram = ref<TelegramSettings | null>(null);
const tts = ref<TtsSettings | null>(null);
const assistant = ref<{ enabled: boolean; tokens: string[] } | null>(null);
const tg = reactive({ token: "", chat_id: "", enabled: true });
const tgMsg = ref("");
const tgError = ref("");
const form = reactive({ url: "", token: "" });
const ttsForm = reactive({ base_url: "", api_key: "", model: "", voice: "", speed: 1.0 });
const ttsMsg = ref("");
const ttsError = ref("");
const ttsTesting = ref(false);
const ttsAudioUrl = ref<string | null>(null);
// Voice dropdown: list from the TTS server (openai-edge-tts /v1/voices/all), Malay first. "Taip sendiri" keeps any id.
const CUSTOM_VOICE = "__custom__";
const ttsVoices = ref<{ name: string; language: string; gender: string }[]>([]);
const ttsVoicesError = ref("");
const ttsVoiceCustom = ref(false);
const voiceLabel = (v: { name: string; gender: string }) =>
  `${v.name.replace(/^[a-z]{2,3}-[A-Z]{2}-/, "").replace(/Neural$/, "")} (${v.gender === "Female" ? "perempuan" : v.gender === "Male" ? "lelaki" : v.gender || "?"}) · ${v.name}`;
const ttsVoiceGroups = computed(() => {
  const all = ttsVoices.value;
  const take = (label: string, pick: (v: { name: string; language: string }) => boolean) => ({ label, voices: all.filter(pick) });
  const groups = [
    take("Bahasa Melayu", (v) => v.language.startsWith("ms-")),
    take("Bahasa Indonesia (hampir sama)", (v) => v.language.startsWith("id-")),
    take("Pelbagai bahasa (Multilingual, cuba dengar dulu)", (v) => /Multilingual/i.test(v.name)),
    take("English", (v) => v.language.startsWith("en-") && !/Multilingual/i.test(v.name)),
  ];
  const used = new Set(groups.flatMap((g) => g.voices.map((v) => v.name)));
  groups.push(take("Bahasa lain", (v) => !used.has(v.name)));
  return groups.filter((g) => g.voices.length);
});
const ttsVoiceSelect = computed({
  get: () => (ttsVoiceCustom.value ? CUSTOM_VOICE : ttsForm.voice),
  set: (v: string) => {
    if (v === CUSTOM_VOICE) {
      ttsVoiceCustom.value = true;
      return;
    }
    ttsVoiceCustom.value = false;
    ttsForm.voice = v;
  },
});
async function loadTtsVoices() {
  ttsVoicesError.value = "";
  try {
    const r = await api.ttsVoices();
    ttsVoices.value = r.voices;
    ttsVoicesError.value = r.error ?? "";
  } catch (e) {
    ttsVoicesError.value = (e as Error).message;
  }
  // a saved voice that is not in the list (another TTS server, or typed by hand) stays editable
  if (ttsForm.voice && !ttsVoices.value.some((v) => v.name === ttsForm.voice)) ttsVoiceCustom.value = true;
}
const pubHdForm = reactive({
  enabled: false,
  max_mb: 500,
  max_minutes: 10,
  per_ip_hour: 3,
  per_ip_day: 6,
  daily_total: 30,
  max_queue: 5,
  max_files: 4,
  storage_cap_gb: 20,
  retention_hours: 24,
});
const pubHdStats = ref<{ today_count: number; active_count: number; storage_bytes: number; turnstile_configured: boolean } | null>(null);
const pubHdMsg = ref("");
const pubHdError = ref("");
const imgGenForm = reactive({ paused: false, max_per_day: 60 });
const imgGenToday = ref(0);
const imgGenStatus = ref<"ready" | "paused" | "not_installed">("not_installed");
const imgGenMsg = ref("");
const imgGenError = ref("");
const msg = ref("");
const error = ref("");

onMounted(async () => {
  const r = await api.integrations();
  gitea.value = r.gitea;
  form.url = gitea.value.url;
  telegram.value = r.telegram;
  tg.chat_id = r.telegram.chat_id;
  tg.enabled = r.telegram.enabled;
  if (r.tts) {
    tts.value = r.tts;
    ttsForm.base_url = r.tts.base_url;
    ttsForm.model = r.tts.model;
    ttsForm.voice = r.tts.voice;
    ttsForm.speed = r.tts.speed;
    if (r.tts.base_url) void loadTtsVoices();
  }
  fillWebSearch(r.web_search);
  assistant.value = r.assistant ?? null;
  await Promise.all([loadBackups(), loadPublicHd()]);
});

async function loadPublicHd() {
  try {
    const res = await api.publicHd();
    Object.assign(pubHdForm, res.public_hd);
    pubHdStats.value = res.stats;
  } catch {
    // non-fatal
  }
  try {
    const ig = await api.imageGen();
    Object.assign(imgGenForm, ig.image_gen);
    imgGenToday.value = ig.today_count;
    imgGenStatus.value = ig.comfy_status;
  } catch {
    // non-fatal
  }
}

async function saveImageGen() {
  imgGenError.value = imgGenMsg.value = "";
  try {
    const res = await api.saveImageGen({ ...imgGenForm });
    Object.assign(imgGenForm, res.image_gen);
    imgGenToday.value = res.today_count;
    imgGenStatus.value = res.comfy_status;
    imgGenMsg.value = "Saved.";
  } catch (e) {
    imgGenError.value = (e as Error).message;
  }
}

async function savePublicHd() {
  pubHdError.value = pubHdMsg.value = "";
  try {
    const res = await api.savePublicHd({ ...pubHdForm });
    Object.assign(pubHdForm, res.public_hd);
    pubHdStats.value = res.stats;
    pubHdMsg.value = "Saved.";
  } catch (e) {
    pubHdError.value = (e as Error).message;
  }
}

async function clearPublicHdNow() {
  pubHdError.value = pubHdMsg.value = "";
  try {
    const res = await api.clearPublicHd();
    pubHdStats.value = res.stats;
    pubHdMsg.value = `Padam selesai (${res.deleted_jobs} tugasan dibersihkan).`;
  } catch (e) {
    pubHdError.value = (e as Error).message;
  }
}

async function saveTts() {
  ttsError.value = ttsMsg.value = "";
  try {
    const res = await api.saveTts({
      base_url: ttsForm.base_url.trim(),
      model: ttsForm.model.trim(),
      voice: ttsForm.voice.trim(),
      speed: Number(ttsForm.speed) || 1.0,
      ...(ttsForm.api_key ? { api_key: ttsForm.api_key } : {}),
    });
    tts.value = res.tts;
    ttsForm.api_key = "";
    ttsMsg.value = "Saved.";
    void loadTtsVoices();
  } catch (e) {
    ttsError.value = (e as Error).message;
  }
}

async function clearTtsKey() {
  try {
    const res = await api.saveTts({ base_url: ttsForm.base_url.trim(), api_key: "" });
    tts.value = res.tts;
    ttsForm.api_key = "";
    ttsMsg.value = "Key removed.";
  } catch (e) {
    ttsError.value = (e as Error).message;
  }
}

async function testTts() {
  ttsError.value = ttsMsg.value = "";
  ttsAudioUrl.value = null;
  ttsTesting.value = true;
  try {
    const res = await api.testTts({ voice: ttsForm.voice.trim() });
    if (res.ok) {
      ttsMsg.value = `Suara berjaya diuji! (${res.bytes ?? 0} bait, ~${res.duration_estimate_s ?? 0}s).`;
      if (res.audio_base64) {
        const mime = res.content_type || "audio/mpeg";
        ttsAudioUrl.value = `data:${mime};base64,${res.audio_base64}`;
      }
    } else {
      ttsError.value = `Ujian gagal: ${res.error}`;
    }
  } catch (e) {
    ttsError.value = (e as Error).message;
  } finally {
    ttsTesting.value = false;
  }
}

async function saveTelegram() {
  tgError.value = tgMsg.value = "";
  try {
    telegram.value = (await api.saveTelegram({ ...(tg.token ? { token: tg.token } : {}), chat_id: tg.chat_id.trim(), enabled: tg.enabled })).telegram;
    tg.token = "";
    tgMsg.value = "Saved.";
  } catch (e) {
    tgError.value = (e as Error).message;
  }
}

async function clearTelegram() {
  telegram.value = (await api.saveTelegram({ token: "" })).telegram;
}

async function testTelegram() {
  tgError.value = tgMsg.value = "";
  const r = await api.testTelegram();
  if (r.ok) tgMsg.value = "Sent. Check Telegram.";
  else tgError.value = `Could not send: ${r.error}`;
}

async function save() {
  error.value = msg.value = "";
  try {
    // Empty token field = keep the stored one.
    gitea.value = (await api.saveGitea(form.token ? { url: form.url, token: form.token } : { url: form.url })).gitea;
    form.token = "";
    msg.value = "Saved.";
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function clearToken() {
  gitea.value = (await api.saveGitea({ url: form.url, token: "" })).gitea;
}

async function test() {
  error.value = msg.value = "";
  const r = await api.testGitea();
  if (r.ok) msg.value = `Connected as ${r.login ?? "unknown user"}.`;
  else error.value = `Connection failed: ${r.error}`;
}

// Web search for the Researcher: DuckDuckGo works with no setup; SearXNG and keys are fallbacks
const webSearch = ref<WebSearchSettings | null>(null);
const ws = reactive({ provider: "duckduckgo" as WebSearchProvider, searxng_url: "", key_provider: "tavily" as "tavily" | "brave", api_key: "" });
const wsMsg = ref("");
const wsError = ref("");
const PROVIDER_LABEL: Record<WebSearchProvider, string> = { duckduckgo: "DuckDuckGo", searxng: "SearXNG", tavily: "Tavily", brave: "Brave" };
function fillWebSearch(s: WebSearchSettings) {
  webSearch.value = s;
  ws.provider = s.provider;
  ws.searxng_url = s.searxng_url;
  ws.key_provider = s.key_provider ?? "tavily";
}
async function saveWebSearch() {
  wsError.value = wsMsg.value = "";
  try {
    const body = { provider: ws.provider, searxng_url: ws.searxng_url.trim(), key_provider: ws.key_provider, ...(ws.api_key ? { api_key: ws.api_key } : {}) };
    fillWebSearch((await api.saveWebSearch(body)).web_search);
    ws.api_key = "";
    wsMsg.value = "Saved.";
  } catch (e) {
    wsError.value = (e as Error).message;
  }
}
async function clearWebSearch() {
  fillWebSearch((await api.saveWebSearch({ provider: ws.provider === "tavily" || ws.provider === "brave" ? "duckduckgo" : ws.provider, api_key: "" })).web_search);
}
async function testWebSearch() {
  wsError.value = wsMsg.value = "";
  try {
    const r = await api.testWebSearch();
    if (r.ok) wsMsg.value = `Works via ${PROVIDER_LABEL[r.provider ?? "duckduckgo"]}: ${r.results?.length ?? 0} results (first: ${r.results?.[0]?.title ?? "none"}).`;
    else wsError.value = `Search failed: ${r.error}`;
  } catch (e) {
    wsError.value = (e as Error).message;
  }
}

// Nightly backups
const backups = ref<BackupInfo[]>([]);
const backupDir = ref("");
const backingUp = ref(false);
const backupError = ref("");
async function loadBackups() {
  const r = await api.backups();
  backups.value = r.backups;
  backupDir.value = r.dir;
}
async function backupNow() {
  backupError.value = "";
  backingUp.value = true;
  try {
    await api.backupNow();
    await loadBackups();
  } catch (e) {
    backupError.value = (e as Error).message;
  } finally {
    backingUp.value = false;
  }
}
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
</script>

<template>
  <div>
    <PageHeader sign="System" title="Settings" />
    <SettingsTabs />

    <div class="mt-5 grid max-w-4xl gap-4 lg:grid-cols-2">
      <form class="card space-y-4 p-5" @submit.prevent="save">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><GitBranch :size="18" /></span>
          <div>
            <h2 class="font-semibold">Gitea</h2>
            <p class="text-xs text-muted">{{ gitea?.has_token ? `Token stored ${gitea.token_hint}` : "Not connected" }}</p>
          </div>
        </div>
        <p class="text-sm text-muted">
          Coder uses this to clone, push branches and open pull requests. In Gitea go to Settings → Applications and create a token with repository read/write and
          issue access. It is encrypted here and only sent to runs that need it.
        </p>
        <div>
          <label class="label" for="gt-url">Gitea address</label>
          <input id="gt-url" v-model="form.url" type="url" class="input font-mono" placeholder="https://git.example.com" />
        </div>
        <div>
          <label class="label" for="gt-token">Access token</label>
          <input
            id="gt-token"
            v-model="form.token"
            type="password"
            autocomplete="off"
            class="input font-mono"
            :placeholder="gitea?.has_token ? 'Leave empty to keep the stored token' : 'Paste token'"
          />
        </div>
        <p v-if="msg" class="rounded-md bg-accent-soft px-3 py-2 text-sm text-accent">{{ msg }}</p>
        <p v-if="error" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ error }}</p>
        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
          <ConfirmButton v-if="gitea?.has_token" small confirm-label="Remove token?" @confirm="clearToken">Remove token</ConfirmButton>
          <button type="button" class="btn btn-sm ml-auto" :disabled="!gitea?.has_token" @click="test">Test connection</button>
          <button class="btn btn-primary btn-sm">Save</button>
        </div>
      </form>

      <form class="card space-y-4 p-5" @submit.prevent="saveTelegram">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-info-soft text-info"><Send :size="18" /></span>
          <div>
            <h2 class="font-semibold">Telegram</h2>
            <p class="text-xs text-muted">{{ telegram?.has_token ? `Bot token stored ${telegram.token_hint}${telegram.chat_id ? "" : " · chat id missing"}` : "Not connected" }}</p>
          </div>
        </div>
        <p class="text-sm text-muted">Approve or reject from your phone with one tap; get morning reports, failures and new drafts as messages. Only your chat is ever answered.</p>
        <ol class="list-decimal space-y-1 pl-5 text-xs text-muted">
          <li>In Telegram, message <b>@BotFather</b>, send <code>/newbot</code> and copy the token.</li>
          <li>Paste the token below and save.</li>
          <li>Send <code>/id</code> to your new bot. It replies with your chat id: paste that below and save again.</li>
        </ol>
        <div>
          <label class="label" for="tg-token">Bot token</label>
          <input id="tg-token" v-model="tg.token" type="password" autocomplete="off" class="input font-mono" :placeholder="telegram?.has_token ? 'Leave empty to keep the stored token' : '123456:ABC…'" />
        </div>
        <div>
          <label class="label" for="tg-chat">Your chat id</label>
          <input id="tg-chat" v-model="tg.chat_id" inputmode="numeric" class="input font-mono" placeholder="e.g. 123456789" />
        </div>
        <label class="flex items-center gap-2 text-sm"><input v-model="tg.enabled" type="checkbox" class="accent-accent" /> Send messages</label>
        <p v-if="tgMsg" class="rounded-md bg-accent-soft px-3 py-2 text-sm text-accent">{{ tgMsg }}</p>
        <p v-if="tgError" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ tgError }}</p>
        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
          <ConfirmButton v-if="telegram?.has_token" small confirm-label="Remove token?" @confirm="clearTelegram">Remove token</ConfirmButton>
          <button type="button" class="btn btn-sm ml-auto" :disabled="!telegram?.has_token || !telegram?.chat_id" @click="testTelegram">Send test</button>
          <button class="btn btn-primary btn-sm">Save</button>
        </div>
      </form>

      <form class="card space-y-4 p-5" @submit.prevent="saveWebSearch">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><Globe :size="18" /></span>
          <div>
            <h2 class="font-semibold">Web search</h2>
            <div class="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted">
              <span class="text-faint text-[10px] uppercase tracking-wider font-medium">Order:</span>
              <template v-for="(p, i) in (webSearch?.order ?? ['duckduckgo'])" :key="p">
                <span v-if="i > 0" class="text-faint text-[10px]">→</span>
                <span class="chip px-1.5 py-0 text-[10px] font-medium bg-surface-2/60 text-muted border-line/60">
                  {{ PROVIDER_LABEL[p] }}
                </span>
              </template>
            </div>
          </div>
        </div>
        <p class="text-sm text-muted">
          For Researcher (and any agent with <code>web_search</code>). DuckDuckGo works with no setup and no monthly limit; if it is busy or asks for a CAPTCHA, the hub tries your SearXNG, then a Tavily or Brave key if you add one. Reading a page (<code>web_fetch</code>) never needs any of this.
        </p>
        <div>
          <label class="label" for="ws-provider">Try first</label>
          <select id="ws-provider" v-model="ws.provider" class="input">
            <option value="duckduckgo">DuckDuckGo (free, no setup)</option>
            <option value="searxng">SearXNG (your own server)</option>
            <option value="tavily">Tavily (API key)</option>
            <option value="brave">Brave (API key)</option>
          </select>
        </div>

        <div class="space-y-3 pt-1 border-t border-line/60">
          <div class="sign text-[10px] text-faint tracking-wider">Fallbacks (optional)</div>
          <div>
            <label class="label" for="ws-searxng">SearXNG address (optional fallback)</label>
            <input id="ws-searxng" v-model="ws.searxng_url" type="url" class="input font-mono" placeholder="http://mintserver:8888" />
            <p class="mt-1 text-xs text-muted">Its settings.yml needs <code>json</code> in <code>search.formats</code>. See docs/searxng.md.</p>
          </div>
          <div>
            <div class="grid gap-2 sm:grid-cols-[9rem_1fr]">
              <div>
                <label class="label" for="ws-key-provider">API key for</label>
                <select id="ws-key-provider" v-model="ws.key_provider" class="input">
                  <option value="tavily">Tavily</option>
                  <option value="brave">Brave</option>
                </select>
              </div>
              <div>
                <label class="label" for="ws-key">API key (optional)</label>
                <input
                  id="ws-key"
                  v-model="ws.api_key"
                  type="password"
                  autocomplete="off"
                  class="input font-mono"
                  :placeholder="webSearch?.has_key ? `${webSearch.key_provider} key stored ${webSearch.key_hint}: leave empty to keep` : 'Paste API key'"
                />
              </div>
            </div>
            <p class="mt-1.5 text-xs text-muted">
              {{ ws.key_provider === 'tavily' ? 'Tavily: app.tavily.com (1,000 free searches a month, no card).' : 'Brave: api-dashboard.search.brave.com (needs a card).' }}
            </p>
          </div>
        </div>

        <p v-if="wsMsg" class="rounded-md bg-accent-soft px-3 py-2 text-sm text-accent">{{ wsMsg }}</p>
        <p v-if="wsError" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ wsError }}</p>
        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
          <ConfirmButton v-if="webSearch?.has_key" small confirm-label="Remove key?" @confirm="clearWebSearch">Remove key</ConfirmButton>
          <button type="button" class="btn btn-sm ml-auto" @click="testWebSearch">Test search</button>
          <button class="btn btn-primary btn-sm">Save</button>
        </div>
      </form>

      <form class="card space-y-4 p-5" @submit.prevent="saveTts">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><Volume2 :size="18" /></span>
          <div>
            <h2 class="font-semibold">Text-to-Speech (TTS)</h2>
            <p class="text-xs text-muted">{{ tts?.has_key ? `Key stored ${tts.key_hint} · ${tts.base_url || 'default'}` : (tts?.base_url ? tts.base_url : "Not configured") }}</p>
          </div>
        </div>
        <p class="text-sm text-muted">
          Used by Cikgu Tech (<code>explainer_render</code>) for Malay tech explainer voice-overs. Supports OpenAI-compatible speech endpoints (e.g. CanopyAI TTS on GPU 3). The key is encrypted on the hub and never sent to browsers.
        </p>
        <div>
          <label class="label" for="tts-url">Endpoint base URL</label>
          <input id="tts-url" v-model="ttsForm.base_url" type="url" class="input font-mono" placeholder="https://canopy-ai.example.com" />
        </div>
        <div>
          <label class="label" for="tts-key">API key</label>
          <input
            id="tts-key"
            v-model="ttsForm.api_key"
            type="password"
            autocomplete="off"
            class="input font-mono"
            :placeholder="tts?.has_key ? `Key stored ${tts.key_hint}: leave empty to keep` : 'Bearer key (optional)'"
          />
        </div>
        <div class="grid gap-3 sm:grid-cols-3">
          <div>
            <label class="label" for="tts-model">Model (optional)</label>
            <input id="tts-model" v-model="ttsForm.model" class="input font-mono" placeholder="optional model" />
          </div>
          <div>
            <label class="label" for="tts-voice">Voice ID (optional)</label>
            <select id="tts-voice" v-model="ttsVoiceSelect" class="input">
              <option v-if="!ttsForm.voice && !ttsVoiceCustom" value="">Pilih suara…</option>
              <optgroup v-for="g in ttsVoiceGroups" :key="g.label" :label="g.label">
                <option v-for="v in g.voices" :key="v.name" :value="v.name">{{ voiceLabel(v) }}</option>
              </optgroup>
              <option :value="CUSTOM_VOICE">Taip sendiri…</option>
            </select>
            <input
              v-if="ttsVoiceCustom"
              v-model="ttsForm.voice"
              class="input font-mono mt-1"
              placeholder="contoh: ms-MY-YasminNeural"
              aria-label="Voice ID sendiri"
            />
            <p v-if="ttsVoicesError" class="mt-1 text-[11px] text-muted">Senarai suara tidak dapat dimuat ({{ ttsVoicesError }}).</p>
          </div>
          <div>
            <label class="label" for="tts-speed">Speed ({{ ttsForm.speed }}x)</label>
            <input id="tts-speed" v-model.number="ttsForm.speed" type="range" min="0.5" max="2.0" step="0.1" class="w-full accent-accent mt-2" />
          </div>
        </div>
        <audio v-if="ttsAudioUrl" :src="ttsAudioUrl" controls autoplay class="w-full" />
        <p v-if="ttsMsg" class="rounded-md bg-accent-soft px-3 py-2 text-sm text-accent">{{ ttsMsg }}</p>
        <p v-if="ttsError" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ ttsError }}</p>
        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
          <ConfirmButton v-if="tts?.has_key" small confirm-label="Remove key?" @confirm="clearTtsKey">Remove key</ConfirmButton>
          <button type="button" class="btn btn-sm ml-auto inline-flex items-center gap-1.5" :disabled="ttsTesting || !ttsForm.base_url" @click="testTts">
            <LoaderCircle v-if="ttsTesting" :size="13" class="animate-spin text-accent" />
            <span>{{ ttsTesting ? "Testing…" : "Uji Suara" }}</span>
          </button>
          <button class="btn btn-primary btn-sm">Save</button>
        </div>
      </form>

      <form class="card space-y-4 p-5" @submit.prevent="savePublicHd">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><Film :size="18" /></span>
          <div>
            <h2 class="font-semibold">Public Video HD (<code>/video-hd/public</code>)</h2>
            <p class="text-xs text-muted">
              {{ pubHdForm.enabled ? "Enabled" : "Disabled" }}
              <template v-if="pubHdStats"> · Today: {{ pubHdStats.today_count }} · Storage: {{ fmtBytes(pubHdStats.storage_bytes) }}</template>
            </p>
          </div>
          <label class="ml-auto inline-flex items-center gap-2 text-sm cursor-pointer">
            <input v-model="pubHdForm.enabled" type="checkbox" class="accent-accent" />
            <span>Aktifkan</span>
          </label>
        </div>
        <p class="text-sm text-muted">
          Halaman awam tanpa log masuk untuk TikTok HD, WhatsApp HD &amp; WhatsApp Status. Fail dan pangkalan data diasingkan daripada pejabat anda.
        </p>
        <p v-if="pubHdStats && !pubHdStats.turnstile_configured" class="rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          Amaran: <code>PUBLIC_HD_TURNSTILE_SITE_KEY</code> / <code>_SECRET</code> tidak ditetapkan — muat naik awam berjalan tanpa Turnstile.
        </p>
        <div class="grid gap-3 sm:grid-cols-4">
          <div>
            <label class="label" for="phd-mb">Max MB</label>
            <input id="phd-mb" v-model.number="pubHdForm.max_mb" type="number" min="10" max="2000" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-min">Max min</label>
            <input id="phd-min" v-model.number="pubHdForm.max_minutes" type="number" min="1" max="60" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-ip-hr">IP / hour</label>
            <input id="phd-ip-hr" v-model.number="pubHdForm.per_ip_hour" type="number" min="1" max="100" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-ip-day">IP / day</label>
            <input id="phd-ip-day" v-model.number="pubHdForm.per_ip_day" type="number" min="1" max="500" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-day">Total / day</label>
            <input id="phd-day" v-model.number="pubHdForm.daily_total" type="number" min="1" max="5000" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-q">Max queue</label>
            <input id="phd-q" v-model.number="pubHdForm.max_queue" type="number" min="1" max="50" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-files">Files / job</label>
            <input id="phd-files" v-model.number="pubHdForm.max_files" type="number" min="1" max="20" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-gb">Storage cap (GB)</label>
            <input id="phd-gb" v-model.number="pubHdForm.storage_cap_gb" type="number" min="1" max="500" class="input font-mono" />
          </div>
          <div>
            <label class="label" for="phd-ret">Keep (hours)</label>
            <input id="phd-ret" v-model.number="pubHdForm.retention_hours" type="number" min="1" max="168" class="input font-mono" />
          </div>
        </div>
        <p v-if="pubHdMsg" class="rounded-md bg-accent-soft px-3 py-2 text-sm text-accent">{{ pubHdMsg }}</p>
        <p v-if="pubHdError" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ pubHdError }}</p>
        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
          <ConfirmButton small confirm-label="Padam semua fail?" @confirm="clearPublicHdNow">Padam semua sekarang</ConfirmButton>
          <button class="btn btn-primary btn-sm ml-auto">Save</button>
        </div>
      </form>

      <form class="card space-y-4 p-5" aria-labelledby="imggen-title" @submit.prevent="saveImageGen">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="imggen-title" class="font-semibold">Local AI Images (ComfyUI)</h2>
            <p class="text-xs text-muted">
              Status:
              <span class="font-mono text-fg">
                {{ imgGenStatus === "ready" ? "Ready (on demand)" : imgGenStatus === "paused" ? "Dijeda" : "Not installed on any runner" }}
              </span>
              · Hari ini: <span class="font-mono text-fg">{{ imgGenToday }} / {{ imgGenForm.max_per_day }}</span>
            </p>
          </div>
          <label class="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input v-model="imgGenForm.paused" type="checkbox" />
            <span>Jeda gambar AI (Pause)</span>
          </label>
        </div>
        <p class="text-xs text-muted leading-relaxed">
          ComfyUI hanya dihidupkan apabila diperlukan, berhenti sendiri selepas 5 minit terbiar, dan menunggu jika game sedang menggunakan GPU.
        </p>
        <div class="max-w-44">
          <label class="label" for="ig-max-day">Max / day</label>
          <input id="ig-max-day" v-model.number="imgGenForm.max_per_day" type="number" min="1" max="500" class="input font-mono" />
        </div>
        <p v-if="imgGenError" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ imgGenError }}</p>
        <p v-else-if="imgGenMsg" class="text-xs font-semibold text-accent">{{ imgGenMsg }}</p>
        <div class="flex justify-end border-t border-line pt-3">
          <button type="submit" class="btn btn-sm btn-primary">Save AI image settings</button>
        </div>
      </form>

      <section class="card space-y-4 p-5" aria-labelledby="bk-title">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-info-soft text-info"><Archive :size="18" /></span>
          <div>
            <h2 id="bk-title" class="font-semibold">Backups</h2>
            <p class="text-xs text-muted">{{ backups.length ? `Last: ${backups[0]!.date}` : "None yet" }}</p>
          </div>
        </div>
        <p class="text-sm text-muted leading-relaxed">
          Every night after 3 am the hub copies the database, project briefs and skills into <code class="break-all font-mono text-xs">{{ backupDir }}</code> and keeps the last 14 days. Photos and videos are mirrored once into its <code class="font-mono text-xs">files/</code> folder.
          To restore: stop the hub, copy <code>agent-office.db</code> over <code>data/agent-office.db</code> (and the folders back), start it again.
        </p>
        <div v-if="backups.length" class="overflow-hidden rounded-xl border border-line bg-surface-2/30">
          <div class="flex items-center justify-between border-b border-line bg-surface-2/60 px-3.5 py-1.5 text-[11px] font-semibold text-muted select-none">
            <span>Date</span>
            <span>Size & Time</span>
          </div>
          <ul class="divide-y divide-line text-xs">
            <li v-for="b in backups.slice(0, 5)" :key="b.date" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 py-2 hover:bg-surface-2/50 transition-colors">
              <span class="font-mono font-medium text-fg">{{ b.date }}</span>
              <span class="text-right text-muted text-[11px] sm:font-mono">{{ mb(b.size_bytes) }} · {{ fmtDateTime(b.created_at) }}</span>
            </li>
          </ul>
        </div>
        <p v-if="backupError" class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{{ backupError }}</p>
        <div class="flex flex-wrap gap-2 border-t border-line pt-4">
          <button
            type="button"
            class="btn btn-sm ml-auto inline-flex items-center gap-1.5"
            :disabled="backingUp"
            @click="backupNow"
          >
            <LoaderCircle v-if="backingUp" :size="13" class="animate-spin text-accent" />
            <span>{{ backingUp ? "Backing up…" : "Back up now" }}</span>
          </button>
        </div>
        <div class="border-t border-line/60 pt-3 text-xs text-muted">
          <span v-if="assistant?.enabled" class="font-mono text-fg">Assistant access: on (token {{ assistant.tokens.join(", ") }})</span>
          <span v-else>Assistant access: off</span>
        </div>
      </section>

      <OffsiteBackupCard />
      <McpServersCard />
      <GoogleSettingsCard />
      <WhatsAppCard />
    </div>
  </div>
</template>
