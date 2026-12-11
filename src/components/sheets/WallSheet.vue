<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { storeToRefs } from 'pinia'
import type { ReqDoc, ReqItem } from '../../domain/types'
import { GRADES, byGrade, dueText, fmt, gradeOf, wallBuckets, type Task } from '../../domain/rules'
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'
import CoinTag from '../CoinTag.vue'
import ReqRow from '../ReqRow.vue'
import { githubReady, syncNow } from '../../composables/useLocal'

const office = useOffice()
const store = useOfficeStore()
const { coinsEarned: coins } = storeToRefs(store)
interface Row { k: string; d: ReqDoc; x: ReqItem }

const all = computed(() => {
  const rows: Row[] = []
  Object.entries(store.reqs).forEach(([k, d]) => (d.items || []).forEach(x => { if (x.status !== 'closed') rows.push({ k, d, x }) }))
  return rows
})
// 專案的任務：佈告欄上進行中專案還沒做完的步驟，越急等級越高、賺越多
// 分四欄：未進行、進行中、已超時、今天完成的（隔天收進 2F 檔案室）
const bk = computed(() => wallBuckets(store.projects))
const cols = computed(() => [
  { k: 'todo', n: '未進行', rows: bk.value.todo },
  { k: 'doing', n: '進行中', rows: bk.value.doing },
  { k: 'late', n: '已超時', rows: bk.value.late },
  { k: 'done', n: '已完成', rows: bk.value.done },
])
const tasks = computed(() => [...bk.value.late, ...bk.value.doing, ...bk.value.todo])
const hasAny = computed(() => tasks.value.length + bk.value.done.length > 0)
const todo = computed(() => tasks.value.length + all.value.filter(r => r.x.status !== 'done').length)
onMounted(() => syncNow()) // 本機版：打開任務牆就跟 GitHub 同步一次
const armed = ref('')
async function finish(t: Task) {
  if (!store.isUnlocked) return office.openGate()
  const key = t.p.id + ':' + t.i
  if (armed.value !== key) { armed.value = key; return }
  armed.value = ''
  const msg = await store.completeStep(t.p.id, t.i)
  office.toast(msg || `任務完成！+${t.g.c} 金幣`)
  if (!msg && githubReady.value) syncNow(true) // 馬上把 GitHub 也改成完成
}
const groups = computed(() =>
  GRADES
    .map(([k, n, c, col]) => ({ k, n, c, col, rows: all.value.filter(r => gradeOf(r.x).k === k).sort((a, b) => byGrade(a.x, b.x)) }))
    .filter(g => g.rows.length))

const results = reactive<Record<string, string>>({})
const who = (d: ReqDoc) => (d.nick || '訪客') + (d.email ? '・' + d.email : '')
const claudeUrl = (r: Row) =>
  'https://claude.ai/new?q=' + encodeURIComponent(`有人送公文來，請幫我完成，最後給我可以直接交付的成品。\n\n來自：${r.d.nick || '訪客'}\n需求：${r.x.text}`)

function handOff(r: Row) { if (r.x.status === 'waiting') store.setReqStatus(r.k, r.x.id, { status: 'working' }) }
async function deliver(r: Row) {
  const v = (results[r.x.id] || '').trim()
  if (!v) { document.getElementById('res_' + r.x.id)?.focus(); return }
  if (await store.setReqStatus(r.k, r.x.id, { status: 'done', result: v.slice(0, 4000), doneAt: new Date().toISOString() }))
    office.toast('任務完成！+' + gradeOf(r.x).c + ' 金幣')
}
</script>

<template>
  <h3 id="sheetTitle">任務牆</h3>
  <div class="wallsum"><CoinTag :n="coins" label="已賺 " /><span>待辦 {{ todo }} 件</span></div>
  <p v-if="!hasAny && !all.length" class="ro">任務牆還是空的。在佈告欄新建專案、連上 GitHub 同步步驟之後，還沒做完的步驟就會貼到這裡。</p>
  <template v-if="hasAny">
    <p class="ro">任務都是從佈告欄專案的步驟抓來的：離完成日越近等級越高（SS 300 … C 10 金幣），按「完成」照當下的等級入帳。今天完成的掛在「已完成」，隔天收進 2F 檔案室。</p>
    <template v-for="c in cols" :key="c.k">
      <h4 class="ghead col" :class="c.k">{{ c.n }}・{{ c.rows.length }}</h4>
      <p v-if="!c.rows.length" class="ro none">沒有</p>
      <ul v-else class="tasks" :class="c.k">
        <li v-for="t in c.rows" :key="t.p.id + ':' + t.i" :style="{ '--g': c.k === 'done' ? 'var(--done)' : t.g.col }">
          <div class="tt">
            <span v-if="c.k !== 'done'" class="gbadge" :style="{ background: t.g.col }" :title="t.g.n">{{ t.g.k }}</span>
            <span class="proj-name">{{ t.p.name }}</span>
            <a v-if="t.s.url" :href="t.s.url" target="_blank" rel="noopener">{{ t.s.title }}</a>
            <span v-else>{{ t.s.title }}</span>
          </div>
          <div class="tm">
            <template v-if="c.k === 'done'">
              <span>{{ fmt(t.s.doneAt!) }} 完成</span>
              <CoinTag :n="t.s.coins || 0" label="+" />
            </template>
            <template v-else>
              <span :class="{ late: c.k === 'late' }">{{ dueText(t.s.target) }}</span>
              <CoinTag :n="t.g.c" label="" />
              <button class="btn" :class="{ primary: armed === t.p.id + ':' + t.i }" type="button" @click="finish(t)">
                {{ armed === t.p.id + ':' + t.i ? '確定完成' : '完成' }}
              </button>
            </template>
          </div>
        </li>
      </ul>
    </template>
    <button class="btn link-plain" type="button" @click="office.go('archive'); office.openArchive()">去 2F 檔案室看做完的任務</button>
  </template>

  <!-- 朋友送來的委託（舊的公文）：有才顯示 -->
  <template v-if="all.length">
    <h4>朋友的委託</h4>
    <p class="ro">按「交給 Claude」會開一個新對話把需求帶過去；做好後貼回成品、按「送出成品」，對方就會收到，賞金入袋。</p>
    <template v-for="g in groups" :key="g.k">
      <h4 class="ghead"><span class="gbadge" :style="{ background: g.col }">{{ g.k }}</span> {{ g.n }}・每件 {{ g.c }} 金幣</h4>
      <ul class="chat reqs">
        <ReqRow v-for="r in g.rows" :key="r.x.id" :x="r.x" :who="who(r.d)">
          <template v-if="r.x.status !== 'done'">
            <div class="crow">
              <a class="btn link" :href="claudeUrl(r)" target="_blank" rel="noopener" @click="handOff(r)">交給 Claude</a>
            </div>
            <textarea :id="'res_' + r.x.id" v-model="results[r.x.id]" rows="2" placeholder="貼上成品或連結" aria-label="成品" />
            <button class="btn primary" type="button" @click="deliver(r)">送出成品</button>
          </template>
          <div v-else class="crow">
            <button class="btn" type="button" @click="store.setReqStatus(r.k, r.x.id, { status: 'closed' })">結案（熊熊離開咖啡廳）</button>
          </div>
        </ReqRow>
      </ul>
    </template>
  </template>
</template>
