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
import SetupWizard from './components/SetupWizard.vue'
import { isLocal, loadSetup, setup } from './composables/useLocal'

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

onBeforeUnmount(() => {
  office.value?.dispose()
  mask?.off()
  ACT.forEach(e => window.removeEventListener(e, activity))
})
onMounted(async () => {
  await ensureRuntime()
  if (isLocal.value) await loadSetup().catch(e => console.error('[setup]', e)) // 本機版：沒設定過就跳出設定精靈
  office.value = mountOffice({ stage: stage.value!, store }) // 先蓋大樓，資料到了再補人
  mask = createTextMask(document.getElementById('app')!)
  watch(masked, on => {
    if (on) { mask!.on(); office.value?.openGate() } else mask!.off()
  }, { immediate: true })
  ACT.forEach(e => window.addEventListener(e, activity, { passive: true }))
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
  <SetupWizard v-if="setup.open" />
</template>
