<script setup lang="ts">
// 會議室：局務會議的紀錄（定下來的規則）
import { DECISIONS } from '../../domain/decisions'
</script>

<template>
  <h3 id="sheetTitle">會議室</h3>
  <p class="ro">局務會議定下來的規則。之後討論出新的決定，會繼續記在這裡。</p>
  <section v-for="d in DECISIONS" :key="d.topic" class="minutes">
    <h4>{{ d.topic }}<span class="when">{{ d.date }}</span></h4>
    <ol>
      <li v-for="x in d.items" :key="x">{{ x }}</li>
    </ol>
  </section>
</template>
