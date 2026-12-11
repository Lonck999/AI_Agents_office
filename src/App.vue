<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { mountOffice, type OfficeApi } from './three'
import { ensureRuntime } from './runtime'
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
import SetupWizard from './components/SetupWizard.vue'
import LoginGate from './components/LoginGate.vue'
import { gate, isLocal, loadSetup, needsLogin, setup } from './composables/useLocal'
import { watchChiefRequests } from './composables/useChiefNotify'

const store = useOfficeStore()
const stage = ref<HTMLElement | null>(null)
const office = shallowRef<OfficeApi | null>(null)
// 引擎 onMounted 才啟動，先 provide 一個轉接的 Proxy，子元件拿到的永遠是最新的引擎
provide(OfficeKey, new Proxy({} as OfficeApi, { get: (_, k) => office.value && Reflect.get(office.value, k) }))

// 設了密碼又鎖著：畫面上所有的字變問號，並直接跳出刷卡視窗（那個視窗不遮）
const masked = computed(() => store.isHost && store.doorState === 'locked')
const activity = () => store.touch()
const ACT = ['pointerdown', 'keydown', 'wheel'] as const
let mask: ReturnType<typeof createTextMask> | null = null

// 還沒登入：除了服務台的設定，其他視窗一律不開，改跳回提示框
watch(sheet, s => { if (s && needsLogin.value) { ui.close(); gate.hidden = false } })
// 設定精靈關掉時還沒設定完：提示框再出來
watch(() => setup.open, open => { if (!open && needsLogin.value) gate.hidden = false })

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
  if (firstVisit && !owner) setTimeout(() => office.value?.openGuide(), 1200)
})
</script>

<template>
  <div ref="stage" id="stage" aria-hidden="true" />
  <template v-if="office && view">
    <LabelLayer :compact="view.compact" />
    <TopBar :view="view" />
    <EmptyState v-if="store.status === 'offline'" title="看不到開發局" text="請登入 claude.ai 後再打開這個頁面。" />
    <DockBar :view="view" />
    <SheetHost />
  </template>
  <ToastMsg />
  <LoginGate v-if="office && needsLogin && !gate.hidden && !setup.open" />
  <SetupWizard v-if="setup.open" />
</template>
