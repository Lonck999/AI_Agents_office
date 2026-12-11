<script setup lang="ts">
// 第一次打開本機版：先連自己的 AI，再連自己的 GitHub。之後可以從「局長室」重新打開
import { computed, onMounted, reactive, ref } from 'vue'
import { api } from '../runtime/api'
import { loadSetup, setup } from '../composables/useLocal'

interface Prov { id: string; name: string; kind: 'cli' | 'key'; hint: string }
interface Det { id: string; installed: boolean; version?: string | null; loggedIn?: boolean | null; hasKey?: boolean }

const step = ref<1 | 2 | 3>(1)
const err = ref('')
const busy = ref('')

// ---------- 1. AI ----------
const provs = ref<Prov[]>([])
const det = ref<Record<string, Det>>({})
const current = ref<string | null>(null)
const keys = reactive<Record<string, string>>({})
const reply = ref('')
async function loadAi() {
  busy.value = 'detect'; err.value = ''
  try {
    const r = await api<{ providers: Prov[]; detected: Det[]; current: { provider: string; ok?: boolean } | null }>('/ai/detect')
    provs.value = r.providers
    det.value = Object.fromEntries(r.detected.map(d => [d.id, d]))
    current.value = r.current?.ok ? r.current.provider : null
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}
function statusText(p: Prov) {
  const d = det.value[p.id]
  if (!d) return ''
  if (p.kind === 'key') return d.hasKey ? '已填 key' + (setup.state?.keys?.[p.id] ? '（' + setup.state.keys[p.id] + '）' : '') : '還沒填 key'
  if (!d.installed) return '沒有安裝'
  return (d.version || '已安裝') + (d.loggedIn === true ? '・已登入' : d.loggedIn === false ? '・還沒登入' : '')
}
const canTest = (p: Prov) => p.kind === 'key' ? !!(keys[p.id]?.trim() || det.value[p.id]?.hasKey) : !!det.value[p.id]?.installed
async function testAi(p: Prov) {
  busy.value = p.id; err.value = ''; reply.value = ''
  try {
    if (p.kind === 'key' && keys[p.id]?.trim()) { await api('/ai/key', { provider: p.id, key: keys[p.id] }); keys[p.id] = '' }
    const r = await api<{ reply: string }>('/ai/test', { provider: p.id })
    reply.value = r.reply; current.value = p.id
    await loadSetup()
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}

// ---------- 2. GitHub ----------
interface GhStatus { installed: boolean; loggedIn: boolean; login: string | null; scopesOk: boolean; version?: string }
const gh = ref<GhStatus | null>(null)
const targets = ref<{ projects: { number: number; title: string; url: string }[] } | null>(null)
const proj = reactive({ mode: 'create' as 'create' | 'pick', number: 0, title: '專案開發局' })
const inspectInfo = ref<{ status: unknown; missing: string[]; statusOptions: string[] } | null>(null)
async function loadGh() {
  busy.value = 'gh'; err.value = ''
  try {
    gh.value = await api<GhStatus>('/github/status')
    if (gh.value.loggedIn && gh.value.scopesOk) targets.value = await api('/github/targets')
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}
async function inspect() {
  inspectInfo.value = null
  if (!proj.number) return
  try { inspectInfo.value = await api('/github/inspect', { number: proj.number }) } catch (e) { err.value = (e as Error).message }
}
const ghCan = computed(() => gh.value?.loggedIn && gh.value.scopesOk && (proj.mode === 'create' || (proj.number && inspectInfo.value?.status)))
async function saveGh() {
  busy.value = 'save'; err.value = ''
  try {
    await api('/github/setup', {
      project: proj.mode === 'create' ? { create: true, title: proj.title.trim() || '專案開發局' } : { number: proj.number },
    })
    await loadSetup()
    step.value = 3
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}

function next() { step.value = 2; loadGh() }
function done() { setup.open = false; location.reload() } // 重新載入，讓使用者名稱等設定生效
onMounted(() => { loadAi(); if (setup.state?.ai?.ok && setup.state.github) { /* 已設定過：從頭看也行 */ } })
</script>

<template>
  <div class="setup-scrim" />
  <section class="setup" role="dialog" aria-modal="true" aria-labelledby="setupTitle" data-nomask>
    <p class="steps-nav"><span :class="{ on: step === 1 }">1 連接 AI</span> › <span :class="{ on: step === 2 }">2 連接 GitHub</span> › <span :class="{ on: step === 3 }">3 完成</span></p>

    <template v-if="step === 1">
      <h2 id="setupTitle">連接你自己的 AI</h2>
      <p class="ro">用你訂閱的 Claude Code、ChatGPT（Codex）、Gemini，或貼 API key。訂閱方案要先在終端機登入對應的 CLI。選一個按「測試並使用」，有回應就連上了。</p>
      <ul class="provs">
        <li v-for="p in provs" :key="p.id" :class="{ on: current === p.id }">
          <div class="pv-head"><b>{{ p.name }}</b><span class="pv-st">{{ statusText(p) }}</span></div>
          <p class="ro pv-hint">{{ p.hint }}</p>
          <div class="pv-row">
            <input v-if="p.kind === 'key'" v-model="keys[p.id]" type="password" autocomplete="off" :placeholder="det[p.id]?.hasKey ? '已存，要換再貼' : '貼上 API key'" :aria-label="p.name">
            <button class="btn" :class="{ primary: current === p.id }" type="button" :disabled="!!busy || !canTest(p)" @click="testAi(p)">
              {{ busy === p.id ? '測試中…' : current === p.id ? '使用中・再測一次' : '測試並使用' }}
            </button>
          </div>
        </li>
      </ul>
      <p v-if="reply" class="ro ok">AI 回覆：{{ reply }}</p>
      <div class="setup-actions">
        <button class="btn" type="button" @click="setup.open = false">稍後再說</button>
        <button class="btn" type="button" :disabled="!!busy" @click="loadAi">重新偵測</button>
        <button class="btn primary" type="button" :disabled="!current" @click="next">下一步：連 GitHub</button>
      </div>
    </template>

    <template v-else-if="step === 2">
      <h2 id="setupTitle">連接你自己的 GitHub</h2>
      <p class="ro">用電腦上的 GitHub CLI（gh）登入，token 由 gh 自己保管。佈告欄新建專案時，會自動在你的 GitHub Project 加上分類、建第一張卡（草稿卡，不屬於任何 repo），步驟和進度也會同步回來。</p>
      <div v-if="!gh" class="ro">檢查中…</div>
      <div v-else-if="!gh.installed" class="ro">還沒安裝 gh：到 <a href="https://cli.github.com" target="_blank" rel="noopener">cli.github.com</a> 安裝後按「重新檢查」。</div>
      <div v-else-if="!gh.loggedIn" class="ro">gh 還沒登入：在終端機跑 <code>gh auth login</code>，登入後按「重新檢查」。</div>
      <div v-else-if="!gh.scopesOk" class="ro">gh 的權限不夠（要 project）：在終端機跑 <code>gh auth refresh -s project</code>，再按「重新檢查」。</div>
      <template v-else-if="targets">
        <p class="ro ok">已登入：{{ gh.login }}</p>
        <h4>放專案的 GitHub Project</h4>
        <label class="opt"><input v-model="proj.mode" type="radio" value="create"> 建一個新的：<input v-model="proj.title" :disabled="proj.mode !== 'create'" maxlength="40" aria-label="新專案名稱"></label>
        <label class="opt"><input v-model="proj.mode" type="radio" value="pick" :disabled="!targets.projects.length"> 用現有的：
          <select v-model.number="proj.number" :disabled="proj.mode !== 'pick'" aria-label="現有的 GitHub Project" @change="inspect">
            <option :value="0" disabled>選一個</option>
            <option v-for="p in targets.projects" :key="p.number" :value="p.number">#{{ p.number }} {{ p.title }}</option>
          </select>
        </label>
        <p v-if="proj.mode === 'pick' && inspectInfo" class="ro" :class="{ err: !inspectInfo.status }">
          <template v-if="!inspectInfo.status">Status 欄位認不出「未進行／進行中／完成」（目前：{{ inspectInfo.statusOptions.join('、') || '沒有' }}），換一個或建新的。</template>
          <template v-else-if="inspectInfo.missing.length">缺 {{ inspectInfo.missing.join('、') }} 欄位，按完成時會自動補上（只加不改）。</template>
          <template v-else>欄位都齊了。</template>
        </p>
      </template>
      <div class="setup-actions">
        <button class="btn" type="button" @click="step = 1">上一步</button>
        <button class="btn" type="button" :disabled="!!busy" @click="loadGh">重新檢查</button>
        <button class="btn primary" type="button" :disabled="!ghCan || !!busy" @click="saveGh">{{ busy === 'save' ? '設定中…' : '完成設定' }}</button>
      </div>
    </template>

    <template v-else>
      <h2 id="setupTitle">都連好了</h2>
      <p class="ro">AI：{{ provs.find(p => p.id === current)?.name }}</p>
      <p class="ro">GitHub：<a :href="setup.state?.github?.projectUrl" target="_blank" rel="noopener">{{ setup.state?.github?.projectUrl }}</a></p>
      <p class="ro">到 1F 佈告欄按「新建專案」，就會自動建到你的 GitHub。設定之後可以在 1F 服務台或「局長室」重新打開。</p>
      <div class="setup-actions"><button class="btn primary" type="button" @click="done">開始使用</button></div>
    </template>

    <p v-if="err" class="ro err" role="alert">{{ err }}</p>
  </section>
</template>
