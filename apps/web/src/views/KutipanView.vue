<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { RouterLink } from "vue-router";
import { statusText, type PayAccount } from "@agent-office/shared";
import { api, type KutipanCollectionItem, type KutipanMemberItem, type WhatsAppView } from "../api/http.ts";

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

// Task 083: payment accounts draft state, legacy payee_line draft, QR upload state, and inline member edit
const payAccountsDraft = reactive<Record<string, PayAccount[]>>({});
const legacyPayeeDraft = reactive<Record<string, string>>({});
const savingAccountsId = ref<string | null>(null);
const uploadingQrKey = ref<string | null>(null);
const editingMemberKey = ref<string | null>(null);
const editMemberForm = reactive({ name: "", phone: "" });

// Task 084: go-live confirmation, intro button, and "Perlu semak" member-linking state
const goLiveConfirmId = ref<string | null>(null);
const goLiveBusyId = ref<string | null>(null);
const introBusyId = ref<string | null>(null);
const linkPickerOpen = ref<string | null>(null);
const linkMemberChoice = reactive<Record<string, string>>({});

function hasPaymentAccount(c: KutipanCollectionItem): boolean {
  const accounts = Array.isArray(c.options.pay_accounts) ? c.options.pay_accounts : [];
  return accounts.length > 0 || Boolean(c.payee_line?.trim());
}

function activeDmMembers(c: KutipanCollectionItem): KutipanMemberItem[] {
  return c.members.filter((m) => m.active && !m.dm_opt_out);
}

async function confirmGoLive(c: KutipanCollectionItem) {
  goLiveBusyId.value = c.id;
  error.value = "";
  notice.value = "";
  try {
    await api.updateKutipan(c.id, { enabled: true, options: { ...c.options, test_mode: false } });
    goLiveConfirmId.value = null;
    notice.value = `Kutipan ${c.name} kini dibuka untuk ahli sebenar.`;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    goLiveBusyId.value = null;
  }
}

async function sendIntroNow(colId: string) {
  introBusyId.value = colId;
  error.value = "";
  notice.value = "";
  try {
    await api.sendKutipanIntro(colId);
    notice.value = "Mesej pengenalan bot telah dihantar ke group.";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    introBusyId.value = null;
  }
}

async function linkAndApprove(colId: string, paymentId: string) {
  const memberId = linkMemberChoice[paymentId];
  if (!memberId) return;
  error.value = "";
  notice.value = "";
  try {
    await api.decideKutipanPayment(colId, paymentId, { status: "paid", link_member_id: memberId });
    linkPickerOpen.value = null;
    delete linkMemberChoice[paymentId];
    notice.value = "Pengirim dipautkan kepada ahli dan bayaran disahkan.";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("ms-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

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
      const rawAccs = Array.isArray(c.options?.pay_accounts) ? (c.options.pay_accounts as PayAccount[]) : [];
      payAccountsDraft[c.id] = rawAccs.map((a) => ({
        id: a.id,
        label: a.label ?? "",
        bank: a.bank ?? "",
        account_no: a.account_no ?? "",
        holder: a.holder ?? "",
        ...(a.qr_upload_id ? { qr_upload_id: a.qr_upload_id } : {}),
      }));
      legacyPayeeDraft[c.id] = c.payee_line ?? "";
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

function addPayAccountRow(colId: string) {
  const list = payAccountsDraft[colId] ?? (payAccountsDraft[colId] = []);
  if (list.length >= 3) return;
  list.push({
    id: `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    label: "",
    bank: "",
    account_no: "",
    holder: "",
  });
}

async function savePayAccounts(c: KutipanCollectionItem) {
  error.value = "";
  const list = (payAccountsDraft[c.id] ?? []).map((a) => ({
    id: a.id || `acc_${Date.now().toString(36)}`,
    label: a.label.trim() || [a.bank.trim(), a.holder.trim()].filter(Boolean).join(" ") || "Akaun",
    bank: a.bank.trim(),
    account_no: a.account_no.trim(),
    holder: a.holder.trim(),
    ...(a.qr_upload_id ? { qr_upload_id: a.qr_upload_id } : {}),
  }));
  savingAccountsId.value = c.id;
  try {
    await api.updateKutipan(c.id, {
      options: { ...c.options, pay_accounts: list },
      ...(list.length === 0 ? { payee_line: (legacyPayeeDraft[c.id] ?? "").trim() } : {}),
    });
    notice.value = "Akaun bayaran disimpan.";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    savingAccountsId.value = null;
  }
}

async function removePayAccount(c: KutipanCollectionItem, idx: number) {
  const list = payAccountsDraft[c.id];
  if (!list) return;
  list.splice(idx, 1);
  await savePayAccounts(c);
}

async function onQrFileSelected(c: KutipanCollectionItem, acc: PayAccount, ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  error.value = "";
  uploadingQrKey.value = `${c.id}:${acc.id}`;
  try {
    const { upload_id } = await api.uploadKutipanQr(c.id, file);
    acc.qr_upload_id = upload_id;
    notice.value = "Gambar QR dimuat naik — tekan Simpan untuk sahkan.";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    uploadingQrKey.value = null;
  }
}

function removeQr(acc: PayAccount) {
  delete acc.qr_upload_id;
}

function livePreviewText(c: KutipanCollectionItem): string {
  const accs = (payAccountsDraft[c.id] ?? []).filter(
    (a) => a.label.trim() || a.bank.trim() || a.account_no.trim() || a.holder.trim() || a.qr_upload_id,
  );
  return statusText(
    {
      name: c.name,
      amount_sen: c.amount_sen,
      currency: c.currency,
      due_day: c.due_day,
      payee_line: legacyPayeeDraft[c.id] ?? c.payee_line,
      template: c.template,
      options: {
        pay_accounts: accs,
        send_qr: c.options?.send_qr !== false,
      },
    },
    c.current_period,
    c.members,
    c.payments,
  );
}

function startEditMember(colId: string, m: KutipanMemberItem) {
  editingMemberKey.value = `${colId}:${m.id}`;
  editMemberForm.name = m.name;
  editMemberForm.phone = m.phone || "";
}

async function saveEditMember(colId: string, memberId: string) {
  error.value = "";
  if (!editMemberForm.name.trim()) {
    error.value = "Nama ahli tidak boleh kosong.";
    return;
  }
  try {
    await api.updateKutipanMember(colId, memberId, {
      name: editMemberForm.name.trim(),
      ...(editMemberForm.phone.trim() ? { phone: editMemberForm.phone.trim() } : {}),
    });
    editingMemberKey.value = null;
    notice.value = "Maklumat ahli dikemas kini.";
    await load();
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

async function updateBatchMinutes(c: KutipanCollectionItem, minutes: number) {
  try {
    await api.updateKutipan(c.id, { batch_minutes: minutes });
    notice.value = minutes <= 0 ? "Senarai akan dikemas kini serta-merta." : `Senarai akan dikemas kini selepas ${minutes} minit.`;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

function fmtDueTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("ms-MY", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", minute: "2-digit", hour12: false });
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
    <div v-for="c in collections" :key="c.id" class="space-y-3 rounded-xl border border-line bg-surface p-4">
      <!-- Task 084: Test-mode yellow banner + go-live confirmation -->
      <div
        v-if="c.options.test_mode"
        class="space-y-2.5 rounded-lg border border-signal/40 bg-signal-soft px-3.5 py-2.5 text-xs text-signal"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-medium">
            Mod ujian: DM pergi ke kamu sahaja
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span v-if="!hasPaymentAccount(c)" class="text-[11px] opacity-90">
              Tetapkan akaun bayaran dulu
            </span>
            <button
              type="button"
              class="min-h-10 rounded-lg border border-signal/50 bg-surface px-3 py-1.5 text-xs font-medium text-fg disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!hasPaymentAccount(c)"
              :title="!hasPaymentAccount(c) ? 'Tetapkan akaun bayaran dulu' : 'Buka kutipan untuk ahli sebenar'"
              @click="goLiveConfirmId = goLiveConfirmId === c.id ? null : c.id"
            >
              Buka untuk ahli sebenar
            </button>
          </div>
        </div>

        <!-- Inline confirm dialog listing members who will start getting DMs -->
        <div
          v-if="goLiveConfirmId === c.id"
          class="space-y-2 rounded-lg border border-signal/40 bg-surface p-3 text-fg"
        >
          <div class="text-xs font-semibold">
            Sahkan buka mod sebenar untuk {{ c.name }}?
          </div>
          <p class="text-xs text-muted">
            Selepas ini, peringatan DM akan dihantar terus kepada ahli berikut ({{ activeDmMembers(c).length }} ahli aktif):
          </p>
          <div v-if="activeDmMembers(c).length" class="flex flex-wrap gap-1.5">
            <span
              v-for="m in activeDmMembers(c)"
              :key="m.id"
              class="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-xs text-fg"
            >
              {{ m.name }}<span v-if="m.masked_phone || m.phone" class="text-muted"> ({{ m.masked_phone || m.phone }})</span>
            </span>
          </div>
          <div v-else class="text-xs text-muted">Belum ada ahli aktif lagi.</div>
          <div class="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              class="min-h-10 rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs text-fg"
              @click="goLiveConfirmId = null"
            >
              Batal
            </button>
            <button
              type="button"
              class="min-h-10 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
              :disabled="goLiveBusyId === c.id"
              @click="confirmGoLive(c)"
            >
              {{ goLiveBusyId === c.id ? "Membuka…" : "Sahkan & buka" }}
            </button>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-base font-semibold">{{ c.name }}</h2>
            <span class="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium">
              {{ c.paid_count }}/{{ c.member_count }} dah bayar
            </span>
            <span v-if="c.paused" class="rounded-full bg-signal-soft px-2 py-0.5 text-xs text-signal">Dijeda</span>
            <span v-if="c.options.intro_sent_at" class="rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">
              Pengenalan dihantar ✓
            </span>
            <span v-if="c.pending_review_count > 0" class="rounded-full bg-signal-soft px-2 py-0.5 text-xs font-medium text-signal">
              {{ c.pending_review_count }} perlu semak
            </span>
          </div>
          <div class="mt-0.5 text-xs text-muted">
            {{ fmtRm(c.amount_sen, c.currency) }} seorang · Tarikh akhir: {{ c.current_period.due_date }}
            <span v-if="c.group_jid"> · Group: {{ c.group_jid }}</span>
          </div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-if="!c.options.intro_sent_at && c.group_jid"
            type="button"
            class="min-h-10 rounded-lg border border-accent/40 bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent disabled:opacity-50"
            :disabled="introBusyId === c.id"
            @click="sendIntroNow(c.id)"
          >
            {{ introBusyId === c.id ? "Menghantar…" : "Hantar pengenalan bot" }}
          </button>
          <button class="min-h-10 rounded-lg border border-line px-2.5 py-1 text-xs" @click="sendListNow(c.id)">Hantar senarai</button>
          <button class="min-h-10 rounded-lg border border-line px-2.5 py-1 text-xs" @click="togglePause(c)">
            {{ c.paused ? "Sambung" : "Jeda" }}
          </button>
          <a
            :href="`/api/kutipan/collections/${encodeURIComponent(c.id)}/export.csv`"
            class="inline-flex min-h-10 items-center rounded-lg border border-line px-2.5 py-1 text-xs"
          >
            CSV
          </a>
          <button
            class="min-h-10 rounded-lg border border-line px-2.5 py-1 text-xs font-medium"
            @click="expandedId = expandedId === c.id ? null : c.id"
          >
            {{ expandedId === c.id ? "Tutup" : "Urus" }}
          </button>
        </div>
      </div>

      <!-- Task 084: "Perlu semak" review queue (newest first) -->
      <div
        v-if="c.pending_reviews?.length"
        class="space-y-2 rounded-lg border border-line bg-surface-2 p-3"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-signal">
            Perlu semak ({{ c.pending_reviews.length }})
          </h3>
          <span class="text-[11px] text-muted">Terbaru di atas</span>
        </div>
        <div class="space-y-2">
          <div
            v-for="p in c.pending_reviews"
            :key="p.id"
            class="flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-2.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="flex min-w-0 items-start gap-3">
              <a
                v-if="p.receipt_upload_id"
                :href="api.uploadUrl(p.receipt_upload_id)"
                target="_blank"
                rel="noopener"
                class="shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2"
                title="Ketik untuk lihat resit saiz penuh"
              >
                <img
                  :src="api.uploadUrl(p.receipt_upload_id)"
                  alt="Resit bayaran"
                  class="h-14 w-14 object-cover"
                />
              </a>
              <div
                v-else
                class="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-xs text-muted"
              >
                Resit
              </div>
              <div class="min-w-0 space-y-0.5">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <strong class="text-fg">{{ fmtRm(p.amount_sen, c.currency) }}</strong>
                  <span class="text-muted">·</span>
                  <span class="font-medium text-fg">{{ p.sender_label }}</span>
                  <span v-if="p.created_at" class="text-[11px] text-muted">· {{ fmtShortDate(p.created_at) }}</span>
                </div>
                <div class="text-xs text-signal wrap-break-word">{{ p.note }}</div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5 sm:shrink-0">
              <button
                type="button"
                class="min-h-10 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink"
                @click="decidePayment(c.id, p.id, 'paid')"
              >
                Sah
              </button>
              <button
                type="button"
                class="min-h-10 rounded-lg border border-danger/40 bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger"
                @click="decidePayment(c.id, p.id, 'rejected')"
              >
                Tolak
              </button>
              <button
                v-if="p.is_unknown_sender"
                type="button"
                class="min-h-10 rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs font-medium text-fg"
                @click="linkPickerOpen = linkPickerOpen === p.id ? null : p.id"
              >
                Ini ahli…
              </button>
            </div>

            <!-- Unknown sender -> pick an active member to link LID/phone & approve -->
            <div
              v-if="p.is_unknown_sender && linkPickerOpen === p.id"
              class="flex w-full flex-col gap-2 border-t border-line pt-2 sm:flex-row sm:items-center"
            >
              <select
                v-model="linkMemberChoice[p.id]"
                class="min-h-10 flex-1 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg"
              >
                <option value="">Pilih ahli aktif…</option>
                <option v-for="m in c.members.filter((x) => x.active)" :key="m.id" :value="m.id">
                  {{ m.name }}
                </option>
              </select>
              <button
                type="button"
                class="min-h-10 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
                :disabled="!linkMemberChoice[p.id]"
                @click="linkAndApprove(c.id, p.id)"
              >
                Paut &amp; sahkan
              </button>
            </div>
          </div>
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
          <div class="space-y-1.5">
            <div
              v-for="m in c.members"
              :key="m.id"
              class="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs"
            >
              <div v-if="editingMemberKey === `${c.id}:${m.id}`" class="flex flex-col sm:flex-row gap-2">
                <input
                  v-model="editMemberForm.name"
                  placeholder="Nama ahli"
                  class="min-h-[40px] flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-fg"
                />
                <input
                  v-model="editMemberForm.phone"
                  placeholder="No. telefon (cth: 0123456789)"
                  class="min-h-[40px] flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-fg"
                />
                <div class="flex gap-1.5">
                  <button
                    type="button"
                    class="min-h-[40px] rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink"
                    @click="saveEditMember(c.id, m.id)"
                  >
                    Simpan
                  </button>
                  <button
                    type="button"
                    class="min-h-[40px] rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-fg"
                    @click="editingMemberKey = null"
                  >
                    Batal
                  </button>
                </div>
              </div>
              <div v-else class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  class="min-h-[40px] flex flex-wrap items-center gap-x-2 gap-y-0.5 text-left hover:opacity-80"
                  title="Ketik untuk sunting nama atau nombor"
                  @click="startEditMember(c.id, m)"
                >
                  <span class="font-medium text-fg underline decoration-dotted underline-offset-2">{{ m.name }}</span>
                  <span class="text-muted">{{ m.masked_phone || (m.lid ? "ID WhatsApp dipautkan" : "-") }}</span>
                  <span v-if="m.paid_until" class="rounded bg-accent-soft px-1.5 py-0.5 text-accent">
                    Valid till {{ m.paid_until }}
                  </span>
                </button>
                <button
                  type="button"
                  class="min-h-[40px] px-2 text-danger hover:underline"
                  @click="api.removeKutipanMember(c.id, m.id).then(load)"
                >
                  Buang
                </button>
              </div>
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

        <!-- Status list preview (live from Akaun bayaran form) -->
        <div class="space-y-1">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-muted">Pratonton senarai group</h3>
          <pre class="whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 p-3 text-xs text-fg">{{ livePreviewText(c) }}</pre>
        </div>

        <!-- Akaun bayaran (Task 083, above Tetapan bot) -->
        <div class="space-y-3 rounded-xl border border-line bg-surface-2 p-3 sm:p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-xs font-semibold uppercase tracking-wide text-fg">Akaun bayaran</h3>
              <p class="text-[11px] text-muted">Sehingga 3 akaun bank / QR DuitNow. Nama pemegang &amp; 4 digit terakhir disemak automatik pada resit.</p>
            </div>
            <button
              v-if="(payAccountsDraft[c.id]?.length ?? 0) < 3"
              type="button"
              class="min-h-[40px] rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:border-accent"
              @click="addPayAccountRow(c.id)"
            >
              + Akaun
            </button>
          </div>

          <!-- Account rows (up to 3) -->
          <div v-if="payAccountsDraft[c.id]?.length" class="space-y-3">
            <div
              v-for="(acc, aIdx) in payAccountsDraft[c.id]"
              :key="acc.id"
              class="space-y-2.5 rounded-lg border border-line bg-surface p-3"
            >
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label class="block text-[11px] text-muted">
                  Label (cth: Maybank Siti)
                  <input
                    v-model="acc.label"
                    maxlength="40"
                    placeholder="Maybank Siti"
                    class="mt-1 min-h-[40px] w-full rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg"
                  />
                </label>
                <label class="block text-[11px] text-muted">
                  Bank
                  <input
                    v-model="acc.bank"
                    maxlength="40"
                    placeholder="Maybank / CIMB / DuitNow"
                    class="mt-1 min-h-[40px] w-full rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg"
                  />
                </label>
                <label class="block text-[11px] text-muted">
                  No. akaun
                  <input
                    v-model="acc.account_no"
                    maxlength="40"
                    placeholder="1234567890"
                    class="mt-1 min-h-[40px] w-full rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg"
                  />
                </label>
                <label class="block text-[11px] text-muted">
                  Nama pemegang akaun
                  <input
                    v-model="acc.holder"
                    maxlength="80"
                    placeholder="Siti Ahmad"
                    class="mt-1 min-h-[40px] w-full rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg"
                  />
                </label>
              </div>

              <!-- QR thumbnail + upload/remove + Save/Remove account -->
              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div class="flex flex-wrap items-center gap-2">
                  <a
                    v-if="acc.qr_upload_id"
                    :href="api.uploadUrl(acc.qr_upload_id)"
                    target="_blank"
                    class="shrink-0"
                  >
                    <img
                      :src="api.uploadUrl(acc.qr_upload_id)"
                      :alt="`QR ${acc.label || 'bayaran'}`"
                      class="h-14 w-14 rounded-lg border border-line object-cover bg-surface-2"
                    />
                  </a>
                  <label class="inline-flex min-h-[40px] cursor-pointer items-center rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs font-medium text-fg hover:border-accent">
                    <span>{{ uploadingQrKey === `${c.id}:${acc.id}` ? "Memuat naik..." : acc.qr_upload_id ? "Tukar QR" : "Muat naik QR" }}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      class="sr-only"
                      @change="onQrFileSelected(c, acc, $event)"
                    />
                  </label>
                  <button
                    v-if="acc.qr_upload_id"
                    type="button"
                    class="min-h-[40px] rounded-lg border border-danger/40 bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger"
                    @click="removeQr(acc)"
                  >
                    Buang QR
                  </button>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="min-h-[40px] rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink disabled:opacity-50"
                    :disabled="savingAccountsId === c.id"
                    @click="savePayAccounts(c)"
                  >
                    Simpan
                  </button>
                  <button
                    type="button"
                    class="min-h-[40px] rounded-lg border border-danger/40 bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger"
                    @click="removePayAccount(c, aIdx)"
                  >
                    Buang
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Legacy payee_line shown ONLY when there are no accounts -->
          <div v-else class="space-y-2">
            <label class="block text-xs text-muted">
              Teks bayaran (lama)
              <input
                v-model="legacyPayeeDraft[c.id]"
                maxlength="300"
                placeholder="Maybank 1234567890 (Siti Ahmad)"
                class="mt-1 min-h-[42px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-fg"
              />
            </label>
            <button
              type="button"
              class="min-h-[40px] rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink disabled:opacity-50"
              :disabled="savingAccountsId === c.id"
              @click="savePayAccounts(c)"
            >
              Simpan
            </button>
          </div>

          <!-- Switch: Hantar gambar QR dalam group -->
          <label class="flex min-h-[40px] items-center gap-2.5 text-xs text-fg cursor-pointer select-none">
            <input
              type="checkbox"
              class="h-4 w-4"
              :checked="c.options.send_qr !== false"
              @change="toggleOption(c, 'send_qr', ($event.target as HTMLInputElement).checked)"
            />
            <span>Hantar gambar QR dalam group</span>
          </label>
        </div>

        <!-- Tetapan bot checklist (Update 2026-12-05) -->
        <div class="space-y-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Tetapan bot</h3>
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
            <label class="flex flex-wrap items-center gap-2 font-medium" :for="`batch-${c.id}`">
              <span>Kemas kini senarai selepas</span>
              <select
                :id="`batch-${c.id}`"
                class="min-h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--fg)]"
                :value="c.batch_minutes"
                @change="updateBatchMinutes(c, Number(($event.target as HTMLSelectElement).value))"
              >
                <option :value="0">Segera (0 minit)</option>
                <option :value="5">5 minit</option>
                <option :value="15">15 minit</option>
                <option :value="30">30 minit</option>
                <option :value="60">1 jam</option>
              </select>
            </label>
            <span v-if="c.list_due_at" class="text-xs font-medium text-[var(--accent)]">
              Senarai group akan dikemas kini ~{{ fmtDueTime(c.list_due_at) }}
            </span>
          </div>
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
