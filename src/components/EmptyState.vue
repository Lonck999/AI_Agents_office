<script setup lang="ts">
defineProps<{ title: string; text: string }>()
</script>

<template>
  <div id="empty">
    <div>
      <h2>{{ title }}</h2>
      <p style="margin: 0">{{ text }}</p>
    </div>
  </div>
</template>
