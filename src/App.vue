<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { mountOffice, type OfficeApi } from './three'
import { ensureRuntime, runtimeMode } from './runtime'
import { view } from './bridge'
import { OfficeKey } from './composables/useOffice'
import { useOfficeStore } from './stores/office'
import TopBar from './components/TopBar.vue'
import DockBar from './components/DockBar.vue'
import LabelLayer from './components/LabelLayer.vue'
import EmptyState from './components/EmptyState.vue'
import SheetHost from './components/SheetHost.vue'
import ToastMsg from './components/ToastMsg.vue'
import { createTextMask } from './composables/useTextMask'
import { sheet, ui } from './bridge'
import LoginGate from './components/LoginGate.vue'
import { gate, isLocal, loadSetup, needsLogin } from './composables/useLocal'
import { watchChiefRequests } from './composables/useChiefNotify'

const store = useOfficeStore()
const snapAt = window.__OFFICE_SNAPSHOT__ ? new Date(window.__OFFICE_SNAPSHOT__.at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const stage = ref<HTMLElement | null>(null)
const office = shallowRef<OfficeApi | null>(null)
// 引擎 onMounted 才啟動，先 provide 一個轉接的 Proxy，子元件拿到的永遠是最新的引擎
provide(OfficeKey, new Proxy({} as OfficeApi, { get: (_, k) => office.value && Reflect.get(office.value, k) }))

// 設了密碼又鎖著：畫面上所有的字變問號，並直接跳出刷卡視窗（那個視窗不遮）
const masked = computed(() => store.isHost && store.doorState === 'locked')
const activity = () => store.touch()
const ACT = ['pointerdown', 'keydown', 'wheel'] as const
let mask: ReturnType<typeof createTextMask> | null = null

// 還沒登入：只能開服務大廳（使用說明＋連接 AI 與 GitHub），其他視窗一律不開，改跳回提示框；服務大廳關掉也一樣
watch(sheet, (s, old) => {
  if (!needsLogin.value) return
  if (s && s.type !== 'guide') { ui.close(); gate.hidden = false }
  else if (!s && old?.type === 'guide') gate.hidden = false
})

onBeforeUnmount(() => {
  office.value?.dispose()
  mask?.off()
  ACT.forEach(e => window.removeEventListener(e, activity))
})
onMounted(async () => {
  await ensureRuntime()
  if (isLocal.value) await loadSetup().catch(e => console.error('[setup]', e)) // 本機版：沒登入 AI 和 GitHub 就只能去 1F 服務台
  office.value = mountOffice({ stage: stage.value!, store }) // 先蓋大樓，資料到了再補人
  mask = createTextMask(document.getElementById('app')!)
  watch(masked, on => {
    if (on) { mask!.on(); office.value?.openGate() } else mask!.off()
  }, { immediate: true })
  ACT.forEach(e => window.addEventListener(e, activity, { passive: true }))
  // 科長請求合併：跳桌面通知，點了打開那個科長
  if (isLocal.value) watchChiefRequests(() => store.chiefReports, r => office.value?.openChief(r.dept))
  const firstVisit = !localStorage.getItem('jo_guided')
  const { owner } = await store.connect()
  if (firstVisit && !owner && !isLocal.value) setTimeout(() => office.value?.openGuide(), 1200)
})
</script>

<template>
  <div ref="stage" id="stage" aria-hidden="true" />
  <template v-if="office && view">
    <LabelLayer :compact="view.compact" />
    <TopBar :view="view" />
    <div v-if="runtimeMode === 'snapshot'" class="snap-badge">快照・{{ snapAt }}・不會即時更新</div>
    <EmptyState v-if="store.status === 'offline'" title="看不到開發局" text="請登入 claude.ai 後再打開這個頁面。" />
    <DockBar :view="view" />
    <SheetHost />
  </template>
  <ToastMsg />
  <LoginGate v-if="office && needsLogin && !gate.hidden" />
</template>

<style>
.snap-badge { position: fixed; left: 50%; top: 64px; transform: translateX(-50%); z-index: 20; padding: 4px 12px; border-radius: 999px; background: rgba(40, 38, 35, .82); color: #fff; font-size: 13px; pointer-events: none }
</style>
