<script setup lang="ts">
// 任務牆（點電視上方的招牌）：這個科所有案子的現況，和每個角色手上的任務
import { computed, reactive, ref } from 'vue'
import { api } from '../../runtime/api'
import { DEV_STATUS, ROLE_NAME, stageText } from '../../domain/flow'
import type { Flow } from '../../domain/types'
import { useOfficeStore } from '../../stores/office'
import { useOffice } from '../../composables/useOffice'

const props = defineProps<{ dept: string }>()
const store = useOfficeStore()
const office = useOffice()
const flows = computed(() => store.flows.filter(f => f.dept === props.dept).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
const SLICE_STATUS = { todo: '還沒開始', doing: '進行中', done: '可以展示' }
/** 沒切小功能的（設計、舊資料）放第一組，後面一個小功能一組 */
const groups = (dev: Flow['dev']) => {
  const tasks = dev?.tasks || []
  return [{ slice: undefined, tasks: tasks.filter(t => !t.slice) }, ...(dev?.slices || []).map(slice => ({ slice, tasks: tasks.filter(t => t.slice === slice.id) }))].filter(g => g.tasks.length)
}
const progress = (dev: NonNullable<Flow['dev']>) => {
  const list = dev.slices || dev.tasks
  return `${list.filter(x => x.status === 'done').length}/${list.length} ${dev.slices ? '個小功能' : ''}完成`
}

// 做完的專案：回報 bug、加功能
const draft = reactive<Record<string, { kind: 'bug' | 'feature'; text: string }>>({})
const sending = ref(''), err = reactive<Record<string, string>>({})
function open(id: string, kind: 'bug' | 'feature') { draft[id] = { kind, text: draft[id]?.text || '' } }
async function send(id: string) {
  if (!store.isUnlocked) return office.openGate()
  sending.value = id; delete err[id]
  try { await api('/flow/change', { id, ...draft[id] }); delete draft[id]; office.toast('PM 收到了，有問題會到交流區問你') }
  catch (e) { err[id] = (e as Error).message } finally { sending.value = '' }
}
</script>

<template>
  <h3 id="sheetTitle">{{ dept }}科 任務牆</h3>
  <p v-if="!flows.length" class="hint">這個科還沒有案子。到 1F 佈告欄發一個新專案，PM 和 SA 會接手。</p>
  <section v-for="f in flows" :key="f.id" class="wall-flow">
    <h4>「{{ f.project }}」<span class="when">{{ stageText(f, store.chiefReports) }}<template v-if="f.dev">・{{ progress(f.dev) }}</template></span></h4>
    <p v-if="f.busy" class="hint">{{ f.busy }}</p>
    <p v-if="f.error" class="note">{{ f.error }}</p>
    <p v-if="f.change" class="hint">這次：{{ f.change.kind === 'bug' ? '修 bug' : '加功能' }}「{{ f.change.title || f.change.text }}」</p>
    <p v-if="f.dev?.pr" class="hint">PR：<a :href="f.dev.pr" target="_blank" rel="noopener noreferrer">{{ f.dev.pr }}</a></p>
    <template v-for="g in groups(f.dev)" :key="g.slice?.id || 'all'">
      <template v-if="g.slice">
        <h5>{{ g.slice.title }} <span class="when">{{ SLICE_STATUS[g.slice.status] }}</span></h5>
        <p v-if="g.slice.delivers" class="hint">做完可以：{{ g.slice.delivers }}</p>
        <p v-if="g.slice.demo" class="hint">怎麼看：{{ g.slice.demo }}</p>
        <details class="accept">
          <summary>驗收條件（{{ g.slice.accept.length }}）<template v-if="g.slice.test">・合起來測試{{ g.slice.test.ok ? '通過' : '沒過' }}</template></summary>
          <ul><li v-for="a in g.slice.accept" :key="a">{{ a }}</li></ul>
        </details>
      </template>
      <ul class="role-tasks">
        <li v-for="t in g.tasks" :key="t.id">
          <span class="st" :class="t.status">{{ DEV_STATUS[t.status] }}</span>
          <button class="btn link-plain" type="button" @click="office.openRole(dept, t.role)">{{ ROLE_NAME[t.role] }}</button>
          {{ t.title }}<small v-if="t.status === 'waiting' && t.waitFor">・等{{ ROLE_NAME[t.waitFor] }}</small>
        </li>
      </ul>
    </template>
    <p v-if="!f.dev?.tasks.length" class="hint">還沒分工：架構同意後，SA 會切成小功能，你同意切法後再分給大家。</p>
    <template v-if="f.stage === 'pr' && !f.busy">
      <div class="row">
        <button class="btn" type="button" @click="open(f.id, 'bug')">回報 bug</button>
        <button class="btn" type="button" @click="open(f.id, 'feature')">加功能</button>
      </div>
      <form v-if="draft[f.id]" class="newproj" @submit.prevent="send(f.id)">
        <textarea v-model="draft[f.id].text" rows="3" maxlength="4000" :aria-label="draft[f.id].kind === 'bug' ? '回報 bug' : '加功能'" :placeholder="draft[f.id].kind === 'bug' ? '做了什麼、看到什麼、原本應該怎樣' : '想加什麼、為什麼需要'" />
        <button class="btn primary" type="submit" :disabled="!!sending || !draft[f.id].text.trim()">{{ draft[f.id].kind === 'bug' ? '送出 bug' : '送出想加的功能' }}</button>
        <p v-if="err[f.id]" class="ro err" role="alert">{{ err[f.id] }}</p>
      </form>
    </template>
    <details v-if="f.past?.length" class="accept">
      <summary>之前做過的（{{ f.past.length }}）</summary>
      <ul><li v-for="(p, i) in f.past" :key="i"><a :href="p.pr" target="_blank" rel="noopener noreferrer">{{ p.title }}</a></li></ul>
    </details>
  </section>
</template>
