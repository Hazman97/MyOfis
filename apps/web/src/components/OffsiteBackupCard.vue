<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { CloudUpload, LoaderCircle, ShieldAlert } from "lucide-vue-next";
import { api, type OffsiteBackupView } from "../api/http.ts";
import { fmtBytes, fmtDateTime } from "../format.ts";

const view = ref<OffsiteBackupView | null>(null);
const saving = ref(false);
const testing = ref(false);
const running = ref(false);
const msg = ref("");
const error = ref("");

const form = reactive({
  enabled: false,
  endpoint: "",
  bucket: "",
  region: "auto",
  access_key_id: "",
  secret_access_key: "",
  passphrase: "",
  include_media: false,
  include_env: false,
  max_upload_gb_per_night: 5,
});

async function load() {
  try {
    const res = await api.offsiteBackup();
    view.value = res;
    form.enabled = res.config.enabled;
    form.endpoint = res.config.endpoint;
    form.bucket = res.config.bucket;
    form.region = res.config.region || "auto";
    form.access_key_id = res.config.access_key_id;
    form.include_media = res.config.include_media;
    form.include_env = res.config.include_env;
    form.max_upload_gb_per_night = res.config.max_upload_gb_per_night;
    form.secret_access_key = "";
    form.passphrase = "";
  } catch (e) {
    error.value = (e as Error).message;
  }
}

onMounted(() => void load());

async function save() {
  saving.value = true;
  msg.value = "";
  error.value = "";
  try {
    const payload: Record<string, unknown> = {
      enabled: form.enabled,
      endpoint: form.endpoint.trim(),
      bucket: form.bucket.trim(),
      region: form.region.trim() || "auto",
      access_key_id: form.access_key_id.trim(),
      include_media: form.include_media,
      include_env: form.include_env,
      max_upload_gb_per_night: Number(form.max_upload_gb_per_night) || 5,
    };
    if (form.secret_access_key) payload.secret_access_key = form.secret_access_key;
    if (form.passphrase) payload.passphrase = form.passphrase;
    await api.saveOffsiteBackup(payload);
    await load();
    msg.value = "Offsite backup settings saved.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}

async function testConn() {
  testing.value = true;
  msg.value = "";
  error.value = "";
  try {
    await api.testOffsiteBackup();
    msg.value = "Connection OK (wrote and deleted test object).";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    testing.value = false;
  }
}

async function runNow() {
  running.value = true;
  msg.value = "";
  error.value = "";
  try {
    const res = await api.runOffsiteBackup();
    await load();
    msg.value = `Backup uploaded & verified: ${res.status.detail}`;
  } catch (e) {
    error.value = (e as Error).message;
    await load();
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <section class="card space-y-4 p-5" aria-labelledby="offsite-bk-title">
    <div class="flex items-center justify-between gap-2.5">
      <div class="flex items-center gap-2.5">
        <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <CloudUpload :size="18" />
        </span>
        <div>
          <h2 id="offsite-bk-title" class="font-semibold">Offsite Encrypted Backup (R2 / S3)</h2>
          <p class="text-xs text-muted">
            <template v-if="view?.last">
              {{ view.last.ok ? `Last: ${view.last.date} (${fmtBytes(view.last.bytes_uploaded)})` : `Last failed: ${view.last.error}` }}
              <span v-if="view.last.verified_at"> · verified {{ fmtDateTime(view.last.verified_at) }}</span>
            </template>
            <template v-else>Not uploaded yet</template>
            <span v-if="view"> · next run daily at {{ String(view.backup_hour).padStart(2, "0") }}:00 KL</span>
          </p>
        </div>
      </div>
      <label class="inline-flex items-center gap-2 text-xs font-medium text-fg">
        <input v-model="form.enabled" type="checkbox" class="size-4 accent-emerald-600" />
        Enabled
      </label>
    </div>

    <!-- Strong BM passphrase warning + SECRETS_KEY reminder -->
    <div class="flex items-start gap-2.5 rounded-xl border border-signal/40 bg-signal-soft/70 p-3 text-xs text-signal">
      <ShieldAlert :size="16" class="mt-0.5 shrink-0" />
      <div class="space-y-1 leading-relaxed">
        <p class="font-semibold">Simpan passphrase ni dalam password manager. Tanpa dia, backup offsite tak boleh dibuka.</p>
        <p class="text-fg/80">
          Simpan juga <code>SECRETS_KEY</code> dari fail <code>.env</code> dalam password manager supaya kunci provider/API dalam DB boleh dibuka semula semasa restore.
        </p>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div class="sm:col-span-2">
        <label class="label">S3 / Cloudflare R2 Endpoint</label>
        <input v-model="form.endpoint" type="url" class="input font-mono text-xs" placeholder="https://<account_id>.r2.cloudflarestorage.com" />
      </div>
      <div>
        <label class="label">Bucket</label>
        <input v-model="form.bucket" type="text" class="input font-mono text-xs" placeholder="myofis-backups" />
      </div>
      <div>
        <label class="label">Region</label>
        <input v-model="form.region" type="text" class="input font-mono text-xs" placeholder="auto" />
      </div>
      <div>
        <label class="label">Access Key ID</label>
        <input v-model="form.access_key_id" type="text" class="input font-mono text-xs" placeholder="Bucket-scoped R2 access key" />
      </div>
      <div>
        <label class="label">Secret Access Key {{ view?.config.has_secret ? `(saved ${view.config.secret_hint ?? ""})` : "" }}</label>
        <input v-model="form.secret_access_key" type="password" class="input font-mono text-xs" :placeholder="view?.config.has_secret ? 'Leave blank to keep saved secret' : 'Paste secret key'" />
      </div>
      <div>
        <label class="label">Encryption Passphrase {{ view?.config.has_passphrase ? "(saved)" : "" }}</label>
        <input v-model="form.passphrase" type="password" class="input font-mono text-xs" :placeholder="view?.config.has_passphrase ? 'Leave blank to keep saved passphrase' : 'Strong passphrase'" />
      </div>
      <div>
        <label class="label">Max upload per night (GB)</label>
        <input v-model.number="form.max_upload_gb_per_night" type="number" min="0.1" max="500" step="0.5" class="input font-mono text-xs" />
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-4 text-xs text-muted">
      <label class="inline-flex items-center gap-2">
        <input v-model="form.include_media" type="checkbox" class="size-4 accent-emerald-600" />
        Include large videos/audio (&gt; 50 MB)
      </label>
      <label class="inline-flex items-center gap-2">
        <input v-model="form.include_env" type="checkbox" class="size-4 accent-emerald-600" />
        Include .env (encrypted)
      </label>
    </div>

    <p v-if="error" class="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{{ error }}</p>
    <p v-if="msg" class="rounded-md bg-accent-soft px-3 py-2 text-xs text-accent">{{ msg }}</p>

    <div class="flex flex-wrap items-center gap-2 border-t border-line pt-4">
      <button type="button" class="btn btn-sm" :disabled="testing" @click="testConn">
        <LoaderCircle v-if="testing" :size="13" class="animate-spin" />
        Test connection
      </button>
      <button type="button" class="btn btn-sm" :disabled="running" @click="runNow">
        <LoaderCircle v-if="running" :size="13" class="animate-spin" />
        Upload & verify now
      </button>
      <button type="button" class="btn btn-primary btn-sm ml-auto" :disabled="saving" @click="save">
        {{ saving ? "Saving…" : "Save" }}
      </button>
    </div>
  </section>
</template>
