<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { OTHER_DEPT, fmt, projectStatus, repoNameError, stepProgress, suggestRepoName } from '../../domain/rules'
import type { Project, StepStatus } from '../../domain/types'
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'
import { githubReady, isLocal, openSetup, syncNow, syncState } from '../../composables/useLocal'

const office = useOffice()
const store = useOfficeStore()
const events = computed(() => store.recentEvents(24 * 7).filter(x => x.type !== 'hello').reverse())

// 專案只有自己看得到（私人資料）；朋友打開佈告欄只看到動態
const mine = computed(() => store.isHost)
const open = computed(() => store.projects.filter(p => p.status === 'open'))
const closed = computed(() => store.projects.filter(p => p.status === 'closed').slice().reverse())
const showClosed = ref(false)
// 動態：每個進行中的專案一行「專案 - 現在進度・什麼時候完成」，快到期的排前面
const news = computed(() => open.value.map(p => ({ p, s: projectStatus(p.steps) }))
  .sort((a, b) => (a.s.due || '9').localeCompare(b.s.due || '9')))
const expanded = ref<string | null>(null)

const adding = ref(false)
const name = ref('')
const desc = ref('')
// 本機版連好 GitHub：新建專案會建一個私人 repo，並交給所屬科室的科長
const dept = ref(store.deptList.find(d => d !== OTHER_DEPT) || OTHER_DEPT)
const repoName = ref('')
let repoTouched = false
watch(name, n => { if (!repoTouched) repoName.value = suggestRepoName(n) })
const repoErr = computed(() => (githubReady.value && repoName.value ? repoNameError(repoName.value) : ''))
const err = ref('')
const busy = ref(false)
async function add() {
  if (!store.isUnlocked) return office.openGate()
  busy.value = true
  err.value = await store.addProject(name.value, desc.value, githubReady.value, githubReady.value ? { dept: dept.value, repoName: repoName.value } : {})
  busy.value = false
  if (err.value) return
  office.toast(githubReady.value ? `「${name.value.trim()}」貼上佈告欄，正在建到 GitHub…` : `「${name.value.trim()}」貼上佈告欄了`)
  if (githubReady.value) syncNow(true)
  name.value = ''; desc.value = ''; repoName.value = ''; repoTouched = false; adding.value = false
}

const armed = ref('') // 結案要按兩次
async function close(p: Project) {
  if (!store.isUnlocked) return office.openGate()
  if (armed.value !== p.id) { armed.value = p.id; return }
  armed.value = ''
  const msg = await store.closeProject(p.id)
  if (msg) err.value = msg; else office.toast(`「${p.name}」結案了`)
}
async function reopen(p: Project) {
  if (!store.isUnlocked) return office.openGate()
  const msg = await store.reopenProject(p.id)
  if (msg) err.value = msg
}
async function github(p: Project) {
  if (!store.isUnlocked) return office.openGate()
  const msg = await store.requestGithub(p.id)
  if (msg) { err.value = msg; return }
  if (githubReady.value) { office.toast('正在建到 GitHub…'); syncNow(true) }
  else if (isLocal.value) { office.toast('還沒連 GitHub，先到 1F 服務大廳連上'); openSetup(true) }
  else office.toast('記下來了，下次請 Claude 同步就會在 GitHub 建好')
}

onMounted(() => syncNow()) // 本機版：打開佈告欄就跟 GitHub 同步一次（一分鐘內不重跑）

const pct = (p: Project) => { const { done, total } = stepProgress(p.steps); return total ? Math.round((done / total) * 100) : 0 }
const progressText = (p: Project) => { const { done, total } = stepProgress(p.steps); return total ? `${done}/${total} 步` : '還沒有步驟' }
const stepCls: Record<StepStatus, string> = { 未進行: 'todo', 進行中: 'doing', 完成: 'done', 已暫停: 'paused' }
const day = (s?: string) => (s ? s.slice(5).replace('-', '/') : '')
const range = (a?: string, b?: string) => (a || b ? `${day(a) || '?'} → ${day(b) || '?'}` : '未排時程')
/** 時程：第一個開始日到最後一個目標日 */
function span(p: Project) {
  const s = (p.steps || []).map(x => x.start).filter(Boolean).sort()[0]
  const t = (p.steps || []).map(x => x.target).filter(Boolean).sort().pop()
  return s || t ? range(s, t) : ''
}
</script>

<template>
  <h3 id="sheetTitle">佈告欄</h3>

  <template v-if="mine">
    <h4>專案<template v-if="githubReady"> <button class="btn link-plain sync" type="button" :disabled="syncState.busy" @click="syncNow(true)">{{ syncState.busy ? '同步中…' : '跟 GitHub 同步' }}</button></template></h4>
    <p v-if="syncState.error" class="ro err" role="alert">GitHub 同步失敗：{{ syncState.error }}</p>
    <ul v-if="open.length" class="projects">
      <li v-for="p in open" :key="p.id" class="proj">
        <button class="head" type="button" :aria-expanded="expanded === p.id" @click="expanded = expanded === p.id ? null : p.id">
          <b>{{ p.name }}</b>
          <span class="meta">{{ progressText(p) }}<template v-if="span(p)"> ・ {{ span(p) }}</template></span>
          <span class="pbar" :aria-label="`進度 ${pct(p)}%`"><i :style="{ width: pct(p) + '%' }" /></span>
        </button>
        <div v-if="expanded === p.id" class="body">
          <p class="desc">{{ p.desc }}</p>
          <ol v-if="p.steps?.length" class="steps">
            <li v-for="(s, i) in p.steps" :key="i">
              <span class="st" :class="stepCls[s.status]">{{ s.status }}</span>
              <a v-if="s.url" :href="s.url" target="_blank" rel="noopener">{{ s.title }}</a>
              <span v-else>{{ s.title }}</span>
              <span class="when">{{ range(s.start, s.target) }}</span>
            </li>
          </ol>
          <p v-else class="ro">還沒有步驟。連上 GitHub 之後，在 GitHub 專案裡加的步驟會同步到這裡。</p>
          <div class="row">
            <a v-if="p.github?.state === 'linked' && p.github.url" class="btn" :href="p.github.url" target="_blank" rel="noopener">在 GitHub 打開</a>
            <a v-if="p.repo" class="btn" :href="p.repo.url" target="_blank" rel="noopener">repo</a>
            <span v-else-if="p.github?.state === 'requested'" class="ro pending">{{ githubReady ? (syncState.busy ? '正在建到 GitHub…' : '等下次同步建到 GitHub') : '等 Claude 同步時建到 GitHub' }}</span>
            <button v-else class="btn" type="button" @click="github(p)">連上 GitHub</button>
            <button class="btn danger" :class="{ armed: armed === p.id }" type="button" @click="close(p)">{{ armed === p.id ? '確定結案' : '結案' }}</button>
          </div>
          <p v-if="p.dept || p.repo || p.repoName" class="ro">{{ p.dept ? p.dept + '科' : '' }}<template v-if="p.repo">・repo {{ p.repo.full }}</template><template v-else-if="p.repoName">・repo {{ p.repoName }}（等建立）</template></p>
          <p v-if="p.github?.syncedAt" class="ro">上次同步 {{ fmt(p.github.syncedAt) }}</p>
        </div>
      </li>
    </ul>
    <p v-else class="ro">還沒有進行中的專案。</p>

    <form v-if="adding" class="newproj" @submit.prevent="add">
      <input v-model="name" maxlength="30" placeholder="專案名稱，例如：零用金系統" aria-label="專案名稱" required>
      <textarea v-model="desc" maxlength="300" rows="3" placeholder="專案說明：要做什麼、做到什麼程度算完成" aria-label="專案說明" required />
      <template v-if="githubReady">
        <label class="field">科室（這個科室的科長管它的 PR）
          <select v-model="dept" aria-label="科室"><option v-for="d in store.deptList" :key="d" :value="d">{{ d }}</option></select>
        </label>
        <label class="field">GitHub repo 名稱（會建成私人 repo；同名的已經有就直接用）
          <input v-model="repoName" maxlength="100" placeholder="英文，例如 petty-cash" aria-label="repo 名稱" spellcheck="false" @input="repoTouched = true">
        </label>
        <p v-if="repoErr" class="ro err">{{ repoErr }}</p>
      </template>
      <div class="row">
        <button class="btn" type="button" @click="adding = false; err = ''">取消</button>
        <button class="btn primary" type="submit" :disabled="busy || !name.trim() || !desc.trim() || (githubReady && (!repoName.trim() || !!repoErr))">貼上佈告欄</button>
      </div>
    </form>
    <button v-else class="btn primary block" type="button" @click="adding = true">＋ 新建專案</button>
    <p v-if="err" class="ro err" role="alert">{{ err }}</p>

    <template v-if="closed.length">
      <button class="btn link-plain" type="button" @click="showClosed = !showClosed">{{ showClosed ? '收起' : '看' }}已結案（{{ closed.length }}）</button>
      <ul v-if="showClosed" class="projects closed">
        <li v-for="p in closed" :key="p.id" class="proj">
          <div class="head"><b>{{ p.name }}</b><span class="meta">{{ progressText(p) }} ・ {{ p.closedAt ? fmt(p.closedAt) : '' }} 結案</span></div>
          <div class="row"><a v-if="p.github?.url" class="btn" :href="p.github.url" target="_blank" rel="noopener">GitHub</a><button class="btn" type="button" @click="reopen(p)">重新開啟</button></div>
        </li>
      </ul>
    </template>
    <h4>動態</h4>
    <p v-if="!news.length" class="ro">沒有進行中的專案。</p>
    <ul v-else class="news">
      <li v-for="{ p, s } in news" :key="p.id" :class="{ late: s.late }">
        <b>{{ p.name }}</b> - {{ s.now }}<template v-if="s.total">（{{ s.done }}/{{ s.total }} 步）</template>
        <span class="when">{{ s.when }}</span>
      </li>
    </ul>
  </template>

  <!-- 朋友看不到你的專案，佈告欄照舊貼交流區的動態 -->
  <template v-else>
    <p class="ro">這個禮拜的恭喜、猜拳結果和禮物都貼在這裡，貼滿一個禮拜就會拿下來。</p>
    <p v-if="!events.length" class="ro">還是空的。到交流區按「恭喜」或「約猜拳」，就會貼上來。</p>
    <ul v-else class="chat">
      <li v-for="x in events" :key="x.id" class="msg ev">
        <div class="who">{{ store.speaker(x) }} ・ {{ fmt(x.at) }}</div>
        <div class="txt">{{ x.text }}</div>
      </li>
    </ul>
    <button class="btn link wide" type="button" @click="office.openLounge()">去交流區互動</button>
  </template>
</template>
