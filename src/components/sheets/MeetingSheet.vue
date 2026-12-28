<script setup lang="ts">
// 會議室：SA 規劃的架構（給局長看圖）＋ 局務會議的紀錄（定下來的規則）
import { computed } from 'vue'
import { DECISIONS } from '../../domain/decisions'
import { stageText } from '../../domain/flow'
import { useOfficeStore } from '../../stores/office'
import { useOffice } from '../../composables/useOffice'
import MermaidView from '../MermaidView.vue'
import DesignView from '../DesignView.vue'

const store = useOfficeStore()
const office = useOffice()
const plans = computed(() => store.flows.filter(f => f.sa.plan).sort((a, b) => (a.stage === 'review' ? -1 : 0) - (b.stage === 'review' ? -1 : 0) || b.updatedAt.localeCompare(a.updatedAt)))
</script>

<template>
  <h3 id="sheetTitle">會議室</h3>

  <template v-if="plans.length">
    <h4>專案架構</h4>
    <section v-for="f in plans" :key="f.id" class="plan">
      <h4>「{{ f.project }}」<span class="when">{{ f.dept }}科・第 {{ f.sa.rev }} 版・{{ stageText(f, store.chiefReports) }}</span></h4>
      <p v-if="f.stage === 'review'" class="ro">看完到 1F 交流區的卡片按「同意」，或回覆要改的地方。
        <button class="btn link-plain" type="button" @click="office.close(); office.go('tea'); office.openLounge()">去交流區</button></p>
      <h5>技術棧</h5>
      <pre class="stack">{{ f.sa.plan!.stack }}</pre>
      <h5>架構說明</h5>
      <pre class="stack">{{ f.sa.plan!.summary }}</pre>
      <h5>架構圖</h5>
      <MermaidView :code="f.sa.plan!.arch" :label="f.project + ' 架構圖'" />
      <template v-if="f.sa.plan!.flow">
        <h5>流程圖</h5>
        <MermaidView :code="f.sa.plan!.flow" :label="f.project + ' 流程圖'" />
      </template>
      <template v-if="f.dev && f.dev.tasks.some(t => t.role === 'design')">
        <h5>設計稿 <span class="when">{{ f.dev.design === 'approved' ? '已同意' : f.dev.design === 'review' ? '等你同意' : '設計中' }}</span></h5>
        <DesignView v-if="f.dev.design !== 'todo'" :id="f.id" :project="f.project" />
      </template>
      <details v-if="f.pm.requirements">
        <summary>PM 的需求文件</summary>
        <pre class="stack">{{ f.pm.requirements }}</pre>
      </details>
    </section>
  </template>

  <h4>局務會議紀錄</h4>
  <p class="ro">局務會議定下來的規則。之後討論出新的決定，會繼續記在這裡。</p>
  <section v-for="d in DECISIONS" :key="d.topic" class="minutes">
    <h4>{{ d.topic }}<span class="when">{{ d.date }}</span></h4>
    <ol>
      <li v-for="x in d.items" :key="x">{{ x }}</li>
    </ol>
  </section>
</template>
