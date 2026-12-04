<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { LoaderCircle, MessageCircle, QrCode, RefreshCw, Unlink } from "lucide-vue-next";
import { renderSVG } from "uqr";
import { api, type WhatsAppView } from "../api/http.ts";
import type { HdTarget } from "@agent-office/shared";

// Task 071: the bot number (a spare SIM) sends finished videos to the owner's own WhatsApp.
const view = ref<WhatsAppView | null>(null);
const form = reactive({ numbers: ["", "", ""] as string[], botPhone: "", auto: false, targets: [] as HdTarget[] });
const busy = ref(false);
const error = ref("");
const msg = ref("");
let timer: ReturnType<typeof setInterval> | null = null;
// The page reloads every 2 s for the QR/code; the form is filled from the server only on the first load and
// right after saving, otherwise the reload wipes numbers while they are being typed.
let fillForm = true;

const TARGETS: { id: HdTarget; label: string }[] = [
  { id: "whatsapp_status", label: "WhatsApp Status" },
  { id: "story", label: "Story" },
  { id: "whatsapp", label: "WhatsApp HD" },
  { id: "vertical", label: "TikTok/Reels" },
];

const state = computed(() => view.value?.status.state ?? "unlinked");
// WhatsApp's login QR, drawn here from its text (rotates about every 20 s; the page reloads every 2 s while it shows)
const qrSvg = computed(() => {
  const q = view.value?.status.qr;
  return q ? renderSVG(q, { border: 2, ecc: "L", pixelSize: 6 }) : "";
});
const stateText = computed(() => {
  const s = view.value?.status;
  if (!s) return "…";
  if (s.state === "linked") return `Disambung${s.me ? ` sebagai ${s.me}` : ""}`;
  if (s.state === "pairing") return s.qr ? "Imbas QR dengan phone bot" : "Menunggu kod dimasukkan di phone bot";
  if (s.state === "connecting") return "Menyambung…";
  if (s.state === "logged_out") return "Telah dilog keluar: sambung semula";
  return "Belum disambung";
});

async function load() {
  try {
    const v = await api.whatsapp();
    view.value = v;
    if (fillForm) {
      fillForm = false;
      form.numbers = [...v.settings.numbers, "", "", ""].slice(0, 3);
      form.auto = v.settings.auto.enabled;
      form.targets = [...v.settings.auto.targets];
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function run(fn: () => Promise<unknown>, ok: string) {
  busy.value = true;
  error.value = "";
  msg.value = "";
  try {
    await fn();
    msg.value = ok;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const save = () =>
  run(
    () =>
      api.saveWhatsApp({ numbers: form.numbers.filter((n) => n.trim()), auto: { enabled: form.auto, targets: form.targets } }).then((r) => {
        fillForm = true; // show the saved (normalised) numbers on the next load
        return r;
      }),
    "Disimpan.",
  );
const link = () => run(() => api.linkWhatsApp(form.botPhone), "Kod pairing sedang diminta… tunggu sekejap.");
const linkQr = () => run(() => api.linkWhatsAppQr(), "QR sedang diminta… tunggu sekejap.");
const check = () => run(() => api.checkWhatsApp(), "Sedang semak sambungan…");
const unlink = () => {
  if (!confirm("Putuskan nombor bot dari MyOfis?")) return;
  void run(() => api.unlinkWhatsApp(), "Nombor bot diputuskan.");
};
const toggleTarget = (t: HdTarget) => {
  form.targets = form.targets.includes(t) ? form.targets.filter((x) => x !== t) : [...form.targets, t];
};

onMounted(() => {
  void load();
  // the pairing code, the QR and the link state change while the owner uses the bot phone
  timer = setInterval(() => void load(), 2000);
});
onBeforeUnmount(() => timer && clearInterval(timer));
</script>

<template>
  <section class="card space-y-4 p-5">
    <div class="flex items-center gap-2.5">
      <span class="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><MessageCircle :size="18" /></span>
      <div class="min-w-0">
        <h2 class="font-semibold">WhatsApp (hantar video ke phone saya)</h2>
        <p class="text-xs text-muted">{{ stateText }}</p>
      </div>
    </div>

    <p class="text-xs leading-relaxed text-muted">
      MyOfis hantar video yang siap ke WhatsApp anda dari <strong>nombor bot</strong> (SIM kedua). Anda forward sendiri ke Status. Ini guna
      sambungan WhatsApp tidak rasmi: <strong>jangan guna nombor utama anda sebagai bot</strong>, nombor bot boleh disekat oleh WhatsApp.
      MyOfis tak pernah post Status, tak masuk group, dan hanya hantar ke nombor di bawah.
    </p>

    <!-- 1. link the bot number -->
    <div class="space-y-2 rounded-lg border border-line p-3">
      <h3 class="text-sm font-semibold">1. Sambung nombor bot</h3>
      <div v-if="view?.status.code" class="rounded-lg bg-accent-soft p-3 text-center">
        <div class="font-mono text-2xl font-bold tracking-[0.3em] text-accent">{{ view.status.code.slice(0, 4) }}-{{ view.status.code.slice(4) }}</div>
        <p class="mt-1 text-xs text-muted">Di phone bot: WhatsApp → ⋮ → Linked devices → Link a device → <strong>Link with phone number instead</strong> → masukkan kod ini (3 minit).</p>
      </div>
      <div v-if="qrSvg && state !== 'linked'" class="flex flex-col items-center gap-2 rounded-lg bg-white p-3">
        <!-- generated locally from WhatsApp's QR text by uqr: an SVG of squares, no outside content -->
        <div class="size-56 [&>svg]:size-full" aria-label="WhatsApp login QR" v-html="qrSvg" />
        <p class="text-center text-xs text-neutral-600">Di phone bot: WhatsApp → ⋮ → Linked devices → <strong>Link a device</strong> → imbas QR ini. QR bertukar setiap ~20 saat, halaman ini ikut sendiri.</p>
      </div>
      <div v-if="state !== 'linked'" class="space-y-2">
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-primary btn-sm min-h-9 gap-1" :disabled="busy" @click="linkQr">
            <LoaderCircle v-if="busy" :size="14" class="animate-spin" /><QrCode v-else :size="14" /> Imbas QR
          </button>
          <span class="self-center text-xs text-muted">atau guna kod:</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <input v-model="form.botPhone" class="input min-h-9 flex-1" inputmode="tel" placeholder="Nombor bot, cth 011-1234 5678" />
          <button type="button" class="btn btn-sm min-h-9" :disabled="busy || !form.botPhone.trim()" @click="link">Dapatkan kod</button>
        </div>
      </div>
      <div v-else class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-sm min-h-9 gap-1" :disabled="busy" @click="check"><RefreshCw :size="13" /> Semak</button>
        <button type="button" class="btn btn-sm min-h-9 gap-1 text-danger" :disabled="busy" @click="unlink"><Unlink :size="13" /> Putuskan</button>
      </div>
      <p v-if="view?.status.error" class="text-xs text-danger">{{ view.status.error }}</p>
    </div>

    <!-- 2. the owner's own numbers -->
    <div class="space-y-2 rounded-lg border border-line p-3">
      <h3 class="text-sm font-semibold">2. Nombor saya (penerima, maksimum 3)</h3>
      <input v-for="(_, i) in form.numbers" :key="i" v-model="form.numbers[i]" class="input min-h-9 w-full" inputmode="tel" :placeholder="i === 0 ? 'cth 012-345 6789' : 'Pilihan'" />
      <label class="flex items-center gap-2 text-sm">
        <input v-model="form.auto" type="checkbox" class="size-4" />
        Hantar automatik bila Video HD siap
      </label>
      <div v-if="form.auto" class="flex flex-wrap gap-1.5">
        <button
          v-for="t in TARGETS"
          :key="t.id"
          type="button"
          class="btn btn-sm min-h-9 rounded-full border px-3 text-xs transition-colors"
          :class="form.targets.includes(t.id) ? 'border-accent bg-accent/12 text-accent font-semibold' : 'border-line bg-surface text-muted hover:text-fg'"
          :aria-pressed="form.targets.includes(t.id)"
          @click="toggleTarget(t.id)"
        >
          {{ t.label }}
        </button>
      </div>
      <button type="button" class="btn btn-primary btn-sm min-h-9" :disabled="busy" @click="save">Simpan</button>
    </div>

    <p class="text-xs text-muted">Dihantar 24 jam lepas: {{ view?.sent_last_24h ?? 0 }} / 100 (had 20 sejam). Kalau WhatsApp gagal, fail dihantar melalui Telegram.</p>
    <p v-if="msg" class="text-xs text-accent">{{ msg }}</p>
    <p v-if="error" class="text-xs text-danger">{{ error }}</p>
  </section>
</template>
