<script setup lang="ts">
import { onMounted, reactive, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { Copy, Play, Plus, Trash2, Webhook } from "lucide-vue-next";
import type { TriggerPublic } from "@agent-office/shared";
import { api } from "../api/http.ts";

const props = defineProps<{ agentId: string; showEmailKind?: boolean }>();

const list = ref<TriggerPublic[]>([]);
const busy = ref(false);
const error = ref("");
const lastSecret = ref<string | null>(null);
const copiedId = ref<string | null>(null);
const msg = ref("");

const form = reactive({
  kind: "webhook" as "webhook" | "rss" | "email",
  name: "",
  auth_mode: "hmac" as "hmac" | "token",
  feed_url: "",
  poll_minutes: 60,
  prompt: "",
});

async function load() {
  if (!props.agentId) return;
  try {
    list.value = (await api.triggers(props.agentId)).triggers;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

watch(() => props.agentId, () => void load());
onMounted(() => void load());

async function createTrigger() {
  if (!form.name.trim()) return;
  busy.value = true;
  error.value = "";
  lastSecret.value = null;
  try {
    const res = await api.createTrigger({
      agent_id: props.agentId,
      kind: form.kind,
      name: form.name.trim(),
      enabled: true,
      config:
        form.kind === "webhook"
          ? { auth_mode: form.auth_mode, prompt: form.prompt.trim() }
          : form.kind === "rss"
            ? { feed_url: form.feed_url.trim(), poll_minutes: form.poll_minutes, prompt: form.prompt.trim() }
            : { prompt: form.prompt.trim() },
    });
    if (res.trigger.secret_once) lastSecret.value = res.trigger.secret_once;
    form.name = "";
    form.feed_url = "";
    form.prompt = "";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

function webhookUrl(id: string): string {
  return `${window.location.origin}/hooks/${id}`;
}

async function copyUrl(id: string) {
  try {
    await navigator.clipboard.writeText(webhookUrl(id));
    copiedId.value = id;
    setTimeout(() => (copiedId.value = null), 2000);
  } catch {}
}

async function toggle(t: TriggerPublic) {
  await api.updateTrigger(t.id, { enabled: !t.enabled });
  await load();
}

async function testFire(t: TriggerPublic) {
  msg.value = "";
  error.value = "";
  try {
    const r = await api.testTrigger(t.id, JSON.stringify({ sample: true, trigger: t.name }));
    msg.value = `Ujian dicetuskan → kerja ${r.job_id}`;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function remove(id: string) {
  await api.deleteTrigger(id);
  await load();
}
</script>

<template>
  <fieldset class="card p-4 space-y-3.5 bg-surface/70 border-line">
    <legend class="sign text-[10px] tracking-wider text-accent px-1 flex items-center gap-1">
      <Webhook :size="12" /> Triggers
    </legend>
    <p class="text-[11px] text-muted">Cetuskan kerja ejen secara automatik apabila webhook diterima atau suapan RSS/Atom ada item baharu.</p>

    <div v-if="error" class="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{{ error }}</div>
    <div v-if="msg" class="rounded-md bg-accent-soft px-3 py-2 text-xs text-accent">{{ msg }}</div>
    <div v-if="lastSecret" class="rounded-lg border border-accent/40 bg-accent-soft/60 p-3 text-xs space-y-1">
      <div class="font-semibold text-accent">Rahsia webhook (ditunjukkan sekali sahaja):</div>
      <code class="block break-all font-mono text-[11px] text-fg">{{ lastSecret }}</code>
    </div>

    <ul v-if="list.length" class="space-y-2.5">
      <li v-for="t in list" :key="t.id" class="rounded-lg border border-line bg-surface p-3 space-y-2 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="chip chip-sm uppercase font-mono text-[10px]">{{ t.kind }}</span>
            <span class="font-semibold text-fg truncate">{{ t.name }}</span>
            <span class="chip chip-sm text-[10px]" :class="t.enabled ? 'bg-accent-soft text-accent' : 'text-muted'">
              {{ t.enabled ? "Aktif" : "Dimatikan" }}
            </span>
          </div>
          <div class="flex items-center gap-1.5">
            <button v-if="t.kind === 'webhook'" type="button" class="btn btn-sm min-h-7 text-[11px] gap-1" @click="copyUrl(t.id)">
              <Copy :size="11" /> {{ copiedId === t.id ? "Disalin" : "Salin URL" }}
            </button>
            <button type="button" class="btn btn-sm min-h-7 text-[11px] gap-1" @click="testFire(t)">
              <Play :size="11" /> Uji
            </button>
            <button type="button" class="btn btn-sm min-h-7 text-[11px]" @click="toggle(t)">
              {{ t.enabled ? "Matikan" : "Aktifkan" }}
            </button>
            <button type="button" class="btn btn-sm min-h-7 text-danger" aria-label="Buang" @click="remove(t.id)">
              <Trash2 :size="12" />
            </button>
          </div>
        </div>
        <div v-if="t.kind === 'webhook'" class="font-mono text-[11px] text-muted break-all">
          POST {{ webhookUrl(t.id) }} ({{ t.config.auth_mode }})
        </div>
        <div v-else-if="t.kind === 'rss'" class="font-mono text-[11px] text-muted break-all">
          {{ t.config.feed_url }} · setiap {{ t.config.poll_minutes }} min
        </div>
        <div v-if="t.config.history?.length" class="border-t border-line/60 pt-1.5 space-y-1">
          <div class="text-[10px] font-semibold uppercase text-faint">Sejarah terkini ({{ t.config.history.length }})</div>
          <div v-for="(h, idx) in t.config.history.slice(0, 5)" :key="idx" class="flex items-center justify-between gap-2 text-[11px]">
            <span class="truncate" :class="h.ok ? 'text-muted' : 'text-danger'">{{ h.summary }}</span>
            <RouterLink v-if="h.job_id" :to="`/jobs/${h.job_id}`" class="font-mono text-accent hover:underline shrink-0">
              {{ h.job_id.slice(0, 12) }}
            </RouterLink>
          </div>
        </div>
      </li>
    </ul>

    <div class="rounded-lg border border-line bg-surface-2/25 p-3 space-y-2.5">
      <div class="grid gap-2 sm:grid-cols-2">
        <input v-model="form.name" class="input h-8 text-xs" placeholder="Nama trigger (cth. Tempahan baharu)" />
        <select v-model="form.kind" class="input h-8 text-xs">
          <option value="webhook">Webhook (POST /hooks/:id)</option>
          <option value="rss">RSS / Atom feed</option>
          <option v-if="showEmailKind" value="email">Email (Gmail)</option>
        </select>
      </div>
      <div v-if="form.kind === 'webhook'" class="flex items-center gap-3 text-xs">
        <label class="inline-flex items-center gap-1.5"><input v-model="form.auth_mode" type="radio" value="hmac" /> HMAC signature</label>
        <label class="inline-flex items-center gap-1.5"><input v-model="form.auth_mode" type="radio" value="token" /> URL token</label>
      </div>
      <div v-if="form.kind === 'rss'" class="grid gap-2 sm:grid-cols-[1fr_110px]">
        <input v-model="form.feed_url" type="url" class="input h-8 text-xs font-mono" placeholder="https://example.com/feed.xml" />
        <input v-model.number="form.poll_minutes" type="number" min="15" max="1440" class="input h-8 text-xs" title="Minit" />
      </div>
      <input v-model="form.prompt" class="input h-8 text-xs" placeholder="Arahan tambahan untuk ejen (pilihan)" />
      <button type="button" class="btn btn-sm btn-primary min-h-8 gap-1" :disabled="busy || !form.name.trim()" @click="createTrigger">
        <Plus :size="12" /> Tambah trigger
      </button>
    </div>
  </fieldset>
</template>
