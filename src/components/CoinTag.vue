<script setup lang="ts">
defineProps<{ n: number; label?: string }>()
</script>

<template>
  <span class="coin" :aria-label="`${n} 金幣`"><i />{{ label ?? '' }}{{ n }}</span>
</template>
