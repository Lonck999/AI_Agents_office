<script setup lang="ts">
// 交流區最上面：角色來問局長的卡片。還沒回的排前面，每張底下直接回覆；架構卡可以「同意」
import { computed, reactive, ref } from 'vue'
import { api } from '../runtime/api'
import { fmt } from '../domain/rules'
import { doneCards, openCards, openRound, roleName, suggestionOf } from '../domain/flow'
import type { FlowCard } from '../domain/types'
import { useOfficeStore } from '../stores/office'
import { useOffice } from '../composables/useOffice'

defineProps<{ bare?: boolean }>() // bare：放在局長室總控台時不顯示自己的標題
const store = useOfficeStore()
const office = useOffice()
const open = computed(() => openCards(store.flows))
const done = computed(() => doneCards(store.flows).slice(0, 10))
const busyFlows = computed(() => store.flows.filter(f => f.busy || f.error))
const showDone = ref(false)
const draft = reactive<Record<string, string>>({})
const sending = ref('')
const err = ref('')

// 同意鈕和回覆提示：依卡片要局長決定的事
const OK_TEXT = { plan: '同意', slices: '照這樣切，開工', review: '再修一輪', design: '同意設計', continue: '讓他繼續', push: '同意 push 並開 PR', qa: '測試通過', brief: '同意，開始做', play: '可以，開 PR' }
const HINT = { plan: '要改的地方（寫了就是不同意，SA 會照著改）', review: '給大家的提示（寫了會帶著提示再修一輪）', slices: '太粗、太細、順序不對？（寫了就是不同意，SA 會重切）', design: '要改的地方（寫了就是不同意，設計會照著改）', continue: '給他的提示（寫了會帶著提示再試一次）', push: '不同意的原因（寫了就先不 push）', qa: '沒過的地方：第幾步、做了什麼、看到什麼', brief: '要改的地方（寫了就是不同意，會照著改再給你看）', play: '哪裡要改：太快、太難、看不清楚…（寫了會改完再請你玩一次）' }
const who = (c: FlowCard) => `${c.dept}科 ${roleName(c.dept, c.from)}`
const project = (c: FlowCard) => store.flows.find(f => f.id === c.flowId)?.project || ''

async function send(c: FlowCard, path: string, body: object) {
  if (!store.isUnlocked) return office.openGate()
  sending.value = c.id; err.value = ''
  try { await api(path, body); delete draft[c.id] } catch (e) { err.value = (e as Error).message } finally { sending.value = '' }
}
const reply = (c: FlowCard) => (draft[c.id] || '').trim() && send(c, '/flow/reply', { cardId: c.id, text: draft[c.id] })
const approve = (c: FlowCard) => send(c, '/flow/approve', { cardId: c.id })
// 同一輪兩題以上：第一張上面放「這 N 題全部照建議」（沒建議的題目留著自己回）
function roundOf(c: FlowCard) {
  const f = store.flows.find(x => x.id === c.flowId)
  const list = f && c.kind === 'question' ? openRound(f, c.round) : []
  return list.length >= 2 && list[0].id === c.id ? { n: list.length, sug: list.filter(x => suggestionOf(x.text)).length } : null
}
const acceptRound = (c: FlowCard) => send(c, '/flow/round', { cardId: c.id })
const retry = (id: string) => api('/flow/retry', { id }).catch(e => { err.value = (e as Error).message })
</script>

<template>
  <section v-if="open.length || done.length || busyFlows.length" class="fcards" aria-label="角色的問題">
    <h4 v-if="!bare">找你的問題<template v-if="open.length">（{{ open.length }}）</template></h4>
    <p v-for="f in busyFlows" :key="f.id" class="ro" :class="{ err: f.error && !f.busy }">
      「{{ f.project }}」：{{ f.busy || f.error }}
      <button v-if="f.error && !f.busy" class="btn link-plain" type="button" @click="retry(f.id)">再試一次</button>
    </p>
    <template v-for="c in open" :key="c.id">
    <div v-if="roundOf(c)" class="round-bar">
      <span>{{ roleName(c.dept, c.from) }}這一輪問了 {{ roundOf(c)!.n }} 題<template v-if="roundOf(c)!.sug < roundOf(c)!.n">（{{ roundOf(c)!.n - roundOf(c)!.sug }} 題沒附建議，要自己回）</template></span>
      <button v-if="roundOf(c)!.sug" class="btn primary" type="button" :disabled="!!sending" @click="acceptRound(c)">{{ roundOf(c)!.sug === roundOf(c)!.n ? '全部照建議' : `有建議的 ${roundOf(c)!.sug} 題照建議` }}</button>
    </div>
    <article class="fcard" :class="c.kind">
      <div class="who">❗ {{ who(c) }}・「{{ project(c) }}」・{{ fmt(c.at) }}</div>
      <p class="q">{{ c.text }}</p>
      <div v-if="c.kind === 'approval'" class="row">
        <button v-if="!c.action || c.action === 'design'" class="btn" type="button" @click="office.close(); office.openMeeting()">去會議室看</button>
        <button class="btn primary" type="button" :disabled="!!sending" @click="approve(c)">{{ OK_TEXT[c.action || 'plan'] }}</button>
      </div>
      <form class="newproj" @submit.prevent="reply(c)">
        <textarea v-model="draft[c.id]" rows="2" maxlength="2000" :placeholder="c.kind === 'approval' ? HINT[c.action || 'plan'] : '回覆'" :aria-label="'回覆' + who(c)" />
        <div class="row"><button class="btn" :class="{ primary: c.kind !== 'approval' }" type="submit" :disabled="!!sending || !(draft[c.id] || '').trim()">{{ c.kind === 'approval' ? '回覆意見' : '回覆' }}</button></div>
      </form>
    </article>
    </template>
    <button v-if="done.length" class="btn link-plain" type="button" @click="showDone = !showDone">{{ showDone ? '收起' : '看回過的' }}（{{ done.length }}）</button>
    <template v-if="showDone">
      <article v-for="c in done" :key="c.id" class="fcard done">
        <div class="who">{{ who(c) }}・「{{ project(c) }}」</div>
        <p class="q">{{ c.text }}</p>
        <p class="a">{{ c.status === 'approved' ? '✅ 你同意了' : '你：' + c.answer }}</p>
      </article>
    </template>
    <p v-if="err" class="ro err" role="alert">{{ err }}</p>
  </section>
</template>
