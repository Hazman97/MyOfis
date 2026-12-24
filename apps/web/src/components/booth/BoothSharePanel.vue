<script setup lang="ts">
// How guests get their photo: a web link and/or the booth's own WhatsApp number (hub: apps/hub/src/boothShare.ts).
// Self-contained: loads and saves by itself. While a WhatsApp link is starting it reloads every 2 s for the QR.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { renderSVG } from "uqr";
import { LoaderCircle, MessageCircle, QrCode } from "lucide-vue-next";
import ConfirmButton from "../ConfirmButton.vue";
import { ApiError, api, type BoothDelivery } from "../../api/http.ts";

const d = ref<BoothDelivery | null>(null);
const busy = ref(false);
const error = ref("");
let timer: ReturnType<typeof setInterval> | undefined;

const qrSvg = computed(() => (d.value?.qr ? renderSVG(d.value.qr) : ""));
const STATE: Record<BoothDelivery["state"], string> = {
  off: "Belum disambung",
  connecting: "Menyambung…",
  pairing: "Imbas QR dengan phone photobooth",
  linked: "Disambung",
  logged_out: "Log keluar, sambung semula",
};

async function run(fn: () => Promise<BoothDelivery>) {
  busy.value = true;
  error.value = "";
  try {
    d.value = await fn();
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : "Tak dapat hubungi MyOfis";
  } finally {
    busy.value = false;
  }
}

const toggleWeb = () => run(() => api.setBoothDelivery({ web: !d.value?.web }));
const turnOff = () => run(() => api.setBoothDelivery({ whatsapp: false }));
const unlink = () => run(() => api.unlinkBoothWhatsApp());
/** A number that is already linked only needs switching on; otherwise ask WhatsApp for a login QR. */
const connect = () => run(() => (d.value?.number ? api.setBoothDelivery({ whatsapp: true }) : api.linkBoothWhatsApp()));

onMounted(() => {
  void run(api.boothDelivery);
  timer = setInterval(() => {
    if (!busy.value && (d.value?.state === "pairing" || d.value?.state === "connecting")) {
      api.boothDelivery().then((v) => (d.value = v)).catch(() => {});
    }
  }, 2_000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <section class="card p-5" aria-labelledby="bt-share">
    <h2 id="bt-share" class="flex items-center gap-2 font-semibold text-fg"><QrCode :size="18" class="shrink-0" /> Gambar untuk tetamu</h2>
    <p class="mt-1 text-sm text-muted">QR yang keluar di skrin booth selepas gambar siap.</p>
    <p v-if="error" class="mt-3 text-sm text-danger" role="alert">{{ error }}</p>
    <LoaderCircle v-if="!d" :size="18" class="mt-4 animate-spin text-muted" />
    <template v-else>
      <label class="mt-4 flex min-h-11 items-start gap-3">
        <input type="checkbox" class="mt-1 size-5 shrink-0" :checked="d.web" :disabled="busy" @change="toggleWeb" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-fg">QR muat turun</span>
          <span class="block text-xs text-muted">Sesiapa yang ada pautan boleh buka gambar itu selama {{ d.days }} hari. Perlukan Bypass Cloudflare untuk <code>/foto</code>.</span>
        </span>
      </label>

      <div class="mt-4 border-t border-line pt-4">
        <div class="flex flex-wrap items-center gap-2">
          <MessageCircle :size="16" class="shrink-0 text-muted" />
          <span class="text-sm font-medium text-fg">QR WhatsApp</span>
          <span class="chip text-xs">{{ STATE[d.state] }}<template v-if="d.number"> · +{{ d.number }}</template></span>
        </div>
        <p class="mt-1 text-xs text-muted">Tetamu mesej dulu, bot balas dengan gambar. Guna nombor khas photobooth: sambungan ini tidak rasmi dan nombor boleh disekat WhatsApp.</p>
        <p v-if="d.error" class="mt-2 text-sm text-danger">{{ d.error }}</p>
        <div v-if="qrSvg" class="mt-3 w-fit rounded-xl bg-white p-3">
          <!-- drawn locally by uqr from WhatsApp's QR text: squares only -->
          <div class="size-56 [&>svg]:size-full" aria-label="QR log masuk WhatsApp" v-html="qrSvg" />
        </div>
        <p v-if="qrSvg" class="mt-2 text-xs text-muted">Di phone photobooth: WhatsApp → Linked devices → Link a device.</p>
        <div class="mt-3 flex flex-wrap items-center gap-3">
          <button v-if="d.state === 'off' || d.state === 'logged_out'" class="btn btn-primary min-h-10" :disabled="busy" @click="connect">
            <LoaderCircle v-if="busy" :size="14" class="animate-spin" /> {{ d.number ? "Hidupkan" : "Sambung nombor" }}
          </button>
          <button v-if="d.state === 'linked'" class="btn min-h-10" :disabled="busy" @click="turnOff">Matikan</button>
          <ConfirmButton v-if="d.number" class="min-h-10" @confirm="unlink">Putuskan nombor</ConfirmButton>
        </div>
      </div>
    </template>
  </section>
</template>
