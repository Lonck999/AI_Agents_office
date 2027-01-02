<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { useOffice } from '../composables/useOffice'
import { sheet } from '../bridge'
import ItemSheet from './sheets/ItemSheet.vue'
import LoungeSheet from './sheets/LoungeSheet.vue'
import BoardSheet from './sheets/BoardSheet.vue'
import MineSheet from './sheets/MineSheet.vue'
import SendSheet from './sheets/SendSheet.vue'
import WallSheet from './sheets/WallSheet.vue'
import GuideSheet from './sheets/GuideSheet.vue'
import GateSheet from './sheets/GateSheet.vue'
import FloorSheet from './sheets/FloorSheet.vue'
import ArchiveSheet from './sheets/ArchiveSheet.vue'
import ChiefSheet from './sheets/ChiefSheet.vue'
import MeetingSheet from './sheets/MeetingSheet.vue'
import SortSheet from './sheets/SortSheet.vue'
import TasksSheet from './sheets/TasksSheet.vue'
import RoleSheet from './sheets/RoleSheet.vue'
import CookSheet from './sheets/CookSheet.vue'
import StockSheet from './sheets/StockSheet.vue'
import CoupSheet from './sheets/CoupSheet.vue'

const office = useOffice()

const views: Record<string, Component> = {
  item: ItemSheet, lounge: LoungeSheet, board: BoardSheet, mine: MineSheet,
  send: SendSheet, wall: WallSheet, guide: GuideSheet, gate: GateSheet, floor: FloorSheet, archive: ArchiveSheet, chief: ChiefSheet, meeting: MeetingSheet, sort: SortSheet, role: RoleSheet, tasks: TasksSheet, coup: CoupSheet, stock: StockSheet, cook: CookSheet,
}

const panel = ref<HTMLElement | null>(null)
watch(() => sheet.value?.key, async k => { if (k) { await nextTick(); panel.value?.focus() } })

const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && sheet.value) office.close() }
onMounted(() => addEventListener('keydown', onKey))
onBeforeUnmount(() => removeEventListener('keydown', onKey))
</script>

<template>
  <!-- 打開：背景淡入、視窗從下方滑上來；關掉反過來 -->
  <Transition name="fade">
    <div v-if="sheet" class="scrim" @click="office.close()" />
  </Transition>
  <Transition name="slide-up">
    <section v-if="sheet" ref="panel" class="sheet" :data-nomask="sheet.type === 'gate' ? '' : undefined" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" tabindex="-1">
      <div class="grab" />
      <component :is="views[sheet.type]" :key="sheet.key" v-bind="sheet.props" />
    </section>
  </Transition>
</template>
