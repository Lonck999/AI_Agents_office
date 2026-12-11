<script setup lang="ts">
// 分類（1F 佈告欄旁的企鵝）：問幾個問題決定新專案歸哪個科室，最後確認科室和 repo 名稱才建到 GitHub
import { computed, onMounted, ref, watch } from 'vue'
import { api } from '../../runtime/api'
import { repoNameError } from '../../domain/rules'
import { sortingFlow, STAGE_TEXT } from '../../domain/flow'
import { useOfficeStore } from '../../stores/office'
import { useOffice } from '../../composables/useOffice'

const store = useOfficeStore()
const office = useOffice()
const flow = computed(() => sortingFlow(store.flows))
const text = ref('')
const err = ref('')
const sending = ref(false)

// 確認科室和 repo：預設用分類提議的
const dept = ref('')
const newDept = ref(false)
const repoName = ref('')
watch(() => flow.value?.sort.proposal, p => {
  if (!p) return
  dept.value = p.dept; newDept.value = p.isNew; repoName.value = p.repoName
}, { immediate: true })
const repoErr = computed(() => (repoName.value ? repoNameError(repoName.value) : ''))

onMounted(() => { if (flow.value) api('/flow/seen', { id: flow.value.id }).catch(() => {}) })
watch(() => flow.value?.id, id => { if (id) api('/flow/seen', { id }).catch(() => {}) })

async function call(path: string, body: object) {
  if (!store.isUnlocked) { office.openGate(); return false }
  sending.value = true; err.value = ''
  try { await api(path, body); return true } catch (e) { err.value = (e as Error).message; return false } finally { sending.value = false }
}
async function answer() {
  if (!flow.value || !text.value.trim()) return
  if (await call('/flow/sort', { id: flow.value.id, text: text.value })) text.value = ''
}
async function confirm() {
  const f = flow.value; if (!f) return
  const d = dept.value.trim()
  if (!d) { err.value = '要選科室'; return }
  if (!store.deptList.includes(d)) { // 分類提議新科室：局長確認時才建
    const e = await store.addDept(d)
    if (e) { err.value = e; return }
  }
  if (await call('/flow/confirm', { id: f.id, dept: d, repoName: repoName.value.trim() })) office.toast(`正在建 ${repoName.value.trim()}，交給${d}科`)
}
const retry = () => flow.value && call('/flow/retry', { id: flow.value.id })
</script>

<template>
  <h3 id="sheetTitle">分類</h3>
  <p class="ro">我會問你幾個問題，決定新專案歸哪個科室。</p>

  <p v-if="!flow" class="ro">現在沒有要分類的專案。到佈告欄「＋ 新建專案」，我就會來問你。</p>
  <template v-else>
    <h4>「{{ flow.project }}」<span class="ro">・{{ STAGE_TEXT[flow.stage] }}</span></h4>
    <div class="chatlog" aria-live="polite">
      <p v-for="(m, i) in flow.sort.msgs" :key="i" class="cm" :class="m.who">{{ m.text }}</p>
      <p v-if="flow.busy" class="cm ai busy">{{ flow.busy }}</p>
    </div>

    <form v-if="flow.stage === 'sort' && !flow.busy && flow.sort.msgs.at(-1)?.who === 'ai'" class="newproj" @submit.prevent="answer">
      <textarea v-model="text" rows="2" maxlength="1000" placeholder="回答分類的問題" aria-label="回答" />
      <div class="row"><button class="btn primary" type="submit" :disabled="sending || !text.trim()">回答</button></div>
    </form>

    <form v-if="flow.sort.proposal && (flow.stage === 'repo' || (flow.stage === 'creating' && flow.error))" class="newproj" @submit.prevent="confirm">
      <p>建議歸到 <b>{{ flow.sort.proposal.dept }}科</b><template v-if="flow.sort.proposal.isNew">（新科室）</template>：{{ flow.sort.proposal.reason }}</p>
      <label class="field">科室
        <select v-if="!newDept" v-model="dept" aria-label="科室"><option v-for="d in store.deptList" :key="d" :value="d">{{ d }}</option></select>
        <input v-else v-model="dept" maxlength="8" aria-label="新科室名稱">
      </label>
      <label class="field">GitHub repo 名稱（會建成私人 repo；同名的已經有就直接用）
        <input v-model="repoName" maxlength="100" spellcheck="false" aria-label="repo 名稱">
      </label>
      <p v-if="repoErr" class="ro err">{{ repoErr }}</p>
      <p class="ro">按「確認」會在你的 GitHub 建 repo、總看板加分類和第一張卡片，並把 repo 交給這個科室的科長。</p>
      <div class="row"><button class="btn primary" type="submit" :disabled="sending || !!flow.busy || !repoName.trim() || !!repoErr">確認</button></div>
    </form>

    <p v-if="flow.error" class="ro err" role="alert">{{ flow.error }} <button class="btn link-plain" type="button" :disabled="!!flow.busy" @click="retry">再試一次</button></p>
  </template>
  <p v-if="err" class="ro err" role="alert">{{ err }}</p>
</template>
