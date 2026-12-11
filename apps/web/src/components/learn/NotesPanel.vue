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
      <div class="flex items-center gap-1">
        <button
          v-if="saveStatus === 'error'"
          type="button"
          class="btn btn-sm min-h-10 border-danger/40 text-danger"
          @click="emit('retry')"
        >
          <RefreshCw :size="13" />
          <span>Cuba lagi</span>
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm min-h-10"
          :aria-pressed="preview"
          @click="preview = !preview"
        >
          <Pencil v-if="preview" :size="14" />
          <Eye v-else :size="14" />
          <span>{{ preview ? "Sunting" : "Pratonton" }}</span>
        </button>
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
      class="learn-md min-h-48 rounded-lg border border-line bg-surface-2/50 p-3 text-sm leading-relaxed text-fg"
      v-html="renderedHtml"
    />

    <div class="flex justify-between text-[11px] font-mono text-faint">
      <span>Markdown ringkas disokong</span>
      <span>{{ modelValue.length }} / 20000</span>
    </div>
  </div>
</template>
