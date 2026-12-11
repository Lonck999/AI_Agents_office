<script setup lang="ts">
import type { ViewModel } from '../bridge'
import { useOffice } from '../composables/useOffice'
import { useOfficeStore } from '../stores/office'

defineProps<{ view: ViewModel }>()
const office = useOffice()
const store = useOfficeStore()
const STEP = Math.PI / 4
function lounge() { office.go('tea'); office.openLounge() }
</script>

<template>
  <p class="hint">{{ view.hint }}</p>
  <div class="dock">
    <button class="rot" type="button" aria-label="向左轉" @click="office.turn(STEP)">↺</button>
    <button type="button" @click="lounge">交流區<span v-if="store.unread" class="badge-n">{{ store.unread }}</span></button>
    <button type="button" @click="office.openDesk()">
      {{ store.isHost ? '局長室' : '發任務' }}<span v-if="store.isHost && store.waitingCount" class="badge-n">{{ store.waitingCount }}</span>
    </button>
    <button class="rot" type="button" aria-label="向右轉" @click="office.turn(-STEP)">↻</button>
  </div>
</template>
