<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { LoaderCircle, Mail } from "lucide-vue-next";
import { api } from "../api/http.ts";

const status = ref<{ configured: boolean; connected: boolean; client_id: string; has_secret: boolean; email: string | null } | null>(null);
const form = reactive({ client_id: "", client_secret: "" });
const busy = ref(false);
const error = ref("");
const msg = ref("");

async function load() {
  try {
    const r = await api.googleStatus();
    status.value = r.google;
    form.client_id = r.google.client_id;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function save() {
  if (!form.client_id.trim()) return;
  busy.value = true;
  error.value = "";
  msg.value = "";
  try {
    const r = await api.saveGoogle({ client_id: form.client_id.trim(), ...(form.client_secret.trim() ? { client_secret: form.client_secret.trim() } : {}) });
    status.value = r.google;
    form.client_secret = "";
    msg.value = "Tetapan Google disimpan.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function connect() {
  busy.value = true;
  error.value = "";
  try {
    const { url } = await api.connectGoogle();
    window.location.href = url;
  } catch (e) {
    error.value = (e as Error).message;
    busy.value = false;
  }
}

async function disconnect() {
  busy.value = true;
  error.value = "";
  try {
    await api.disconnectGoogle();
    await load();
    msg.value = "Gmail telah diputuskan.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

onMounted(() => void load());
</script>

<template>
  <section class="card space-y-4 p-5">
    <div class="flex items-center gap-2.5">
      <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><Mail :size="18" /></span>
      <div>
        <h2 class="font-semibold">Google (Gmail · Setiausaha)</h2>
        <p class="text-xs text-muted">
          {{ status?.connected ? `Disambung sebagai ${status.email}` : status?.configured ? "Client ID disimpan · belum disambung" : "Belum dikonfigurasi (bilik pemilik sahaja)" }}
        </p>
      </div>
    </div>

    <p class="text-xs text-muted leading-relaxed">
      Cipta OAuth Web App di Google Cloud dengan redirect <code>/api/google/callback</code> dan skop <code>gmail.readonly</code>, <code>gmail.compose</code>, <code>gmail.modify</code>.
      Setiausaha menyusun peti masuk ke label <code>MyOfis/*</code> dan menyediakan draf balasan — tiada emel dihantar tanpa kelulusan anda.
    </p>

    <div v-if="error" class="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{{ error }}</div>
    <div v-if="msg" class="rounded-md bg-accent-soft px-3 py-2 text-xs text-accent">{{ msg }}</div>

    <form class="space-y-3" @submit.prevent="save">
      <div>
        <label class="label" for="google-cid">Client ID</label>
        <input id="google-cid" v-model="form.client_id" class="input font-mono text-xs" placeholder="123456.apps.googleusercontent.com" required />
      </div>
      <div>
        <label class="label" for="google-csec">Client Secret</label>
        <input
          id="google-csec"
          v-model="form.client_secret"
          type="password"
          autocomplete="off"
          class="input font-mono text-xs"
          :placeholder="status?.has_secret ? 'Disimpan (kosongkan untuk kekal)' : 'GOCSPX-...'"
        />
      </div>
      <div class="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <button type="submit" class="btn btn-sm" :disabled="busy">Simpan</button>
        <button v-if="status?.configured && !status?.connected" type="button" class="btn btn-primary btn-sm gap-1.5" :disabled="busy" @click="connect">
          <LoaderCircle v-if="busy" :size="13" class="animate-spin" />
          Connect Gmail
        </button>
        <button v-if="status?.connected" type="button" class="btn btn-sm text-danger ml-auto" :disabled="busy" @click="disconnect">
          Disconnect Gmail
        </button>
      </div>
    </form>
  </section>
</template>
