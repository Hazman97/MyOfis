<script setup lang="ts">
import { computed, onMounted } from "vue";
import { RouterLink } from "vue-router";
import { ArrowLeft, Calendar, Sparkles } from "lucide-vue-next";
import { allNetworkCards } from "../../learn/network/index.ts";
import { useLearnStore } from "../../learn/store.ts";
import FlashcardDeck, { type DeckCardItem } from "../../components/learn/FlashcardDeck.vue";

const learn = useLearnStore();

onMounted(() => {
  void learn.load();
});

const cardLookup = computed(() => {
  const m = new Map<string, ReturnType<typeof allNetworkCards>[number]>();
  for (const c of allNetworkCards()) m.set(c.id, c);
  return m;
});

const dueDeck = computed<DeckCardItem[]>(() => {
  const out: DeckCardItem[] = [];
  for (const d of learn.dueToday) {
    const meta = cardLookup.value.get(d.id);
    if (!meta) continue;
    out.push({
      id: meta.id,
      front: meta.front,
      back: meta.back,
      hint: meta.hint,
      box: d.box,
      lessonTitle: meta.lessonTitle,
    });
  }
  return out;
});

const totalTracked = computed(() => Object.keys(learn.state.cards).length);

function onAnswer(cardId: string, remembered: boolean) {
  learn.answerCard(cardId, remembered);
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-6 pb-10">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <RouterLink to="/learn" class="btn btn-ghost btn-sm min-h-10">
        <ArrowLeft :size="15" />
        <span>Kembali ke Laluan</span>
      </RouterLink>
      <span class="chip font-mono text-xs">
        Kad aktif: {{ totalTracked }} · Hari ini: {{ dueDeck.length }}
      </span>
    </div>

    <header class="text-center space-y-1">
      <div class="inline-flex items-center gap-1.5 text-accent">
        <Sparkles :size="18" />
        <span class="sign text-xs">ULANG KAJI · LEITNER</span>
      </div>
      <h1 class="text-2xl font-bold tracking-tight text-fg">Kad Imbasan Hari Ini</h1>
      <p class="text-sm text-muted">
        Ingat → naik satu kotak (1, 2, 4, 8, 16, 32 hari). Tak ingat → kembali ke kotak 1 esok.
      </p>
    </header>

    <FlashcardDeck
      v-if="dueDeck.length > 0"
      :cards="dueDeck"
      @answer="onAnswer"
    />

    <!-- All done state -->
    <div v-else class="card mx-auto max-w-lg p-8 text-center space-y-4">
      <div class="text-3xl" aria-hidden="true">🎉</div>
      <h2 class="text-xl font-bold text-fg">Siap untuk hari ini 🎉</h2>
      <p v-if="learn.nextDue" class="inline-flex items-center gap-1.5 text-sm text-muted">
        <Calendar :size="15" class="text-accent" />
        <span>Ulang kaji seterusnya: <strong class="font-mono text-fg">{{ learn.nextDue }}</strong></span>
      </p>
      <p v-else class="text-sm text-muted">
        Belum ada kad dalam dek lagi. Habiskan satu pelajaran dan tekan <strong>Tandakan selesai</strong> untuk masukkan kadnya ke sini.
      </p>
      <div class="pt-2">
        <RouterLink to="/learn" class="btn btn-primary min-h-10">
          Teruskan belajar
        </RouterLink>
      </div>
    </div>
  </div>
</template>
