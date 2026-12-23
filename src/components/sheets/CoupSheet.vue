<script setup lang="ts">
import { useOffice } from '../../composables/useOffice'

// 點副局長：要不要讓他暫代局長職務（按「是」小劇場就開演，見 three/coup.ts）
const office = useOffice()
function yes() { office.close(); office.coup() }
</script>

<template>
  <h3 id="sheetTitle">是否暫代局長職務？</h3>
  <div class="coup-acts">
    <button class="btn primary" @click="yes">是</button>
    <button class="btn" @click="office.close()">否</button>
  </div>
</template>

<style scoped>
.coup-acts { display: flex; gap: 10px; margin-top: 12px; }
.coup-acts .btn { flex: 1; }
</style>
