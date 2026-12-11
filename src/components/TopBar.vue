<script setup lang="ts">
import type { ViewModel } from '../bridge'
import { useOffice } from '../composables/useOffice'
import FloorChips from './FloorChips.vue'
import { useOfficeStore } from '../stores/office'
import { computed } from 'vue'

defineProps<{ view: ViewModel }>()
const office = useOffice()
const store = useOfficeStore()
const nStaff = computed(() => store.members.reduce((n, m) => n + m.items.filter(a => a.status !== 'confirmed' && a.status !== 'dismissed').length, 0))
// 科長請求合併的件數（本機版），按了打開第一個在等的科長
const waiting = computed(() => store.chiefReports.filter(r => r.state === 'request'))
function openWaiting() { const r = waiting.value[0]; if (r) office.openChief(r.dept) }
const nDone = computed(() => store.hostM.items.filter(a => a.status === 'confirmed').length)
</script>

<template>
  <header>
    <div class="bar">
      <h1>專案開發局</h1>
      <span class="room">{{ view.roomName }}</span>
      <button class="sbtn" type="button" @click="office.openGuide()">怎麼用</button>
      <button class="sbtn" type="button" :aria-pressed="view.sound !== 'off'"
        :aria-label="`聲音：${view.sound === 'fx' ? '音效開' : '靜音'}，按一下切換`" @click="office.cycleSound()">
        {{ view.sound === 'fx' ? '♪ 音效開' : '♪ 靜音' }}
      </button>
      <div class="stats" aria-live="polite">
        <button v-if="waiting.length" class="merge-chip" type="button" @click="openWaiting"><b>{{ waiting.length }}</b>件請求合併</button>
        <span><b>{{ nDone }}</b>件結案</span>
        <span><b>{{ nStaff }}</b>位承辦人在辦</span>
      </div>
    </div>
    <div v-if="store.guestPreview" class="alert">
      <p>訪客預覽中：你發的任務會真的送出，可以拿來測試。</p>
      <button type="button" @click="office.setPreview(false)">結束預覽</button>
    </div>
    <button v-if="store.isHost" class="chip addfloor" type="button" @click="office.openFloor()">新增/刪除樓層</button>
    <FloorChips v-if="view.sub" :chips="view.sub" small label="切換房間" @go="office.go" />
  </header>
</template>
