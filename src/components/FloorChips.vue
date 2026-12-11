<script setup lang="ts">
import type { Chip } from '../bridge'

defineProps<{ chips: Chip[]; small?: boolean; label: string }>()
const emit = defineEmits<{ go: [id: string] }>()
</script>

<template>
  <div class="chips" :class="{ small }" role="group" :aria-label="label">
    <button v-for="c in chips" :key="c.id" class="chip" type="button" :aria-pressed="c.on" @click="emit('go', c.id)">
      <span v-if="c.color" class="sw" :style="{ background: c.color }" />{{ c.label }}
    </button>
  </div>
</template>
