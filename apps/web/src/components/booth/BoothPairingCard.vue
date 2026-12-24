<script setup lang="ts">
import { Check, CircleCheck, Copy, KeyRound, LoaderCircle, RefreshCw, X } from "lucide-vue-next";

defineProps<{
  pairing: { code: string; expires_at: string };
  pairedId: string | null;
  pairedName: string;
  secondsLeft: number;
  countdown: string;
  hubUrl: string;
  authMode: string;
  copied: boolean;
}>();

const emit = defineEmits<{
  close: [];
  copyUrl: [];
  regenerate: [];
}>();
</script>

<template>
  <section class="card-raised mb-6 overflow-hidden" aria-labelledby="bt-pair">
    <!-- Success state: celebratory yet calm -->
    <div
      v-if="pairedId"
      class="flex flex-col items-start gap-4 border-l-4 border-accent bg-accent-soft/40 p-5 sm:flex-row sm:items-center sm:p-6"
      role="status"
    >
      <div class="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
        <CircleCheck :size="26" class="shrink-0" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="sign text-accent">Sambungan berjaya</div>
        <h2 id="bt-pair" class="mt-1 text-lg font-semibold text-fg">{{ pairedName }} dah disambung</h2>
        <p class="mt-1 text-sm text-muted">Status, setting dan gambar booth akan muncul secara automatik dalam beberapa saat.</p>
      </div>
      <button class="btn btn-primary min-h-10 max-sm:w-full" @click="emit('close')">Selesai</button>
    </div>

    <!-- Active pairing flow -->
    <div v-else class="p-5 sm:p-6">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <div class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <KeyRound :size="18" class="shrink-0" />
          </div>
          <div>
            <div class="sign text-accent">Sambung booth baru</div>
            <p class="text-xs text-muted">Pegang telefon sebelah tablet dan masukkan kod di bawah</p>
          </div>
        </div>
        <button class="btn btn-ghost btn-sm min-h-10 min-w-10 shrink-0" aria-label="Tutup kod pairing" @click="emit('close')">
          <X :size="16" class="shrink-0" />
        </button>
      </div>

      <!-- Large scannable code display -->
      <div class="mt-4 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface-2/60 px-4 py-6 text-center">
        <span class="label mb-1">Kod pairing sekali guna</span>
        <h2
          id="bt-pair"
          class="select-all whitespace-nowrap font-mono text-3xl font-bold tracking-[0.18em] text-fg sm:text-5xl sm:tracking-[0.28em]"
          :class="!secondsLeft ? 'text-faint line-through' : ''"
        >
          {{ pairing.code }}
        </h2>
        <div class="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span
            class="chip font-mono text-xs"
            :class="secondsLeft ? 'border-line bg-surface text-muted' : 'border-danger/30 bg-danger-soft text-danger'"
          >
            <span class="size-2 shrink-0 rounded-full" :class="secondsLeft ? 'animate-pulse bg-signal' : 'bg-danger'" />
            {{ secondsLeft ? `Tamat dalam ${countdown}` : "Tamat tempoh" }}
          </span>
          <button v-if="!secondsLeft" class="btn btn-primary btn-sm min-h-10" @click="emit('regenerate')">
            <RefreshCw :size="14" class="shrink-0" /> Buat kod baru
          </button>
        </div>
      </div>

      <!-- 1-2-3 steps -->
      <ol class="mt-5 space-y-3.5 text-sm">
        <li class="flex items-start gap-3">
          <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-xs font-bold text-accent">1</span>
          <span class="min-w-0 pt-0.5 text-fg">
            Di tablet: ketuk penjuru kiri atas 5 kali → masukkan PIN → tab <b>Booth</b> → <b>MyOfis (kawalan jauh)</b>.
          </span>
        </li>
        <li class="flex items-start gap-3">
          <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-xs font-bold text-accent">2</span>
          <div class="min-w-0 flex-1 pt-0.5">
            <span class="text-fg">Isi <b>URL MyOfis</b> di bawah dan <b>kod pairing</b> di atas:</span>
            <div class="mt-2 flex min-w-0 items-stretch overflow-hidden rounded-lg border border-line-strong bg-sunken/70">
              <code class="min-w-0 flex-1 truncate border-0 bg-transparent px-3 py-2.5 text-xs text-fg">{{ hubUrl }}</code>
              <button
                class="flex min-h-10 shrink-0 items-center gap-1.5 border-l border-line-strong bg-surface px-3.5 text-xs font-medium text-fg transition-colors hover:bg-surface-2"
                @click="emit('copyUrl')"
              >
                <component :is="copied ? Check : Copy" :size="14" class="shrink-0" :class="copied ? 'text-accent' : 'text-muted'" />
                {{ copied ? "Disalin" : "Salin URL" }}
              </button>
            </div>
          </div>
        </li>
        <li v-if="authMode === 'cf-access'" class="flex items-start gap-3">
          <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-xs font-bold text-accent">3</span>
          <span class="min-w-0 pt-0.5 text-fg">
            Buka <b>Cloudflare Access (Service Token)</b> dan isi Client ID + Client Secret (token yang sama dengan runner, polisi "Runners").
          </span>
        </li>
      </ol>

      <div v-if="secondsLeft" class="mt-4 flex items-center gap-2 border-t border-line pt-3.5 text-xs text-muted" role="status">
        <LoaderCircle :size="14" class="shrink-0 animate-spin text-accent" />
        <span>Menunggu tablet booth menyambung…</span>
      </div>
    </div>
  </section>
</template>
