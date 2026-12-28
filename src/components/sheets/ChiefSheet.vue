<script setup lang="ts">
// 科長（本機版）：這個科室綁哪些 repo、科長看完 PR 的報告、請求合併時由局長同意
import { computed, onMounted, ref } from 'vue'
import { api } from '../../runtime/api'
import { fmt } from '../../domain/rules'
import { ISSUE_KINDS, isOpenReport, mergedBranchName } from '../../domain/chief'
import type { ChiefPattern, ChiefReport } from '../../domain/types'
import { useOfficeStore } from '../../stores/office'
import { useOffice } from '../../composables/useOffice'
import { askNotify, notifyState } from '../../composables/useChiefNotify'

const props = defineProps<{ dept: string }>()
const store = useOfficeStore()
const office = useOffice()

const repos = computed(() => store.chiefRepos[props.dept] || [])
const mine = computed(() => store.chiefReports.filter(r => r.dept === props.dept))
const ORDER: Record<string, number> = { request: 0, merging: 1, issues: 2, blocked: 3, reviewing: 4, error: 5 }
const open = computed(() => mine.value.filter(isOpenReport).sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9)))
const done = computed(() => mine.value.filter(r => !isOpenReport(r)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
const showDone = ref(false)
const expanded = ref<string | null>(null)
const err = ref('')

const STATE: Record<ChiefReport['state'], string> = {
  reviewing: '看 PR 中', issues: '有問題', blocked: '沒問題，但還不能合併', request: '請求合併', merging: '合併中',
  merged: '已合併', closed: '已關閉', error: '出錯了',
}
const CI: Record<string, string> = { pass: 'CI 全過', fail: 'CI 沒過', pending: 'CI 還在跑', none: '沒有 CI' }

// ---------- 局長同意合併：按兩次 ----------
const armed = ref('')
const busy = ref('')
async function approve(r: ChiefReport) {
  if (armed.value !== r.id) { armed.value = r.id; return }
  armed.value = ''; busy.value = r.id; err.value = ''
  try {
    const res = await api<{ note: string }>('/chief/approve', { id: r.id, sha: r.sha })
    office.toast(`合併好了：${r.repo} #${r.number}`)
    if (res.note) office.toast(res.note)
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}

// ---------- 重複出現的意見：要不要寫成規則 ----------
const pats = computed(() => store.chiefPatterns.filter(p => p.dept === props.dept && ['asked', 'writing', 'done'].includes(p.status || '')))
const pkey = (p: ChiefPattern) => p.repo + ':' + p.kind
async function rule(p: ChiefPattern, dismiss = false) {
  busy.value = pkey(p); err.value = ''
  try {
    if (dismiss) await api('/chief/rule/dismiss', { repo: p.repo, kind: p.kind })
    else { await api('/chief/rule', { repo: p.repo, kind: p.kind }); office.toast('規則 PR 開好了，科長會先看一次') }
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}

// ---------- 綁 repo ----------
const allRepos = ref<{ name: string; private: boolean }[]>([])
const pick = ref('')
const loadingRepos = ref(false)
const owner = (name: string) => Object.entries(store.chiefRepos).find(([d, l]) => d !== props.dept && l?.includes(name))?.[0]
async function loadRepos() {
  loadingRepos.value = true
  try { allRepos.value = (await api<{ repos: { name: string; private: boolean }[] }>('/github/repos')).repos } catch (e) { err.value = (e as Error).message } finally { loadingRepos.value = false }
}
async function addRepo() {
  const name = pick.value.trim()
  if (!/^[\w.-]+\/[\w.-]+$/.test(name)) { err.value = 'repo 要寫成「擁有者/名稱」，例如 Lonck999/petty-cash-system。'; return }
  if (repos.value.includes(name)) { pick.value = ''; return }
  err.value = await store.saveChiefRepos(props.dept, [...repos.value, name])
  if (err.value) return
  pick.value = ''
  askNotify() // 第一次綁 repo 順便請你允許桌面通知（請求合併時才會跳）
  check()
}
async function removeRepo(name: string) { err.value = await store.saveChiefRepos(props.dept, repos.value.filter(r => r !== name)) }

async function check() {
  err.value = ''
  try { await api('/chief/check', {}); office.toast('科長開始看 PR 了，看完報告會出現在這裡') } catch (e) { err.value = (e as Error).message }
}
onMounted(loadRepos)
</script>

<template>
  <h3 id="sheetTitle">{{ dept }}科長</h3>
  <p class="ro">負責這個科室 repo 的 Code Review 和合併 PR。每小時看一次新的 PR：有問題會在 GitHub 留 review，完全沒問題才請你同意合併。</p>

  <h4>報告<template v-if="open.length">（{{ open.length }}）</template></h4>
  <p v-if="!repos.length" class="ro">還沒綁 repo，先在下面加一個。</p>
  <p v-else-if="!open.length" class="ro">沒有要處理的 PR。</p>
  <ul class="reps">
    <li v-for="r in open" :key="r.id" class="rep" :class="r.state">
      <button class="rhead" type="button" :aria-expanded="expanded === r.id" @click="expanded = expanded === r.id ? null : r.id">
        <span class="rst">{{ STATE[r.state] }}</span>
        <b>{{ r.title }}</b>
        <span class="rmeta">{{ r.repo }} #{{ r.number }}・{{ r.branch }} → {{ r.base }}</span>
      </button>
      <div v-if="expanded === r.id || r.state === 'request'" class="rbody">
        <p v-if="r.verdict" class="sum">{{ r.verdict.summary }}</p>
        <ul v-if="r.verdict?.issues.length" class="issues">
          <li v-for="(i, k) in r.verdict.issues" :key="k"><code v-if="i.path">{{ i.path }}{{ i.line ? ':' + i.line : '' }}</code> {{ i.body }}</li>
        </ul>
        <p v-if="r.state === 'issues'" class="ro">{{ r.reviewPosted ? '已經在 GitHub PR 留了 review。作者改完推上來，科長會再看一次。' : '' }}</p>
        <ul v-if="r.reasons?.length" class="why"><li v-for="x in r.reasons" :key="x">{{ x }}</li></ul>
        <p class="ro small">
          {{ CI[r.ci || 'none'] }}
          <template v-if="r.step">・合併後會把「{{ r.step.project }} - {{ r.step.title }}」標成完成</template>
          <template v-if="r.reviewedAt">・{{ fmt(r.reviewedAt) }} 看的</template>
        </p>
        <p v-if="r.verdict?.context?.length" class="ro small">除了 diff 還看了：{{ r.verdict.context.join('；') }}</p>
        <details v-if="r.tested && r.tested.sha === r.sha" class="ro small">
          <summary>沒設 CI，科長自己跑了測試（{{ r.tested.sha.slice(0, 7) }}{{ r.tested.dirs.length ? '，' + r.tested.dirs.join('、') : '' }}）：{{ r.tested.ok ? '全部通過' : '沒過' }}</summary>
          <pre class="tested">{{ r.tested.out }}</pre>
        </details>
        <p v-if="r.note" class="ro small">{{ r.note }}</p>
        <p v-if="r.state === 'request'" class="ro small">同意後用 merge commit 合併到 {{ r.base }}，保留分支並改名為 {{ mergedBranchName(r.branch) }}。</p>
        <div class="acts">
          <a class="btn" :href="r.url" target="_blank" rel="noopener">打開 PR</a>
          <button v-if="r.state === 'request'" class="btn primary" :class="{ armed: armed === r.id }" type="button" :disabled="busy === r.id" @click="approve(r)">
            {{ busy === r.id ? '合併中…' : armed === r.id ? `確定合併到 ${r.base}？` : '同意合併' }}
          </button>
        </div>
      </div>
    </li>
  </ul>

  <template v-if="pats.length">
    <h4>重複出現的意見</h4>
    <ul class="reps">
      <li v-for="p in pats" :key="pkey(p)" class="rep">
        <div class="rbody">
          <p class="sum">{{ p.repo }}：{{ p.prs.length }} 個 PR（{{ p.prs.map(n => '#' + n).join('、') }}）都提到「{{ ISSUE_KINDS[p.kind] || p.kind }}」</p>
          <ul class="issues"><li v-for="x in p.samples.slice(-3)" :key="x.pr">#{{ x.pr }} {{ x.body }}</li></ul>
          <p v-if="p.note" class="ro small err">{{ p.note }}</p>
          <div class="acts">
            <template v-if="p.status === 'asked'">
              <button class="btn primary" type="button" :disabled="busy === pkey(p)" @click="rule(p)">{{ busy === pkey(p) ? '寫規則中…' : '寫成規則（開 PR）' }}</button>
              <button class="btn" type="button" :disabled="busy === pkey(p)" @click="rule(p, true)">不用</button>
            </template>
            <span v-else-if="p.status === 'writing'" class="ro small">寫規則中…</span>
            <a v-else-if="p.rulePr" class="btn" :href="p.rulePr" target="_blank" rel="noopener">規則 PR</a>
          </div>
        </div>
      </li>
    </ul>
  </template>

  <h4>綁定的 repo</h4>
  <ul class="crepos">
    <li v-for="name in repos" :key="name"><span>{{ name }}</span><button class="btn link-plain" type="button" @click="removeRepo(name)">移除</button></li>
  </ul>
  <form class="addrepo" @submit.prevent="addRepo">
    <input v-model="pick" list="chiefRepoList" :placeholder="loadingRepos ? '讀取你的 repo…' : '選或輸入 擁有者/名稱'" aria-label="要綁的 repo">
    <datalist id="chiefRepoList">
      <option v-for="x in allRepos" :key="x.name" :value="x.name" :disabled="!!owner(x.name)">{{ owner(x.name) ? `（${owner(x.name)}科在管）` : x.private ? '（私人）' : '' }}</option>
    </datalist>
    <button class="btn" type="submit" :disabled="!pick.trim()">加入</button>
  </form>
  <div class="acts">
    <button class="btn" type="button" :disabled="!repos.length || store.chiefMeta.running" @click="check">{{ store.chiefMeta.running ? '科長正在看…' : '現在檢查一次' }}</button>
    <button v-if="notifyState === 'default'" class="btn" type="button" @click="askNotify">開啟桌面通知</button>
  </div>
  <p class="ro small">
    <template v-if="store.chiefMeta.checkedAt">上次檢查 {{ fmt(store.chiefMeta.checkedAt) }}</template>
    <template v-if="store.chiefMeta.nextAt">・下次 {{ fmt(store.chiefMeta.nextAt) }}</template>
    <template v-if="notifyState === 'denied'">・桌面通知被瀏覽器擋了，要到網址列左邊的設定打開</template>
  </p>
  <p v-if="store.chiefMeta.error" class="ro err">上次檢查有問題：{{ store.chiefMeta.error }}</p>
  <p v-if="err" class="ro err" role="alert">{{ err }}</p>

  <template v-if="done.length">
    <button class="btn link-plain" type="button" @click="showDone = !showDone">{{ showDone ? '收起' : '看' }}已處理的（{{ done.length }}）</button>
    <ul v-if="showDone" class="reps">
      <li v-for="r in done" :key="r.id + r.sha" class="rep done">
        <div class="rhead static">
          <span class="rst">{{ STATE[r.state] }}</span>
          <a :href="r.url" target="_blank" rel="noopener"><b>{{ r.title }}</b></a>
          <span class="rmeta">{{ r.repo }} #{{ r.number }}<template v-if="r.mergedAt">・{{ fmt(r.mergedAt) }}</template></span>
        </div>
        <p v-if="r.note" class="ro small pad">{{ r.note }}</p>
      </li>
    </ul>
  </template>
</template>
