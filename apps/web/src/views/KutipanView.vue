<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { RouterLink } from "vue-router";
import { api, type KutipanCollectionItem, type WhatsAppView } from "../api/http.ts";

const loading = ref(true);
const error = ref("");
const notice = ref("");
const presets = ref<{ id: string; name: string; emoji: string }[]>([]);
const collections = ref<KutipanCollectionItem[]>([]);
const deferredMessages = ref(0);
const waStatus = ref<WhatsAppView["status"] | null>(null);
const groups = ref<{ jid: string; subject: string; participants: { id: string; lid: string | null; phone: string | null; notify: string | null }[] }[]>([]);

const showNew = ref(false);
const newForm = reactive({
  name: "Netflix Family",
  amount_rm: "",
  due_day: 5,
  group_jid: "",
  payee_line: "",
  payee_names_text: "",
  admins_text: "",
});

const expandedId = ref<string | null>(null);
const memberForm = reactive<Record<string, { name: string; phone: string }>>({});
const importOpenId = ref<string | null>(null);
const importSelections = reactive<Record<string, { checked: boolean; name: string; phone: string | null; lid: string | null }>>({});

const BOT_OPTION_LABELS: { key: string; label: string; desc: string }[] = [
  { key: "dm_reminders", label: "Peringatan DM ahli belum bayar", desc: "Hantar DM peringatan sebelum & selepas tarikh akhir (luar waktu senyap)." },
  { key: "merge_reminders", label: "Gabung peringatan pelbagai kutipan", desc: "Satukan beberapa kutipan belum bayar ke dalam 1 DM sehari." },
  { key: "thank_you_dm", label: "DM 'Terima kasih' selepas ✅", desc: "Hantar pengesahan ringkas kepada ahli apabila bayaran disahkan." },
  { key: "admin_review_dm", label: "DM semakan kepada admin", desc: "Hantar DM kepada admin jika resit tidak pasti, penghantar tak dikenali, atau ahli DM 'dah bayar'." },
  { key: "telegram_copy", label: "Salinan Telegram kepada pemilik", desc: "Hantar salinan semakan & ringkasan bulanan ke Telegram pemilik." },
  { key: "monthly_summary_dm", label: "Ringkasan bulanan kepada admin", desc: "Hantar laporan ringkas ('4/5 dah bayar') selepas tarikh akhir." },
  { key: "member_dm_paid", label: "Ahli boleh DM 'dah bayar'", desc: "Benarkan ahli DM 'dah bayar' tanpa resit untuk semakan admin." },
  { key: "admin_dm_commands", label: "Admin boleh DM arahan bahasa biasa", desc: "Benarkan admin urus kutipan melalui WhatsApp DM ('tambah Mira…', 'siapa belum bayar?')." },
  { key: "group_react", label: "Group: react ⏳ / ✅ / ❓ pada resit", desc: "Bot beri reaksi emoji pada resit dalam group tanpa balas teks." },
  { key: "group_status_list", label: "Group: senarai status", desc: "Kemas kini senarai bayaran dalam group (edit < 15 min, baharu selepas itu; tak pernah padam)." },
  { key: "group_pin_list", label: "Group: pin senarai terkini", desc: "Pin senarai status terbaru dalam group jika disokong." },
  { key: "group_due_nudge", label: "Group: 1 peringatan pada tarikh akhir", desc: "Hantar 1 mesej peringatan mesra dalam group pada hari tarikh akhir." },
  { key: "auto_approve", label: "Auto ✅ apabila AI yakin", desc: "Matikan untuk mod manual (setiap resit pergi ke semakan admin dahulu)." },
];

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const res = await api.kutipan();
    presets.value = res.presets;
    collections.value = res.collections;
    deferredMessages.value = res.deferred_messages;
    waStatus.value = res.whatsapp;
    for (const c of res.collections) {
      if (!memberForm[c.id]) memberForm[c.id] = { name: "", phone: "" };
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function loadGroups() {
  try {
    const res = await api.kutipanGroups();
    groups.value = res.groups;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

function pickPreset(p: { name: string; emoji: string }) {
  // Preset fills name + emoji only, never prices.
  newForm.name = `${p.emoji} ${p.name}`;
}

async function createCollection() {
  error.value = "";
  const amountSen = Math.round(Number(newForm.amount_rm) * 100);
  if (!Number.isFinite(amountSen) || amountSen <= 0) {
    error.value = "Sila masukkan jumlah (RM) yang sah.";
    return;
  }
  try {
    await api.createKutipan({
      name: newForm.name.trim(),
      amount_sen: amountSen,
      due_day: Number(newForm.due_day) || 5,
      group_jid: newForm.group_jid.trim(),
      payee_line: newForm.payee_line.trim(),
      payee_names: newForm.payee_names_text.split(",").map((s) => s.trim()).filter(Boolean),
      admins: newForm.admins_text.split(",").map((s) => s.trim()).filter(Boolean),
    });
    showNew.value = false;
    newForm.amount_rm = "";
    notice.value = "Kutipan baharu disimpan.";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function toggleOption(c: KutipanCollectionItem, key: string, checked: boolean) {
  try {
    await api.updateKutipan(c.id, { options: { ...c.options, [key]: checked } });
    c.options[key] = checked;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function togglePause(c: KutipanCollectionItem) {
  try {
    await api.updateKutipan(c.id, { paused: !c.paused });
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function addMember(colId: string) {
  const f = memberForm[colId];
  if (!f?.name.trim() || !f.phone.trim()) return;
  try {
    await api.addKutipanMember(colId, { name: f.name.trim(), phone: f.phone.trim() });
    f.name = "";
    f.phone = "";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function openImport(c: KutipanCollectionItem) {
  importOpenId.value = c.id;
  if (!groups.value.length) await loadGroups();
  const g = groups.value.find((x) => x.jid === c.group_jid);
  for (const k of Object.keys(importSelections)) delete importSelections[k];
  for (const p of g?.participants ?? []) {
    importSelections[p.id] = {
      checked: false,
      name: p.notify || (p.phone ? p.phone.slice(-4) : "Ahli"),
      phone: p.phone,
      lid: p.lid,
    };
  }
}

async function confirmImport(colId: string) {
  const picked = Object.values(importSelections)
    .filter((v) => v.checked && v.name.trim())
    .map((v) => ({ name: v.name.trim(), phone: v.phone ?? "", lid: v.lid }));
  if (!picked.length) return;
  try {
    await api.importKutipanMembers(colId, picked);
    importOpenId.value = null;
    notice.value = `${picked.length} ahli diimport daripada group.`;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function decidePayment(colId: string, paymentId: string, status: "paid" | "rejected", months?: number) {
  try {
    await api.decideKutipanPayment(colId, paymentId, { status, ...(months ? { months } : {}) });
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function sendListNow(colId: string) {
  try {
    await api.sendKutipanList(colId);
    notice.value = "Senarai status dihantar ke group.";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

function fmtRm(sen: number, cur = "MYR") {
  return `${cur === "MYR" ? "RM" : `${cur} `}${(sen / 100).toFixed(2)}`;
}

onMounted(load);
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-5 p-4 pb-16">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-semibold tracking-tight">Kutipan</h1>
        <p class="text-sm text-[var(--muted)]">Bot WhatsApp kutipan bulanan (Netflix, YouTube, Spotify…) — baca resit automatik &amp; senarai ✅.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span
          v-if="deferredMessages > 0"
          class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300"
        >
          {{ deferredMessages }} mesej menunggu
        </span>
        <button
          class="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          @click="showNew = !showNew"
        >
          + Kutipan baru
        </button>
      </div>
    </div>

    <!-- WhatsApp bot link banner (reuses 071 Settings -> Integrations -> WhatsApp) -->
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm">
      <div class="flex items-center gap-2">
        <span
          class="inline-block h-2.5 w-2.5 rounded-full"
          :class="waStatus?.state === 'linked' ? 'bg-emerald-500' : 'bg-amber-500'"
        />
        <span>
          Bot WhatsApp:
          <strong>{{ waStatus?.state === 'linked' ? `Disambung (${waStatus.me || 'aktif'})` : (waStatus?.state || 'belum disambung') }}</strong>
        </span>
      </div>
      <RouterLink to="/settings/integrations" class="text-xs font-medium text-[var(--accent)] hover:underline">
        Paut / urus QR WhatsApp →
      </RouterLink>
    </div>

    <div v-if="error" class="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{{ error }}</div>
    <div v-if="notice" class="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{{ notice }}</div>

    <!-- New Collection Form -->
    <div v-if="showNew" class="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div class="text-sm font-semibold">Kutipan baru</div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="p in presets"
          :key="p.id"
          type="button"
          class="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--bg)]"
          @click="pickPreset(p)"
        >
          {{ p.emoji }} {{ p.name }}
        </button>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block text-xs">
          Nama kutipan
          <input v-model="newForm.name" class="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
        </label>
        <label class="block text-xs">
          Jumlah seorang (RM)
          <input v-model="newForm.amount_rm" type="number" step="0.01" placeholder="14.14" class="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
        </label>
        <label class="block text-xs">
          Tarikh akhir setiap bulan (1–28)
          <input v-model.number="newForm.due_day" type="number" min="1" max="28" class="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
        </label>
        <label class="block text-xs">
          Group WhatsApp (JID)
          <div class="mt-1 flex gap-1.5">
            <input v-model="newForm.group_jid" placeholder="120363…@g.us" class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
            <button type="button" class="shrink-0 rounded-lg border border-[var(--border)] px-2 py-1 text-xs" @click="loadGroups">Cari</button>
          </div>
        </label>
        <label class="block text-xs sm:col-span-2">
          Baris bayaran (bank + no. akaun + nama, dipapar dalam senarai group)
          <input v-model="newForm.payee_line" placeholder="Maybank 1234••••90 (Nama Penerima)" class="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
        </label>
        <label class="block text-xs">
          Nama / no. akaun penerima sah (pisahkan dengan koma)
          <input v-model="newForm.payee_names_text" placeholder="Nama Penerima, 7890, DuitNow" class="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
        </label>
        <label class="block text-xs">
          Nombor telefon admin (pisahkan dengan koma)
          <input v-model="newForm.admins_text" placeholder="0123456789" class="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm" />
        </label>
      </div>
      <div v-if="groups.length" class="flex flex-wrap gap-1.5 text-xs">
        <span class="text-[var(--muted)]">Pilih group:</span>
        <button
          v-for="g in groups"
          :key="g.jid"
          type="button"
          class="rounded border border-[var(--border)] px-2 py-0.5 hover:bg-[var(--bg)]"
          @click="newForm.group_jid = g.jid"
        >
          {{ g.subject }}
        </button>
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" class="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm" @click="showNew = false">Batal</button>
        <button type="button" class="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white" @click="createCollection">Simpan</button>
      </div>
    </div>

    <div v-if="loading" class="text-sm text-[var(--muted)]">Memuatkan kutipan…</div>
    <div v-else-if="!collections.length" class="rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--muted)]">
      Tiada kutipan lagi. Tekan <strong>+ Kutipan baru</strong> untuk mula kutipan bulanan pertama anda.
    </div>

    <!-- Collection Cards -->
    <div v-for="c in collections" :key="c.id" class="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-base font-semibold">{{ c.name }}</h2>
            <span class="rounded-full bg-[var(--bg)] px-2 py-0.5 text-xs font-medium">
              {{ c.paid_count }}/{{ c.member_count }} dah bayar
            </span>
            <span v-if="c.paused" class="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">Dijeda</span>
            <span v-if="c.pending_review_count > 0" class="rounded-full bg-blue-500/15 px-2 py-0.5 text-xs text-blue-700 dark:text-blue-300">
              {{ c.pending_review_count }} perlu semak
            </span>
          </div>
          <div class="mt-0.5 text-xs text-[var(--muted)]">
            {{ fmtRm(c.amount_sen, c.currency) }} seorang · Tarikh akhir: {{ c.current_period.due_date }}
            <span v-if="c.group_jid"> · Group: {{ c.group_jid }}</span>
          </div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button class="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs" @click="sendListNow(c.id)">Hantar senarai</button>
          <button class="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs" @click="togglePause(c)">
            {{ c.paused ? "Sambung" : "Jeda" }}
          </button>
          <a
            :href="`/api/kutipan/collections/${encodeURIComponent(c.id)}/export.csv`"
            class="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs"
          >
            CSV
          </a>
          <button
            class="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium"
            @click="expandedId = expandedId === c.id ? null : c.id"
          >
            {{ expandedId === c.id ? "Tutup" : "Urus" }}
          </button>
        </div>
      </div>

      <!-- Expanded management view -->
      <div v-if="expandedId === c.id" class="space-y-4 border-t border-[var(--border)] pt-3">
        <!-- Members -->
        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Ahli ({{ c.members.length }})</h3>
            <button
              v-if="c.group_jid"
              type="button"
              class="rounded border border-[var(--border)] px-2 py-0.5 text-xs"
              @click="openImport(c)"
            >
              Import dari group
            </button>
          </div>
          <div class="space-y-1">
            <div
              v-for="m in c.members"
              :key="m.id"
              class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
            >
              <div>
                <span class="font-medium">{{ m.name }}</span>
                <span class="ml-2 text-[var(--muted)]">{{ m.masked_phone || m.lid || "-" }}</span>
                <span v-if="m.paid_until" class="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                  Valid till {{ m.paid_until }}
                </span>
              </div>
              <button class="text-red-500 hover:underline" @click="api.removeKutipanMember(c.id, m.id).then(load)">Buang</button>
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <input
              v-model="memberForm[c.id]!.name"
              placeholder="Nama ahli (cth: Mira)"
              class="min-w-[120px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs"
            />
            <input
              v-model="memberForm[c.id]!.phone"
              placeholder="0123456789"
              class="min-w-[120px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs"
            />
            <button class="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white" @click="addMember(c.id)">+ Ahli</button>
          </div>

          <!-- Import from group modal inline -->
          <div v-if="importOpenId === c.id" class="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
            <div class="font-medium">Import peserta daripada group WhatsApp</div>
            <div v-if="!Object.keys(importSelections).length" class="text-[var(--muted)]">Tiada peserta ditemui (pastikan bot disambung &amp; berada dalam group ini).</div>
            <div v-for="(sel, pid) in importSelections" :key="pid" class="flex items-center gap-2">
              <input v-model="sel.checked" type="checkbox" />
              <input v-model="sel.name" class="flex-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-xs" />
              <span class="text-[var(--muted)]">{{ sel.phone ? sel.phone.slice(0, 4) + "•••" + sel.phone.slice(-3) : sel.lid }}</span>
            </div>
            <div class="flex justify-end gap-2">
              <button class="rounded border border-[var(--border)] px-2 py-1" @click="importOpenId = null">Tutup</button>
              <button class="rounded bg-[var(--accent)] px-2.5 py-1 text-white" @click="confirmImport(c.id)">Import dipilih</button>
            </div>
          </div>
        </div>

        <!-- Current period payments / receipts -->
        <div v-if="c.payments.length" class="space-y-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Bayaran &amp; Resit ({{ c.current_period.period }})</h3>
          <div
            v-for="p in c.payments"
            :key="p.id"
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs"
          >
            <div class="flex items-center gap-2.5">
              <a v-if="p.receipt_upload_id" :href="api.uploadUrl(p.receipt_upload_id)" target="_blank" class="shrink-0">
                <img :src="api.uploadUrl(p.receipt_upload_id)" alt="Resit" class="h-12 w-12 rounded border border-[var(--border)] object-cover" />
              </a>
              <div>
                <div class="font-medium">
                  {{ c.members.find((m) => m.id === p.member_id)?.name || p.member_id }}
                  · {{ fmtRm(p.amount_sen, c.currency) }}
                  · <span class="uppercase">{{ p.status }}</span>
                </div>
                <div v-if="p.ref_no || p.note" class="text-[var(--muted)]">
                  {{ [p.ref_no ? `Ref: ${p.ref_no}` : "", p.note || ""].filter(Boolean).join(" · ") }}
                </div>
              </div>
            </div>
            <div class="flex gap-1.5">
              <button v-if="p.status !== 'paid'" class="rounded bg-emerald-600 px-2 py-1 text-white" @click="decidePayment(c.id, p.id, 'paid')">Sah ✅</button>
              <button v-if="p.status !== 'rejected'" class="rounded border border-red-500/40 px-2 py-1 text-red-600 dark:text-red-300" @click="decidePayment(c.id, p.id, 'rejected')">Tolak</button>
            </div>
          </div>
        </div>

        <!-- Status list preview -->
        <div class="space-y-1">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Pratonton senarai group</h3>
          <pre class="whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">{{ c.preview_text }}</pre>
        </div>

        <!-- Tetapan bot checklist (Update 2026-12-05) -->
        <div class="space-y-1.5">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Tetapan bot</h3>
          <div class="grid gap-1.5 sm:grid-cols-2">
            <label
              v-for="opt in BOT_OPTION_LABELS"
              :key="opt.key"
              class="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2 text-xs"
            >
              <input
                type="checkbox"
                class="mt-0.5"
                :checked="Boolean(c.options[opt.key])"
                @change="toggleOption(c, opt.key, ($event.target as HTMLInputElement).checked)"
              />
              <span>
                <span class="font-medium">{{ opt.label }}</span>
                <span class="block text-[11px] text-[var(--muted)]">{{ opt.desc }}</span>
              </span>
            </label>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
