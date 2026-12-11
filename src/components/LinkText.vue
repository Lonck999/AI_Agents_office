<script setup lang="ts">
import { computed } from 'vue'
// 把文字裡的網址變成連結；不用 v-html，避免訪客塞 HTML
const props = defineProps<{ text?: string }>()
const parts = computed(() =>
  String(props.text ?? '').split(/(https?:\/\/\S+)/).filter(Boolean)
    .map(t => ({ t, url: /^https?:\/\//.test(t) })))
</script>

<template>
  <template v-for="(p, i) in parts" :key="i">
    <a v-if="p.url" :href="p.t" target="_blank" rel="noopener">{{ p.t }}</a>
    <template v-else>{{ p.t }}</template>
  </template>
</template>
