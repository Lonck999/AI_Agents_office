<script setup lang="ts">
import { toastMsg } from '../bridge'
</script>

<template>
  <div v-if="toastMsg" class="toast" role="status">{{ toastMsg }}</div>
</template>
