<script setup lang="ts">
import type { BoothCatalog } from "../../api/http.ts";

/** Small drawing of a print layout from its photo slots (millimetres). */
const props = defineProps<{ template: BoothCatalog["templates"][number] }>();
</script>

<template>
  <svg
    v-if="props.template.slots?.length && props.template.w && props.template.h"
    :viewBox="`0 0 ${props.template.w} ${props.template.h}`"
    class="max-h-full max-w-full rounded-sm border border-line bg-surface-2/60 shadow-2xs"
    aria-hidden="true"
  >
    <rect
      v-for="(s, i) in props.template.slots"
      :key="i"
      :x="s[0]"
      :y="s[1]"
      :width="s[2]"
      :height="s[3]"
      :transform="s[4] ? `rotate(${s[4]} ${s[0] + s[2] / 2} ${s[1] + s[3] / 2})` : undefined"
      rx="1.5"
      class="fill-current opacity-45"
    />
  </svg>
</template>
