<script setup lang="ts">
// 開發角色（設計、資料庫、後端、前端）：現在手上的任務、最近改的檔案、測試結果
import { computed } from 'vue'
import { currentTask, DEV_STATUS, roleName } from '../../domain/flow'
import type { FlowRole } from '../../domain/types'
import { useOfficeStore } from '../../stores/office'

const props = defineProps<{ dept: string; role: string }>()
const store = useOfficeStore()
const role = computed(() => props.role as FlowRole)
const cur = computed(() => currentTask(store.flows, props.dept, role.value))
const mine = computed(() => store.flows.filter(f => f.dept === props.dept && f.dev).flatMap(f => f.dev!.tasks.filter(t => t.role === role.value).map(t => ({ ...t, project: f.project }))))
const waitName = computed(() => (cur.value?.task.waitFor ? roleName(props.dept, cur.value.task.waitFor) : ''))
</script>

<template>
  <h3 id="sheetTitle">{{ dept }}科 {{ roleName(dept, role) }}</h3>
  <p v-if="!mine.length" class="hint">現在沒有任務。架構同意後，SA 會切成小功能分給大家。</p>
  <template v-else>
    <section v-if="cur" class="role-now">
      <h4>現在：{{ cur.task.title }} <span class="st" :class="cur.task.status">{{ DEV_STATUS[cur.task.status] }}</span></h4>
      <p class="hint">專案：{{ cur.flow.project }}<template v-if="cur.task.status === 'waiting' && waitName">・在等{{ waitName }}做完再串接</template></p>
      <p v-if="cur.task.note" class="note">{{ cur.task.note }}</p>
      <p class="detail">{{ cur.task.detail }}</p>
      <template v-if="cur.task.files?.length">
        <h4>最近改的檔案</h4>
        <ul class="files"><li v-for="x in cur.task.files" :key="x"><code>{{ x }}</code></li></ul>
      </template>
      <template v-if="cur.task.test">
        <h4>測試結果 <span class="st" :class="cur.task.test.ok ? 'done' : 'failed'">{{ cur.task.test.ok ? '通過' : '沒過' }}</span></h4>
        <pre class="out">{{ cur.task.test.out }}</pre>
      </template>
    </section>
    <h4>全部任務</h4>
    <ul class="role-tasks">
      <li v-for="t in mine" :key="t.id"><span class="st" :class="t.status">{{ DEV_STATUS[t.status] }}</span>{{ t.title }}<small>・{{ t.project }}</small></li>
    </ul>
  </template>
</template>
