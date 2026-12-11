<script setup lang="ts">
import { computed, ref } from "vue";
import { Check, Eye, Pencil, RefreshCw } from "lucide-vue-next";
import { renderMarkdown } from "../../markdown.ts";

const props = defineProps<{
  modelValue: string;
  saveStatus: "idle" | "saving" | "saved" | "error";
  saveError: string | null;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "retry"): void;
}>();

const preview = ref(false);

const renderedHtml = computed(() => renderMarkdown(props.modelValue || "_Belum ada nota lagi._"));

function onInput(e: Event) {
  emit("update:modelValue", (e.target as HTMLTextAreaElement).value);
}
</script>

<template>
  <div class="card flex flex-col gap-3 p-4">
    <div class="flex items-center justify-between gap-2">
      <div>
        <div class="sign text-[11px] text-accent">Nota aku</div>
        <div class="text-xs text-muted">
          <span v-if="saveStatus === 'saving'">Menyimpan…</span>
          <span v-else-if="saveStatus === 'saved'" class="inline-flex items-center gap-1 text-accent font-medium">
            <Check :size="12" /> Disimpan ✓
          </span>
          <span v-else-if="saveStatus === 'error'" class="text-danger">
            {{ saveError || "Tak dapat simpan, cuba lagi" }}
          </span>
          <span v-else>Auto-simpan 1 saat selepas berhenti menaip</span>
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          v-if="saveStatus === 'error'"
          type="button"
          class="btn btn-sm min-h-10 border-danger/40 text-danger"
          @click="emit('retry')"
        >
          <RefreshCw :size="13" />
          <span>Cuba lagi</span>
        </button>
        <div class="inline-flex rounded-lg border border-line bg-surface-2 p-0.5" role="tablist" aria-label="Mod nota">
          <button
            type="button"
            class="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors"
            :class="!preview ? 'bg-surface text-fg shadow-xs' : 'text-muted hover:text-fg'"
            :aria-selected="!preview"
            @click="preview = false"
          >
            <Pencil :size="12" />
            <span>Sunting</span>
          </button>
          <button
            type="button"
            class="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors"
            :class="preview ? 'bg-surface text-fg shadow-xs' : 'text-muted hover:text-fg'"
            :aria-selected="preview"
            @click="preview = true"
          >
            <Eye :size="12" />
            <span>Pratonton</span>
          </button>
        </div>
      </div>
    </div>

    <textarea
      v-if="!preview"
      :value="modelValue"
      rows="9"
      maxlength="20000"
      placeholder="Tulis nota kau sendiri di sini (sokong **tebal**, senarai `-`, tajuk `#`)…"
      class="input min-h-48 w-full resize-y font-sans text-sm leading-relaxed"
      aria-label="Nota aku"
      @input="onInput"
    />

    <!-- renderMarkdown escapes raw HTML first (safe) -->
    <div
      v-else
      class="notes-md min-h-48 rounded-xl border border-line bg-surface-2/50 p-4 text-sm leading-relaxed text-fg"
      v-html="renderedHtml"
    />

    <div class="flex justify-between text-[11px] font-mono text-faint">
      <span>Sokong **tebal**, `kod`, `-` senarai, `#` tajuk</span>
      <span>{{ modelValue.length }} / 20000</span>
    </div>
  </div>
</template>

<style scoped>
.notes-md :deep(h1),
.notes-md :deep(h2),
.notes-md :deep(h3) {
  font-weight: 700;
  color: var(--fg);
  margin-top: 0.75rem;
  margin-bottom: 0.35rem;
}
.notes-md :deep(h1):first-child,
.notes-md :deep(h2):first-child,
.notes-md :deep(h3):first-child {
  margin-top: 0;
}
.notes-md :deep(h1) { font-size: 1rem; }
.notes-md :deep(h2) { font-size: 0.9375rem; }
.notes-md :deep(h3) { font-size: 0.875rem; }
.notes-md :deep(p) {
  margin-bottom: 0.55rem;
}
.notes-md :deep(p:last-child) {
  margin-bottom: 0;
}
.notes-md :deep(ul) {
  list-style: disc;
  padding-left: 1.25rem;
  margin-bottom: 0.55rem;
}
.notes-md :deep(li) {
  margin-bottom: 0.3rem;
}
.notes-md :deep(strong) {
  font-weight: 700;
  color: var(--fg);
}
.notes-md :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.82em;
  padding: 0.1rem 0.35rem;
  border-radius: 0.375rem;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--accent);
}
</style>
