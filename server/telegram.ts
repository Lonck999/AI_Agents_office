// 用手機操作：要局長決定的事傳到 Telegram，每件有編號；局長的回覆由遙控用的 Claude Code 收，再用 /api/remote 交進來
//   這裡只「送」不「收」，所以可以共用遙控的那個 bot（同一個 bot 只能有一個程式收訊息）。
//   每次資料有變就重算「現在有哪些事在等局長」，沒送過的才送。交進來的時候也重算一次，
//   所以舊編號、在網頁處理過的、PR 又有新推送的，都不會誤觸。
//   token 從 OFFICE_TELEGRAM_ENV 指的檔案讀：不放環境變數（會傳給寫程式的 AI）、不進 config.json、不給網頁。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseEnv } from 'node:util'
import { openRound, roleName, STAGE_TEXT, stageText, suggestionOf } from '../src/domain/flow.ts'
import { ISSUE_KINDS } from '../src/domain/chief.ts'
import type { ChiefPattern, ChiefReport, Flow } from '../src/domain/types.ts'

// ---------- 連線 ----------
export interface Doc { name: string; content: string }
export type Api = (method: string, params: Record<string, unknown>, doc?: Doc) => Promise<unknown>

/** token 是網址的一部分，所以錯誤訊息一律先遮掉 */
export function createApi(token: string, doFetch: typeof fetch = fetch): Api {
  const hide = (s: string) => s.split(token).join('***')
  return async (method, params, doc) => {
    const init: RequestInit = { method: 'POST', signal: AbortSignal.timeout(doc ? 60000 : 20000) }
    if (doc) {
      const form = new FormData()
      for (const [k, v] of Object.entries(params)) form.set(k, typeof v === 'string' ? v : JSON.stringify(v))
      form.set('document', new Blob([doc.content]), doc.name)
      init.body = form
    } else { init.headers = { 'content-type': 'application/json' }; init.body = JSON.stringify(params) }
    let r: { ok?: boolean; result?: unknown; description?: string }
    try { r = await (await doFetch(`https://api.telegram.org/bot${token}/${method}`, init)).json() } catch (e) { throw new Error(hide(`連不到 Telegram（${method}）：${(e as Error).message}`)) }
    if (!r.ok) throw new Error(hide(`Telegram 回錯誤（${method}）：${r.description || '沒有說明'}`))
    return r.result
  }
}
/** file 裡要有 TELEGRAM_BOT_TOKEN；user 是局長的 Telegram 使用者編號 */
export function readSettings(file: string | undefined, user: string | undefined): { token: string; user: number } | null {
  if (!file || !existsSync(file)) return null
  const token = parseEnv(readFileSync(file, 'utf8')).TELEGRAM_BOT_TOKEN, id = Number(user)
  return token && Number.isSafeInteger(id) && id > 0 ? { token, user: id } : null
}

// ---------- 現在有哪些事在等局長 ----------
export interface Actions {
  approve(cardId: string): unknown
  reply(cardId: string, text: string): unknown
  answerRound(cardId: string, answers?: Record<number, string>): unknown
  sortAnswer(id: string, text: string): unknown
  confirm(id: string, dept: string, repoName: string): unknown
  retry(id: string): unknown
  change(id: string, kind: string, text: string): Promise<unknown>
  designFiles(id: string): { readme: string; html: string }
  merge(id: string, sha: string): Promise<{ note?: string }>
  writeRule(repo: string, kind: string, hint?: string): Promise<{ url: string }>
  dismissRule(repo: string, kind: string): unknown
  depts(): string[]
  addDept(name: string): void
  addProject(name: string, desc: string): void
}
export interface Item {
  key: string; text: string
  /** 同意是同意什麼、同意之後要做的事（回傳文字的話，是給局長看的結果） */
  ok?: string; onOk?: () => void | Promise<string>
  /** 局長回文字要做的事 */
  onReply?: (text: string) => void
  /** 只是通知，送一次就好 */
  info?: boolean
  doc?: () => Doc | null
}
const OK_TEXT: Record<string, string> = { slices: '同意這樣切', design: '同意設計', continue: '繼續', review: '再修一輪', push: '同意 push 並開 PR', qa: '通過', brief: '同意，開始做', play: '可以，開 PR' }

/** 沒設 CI 時科長自己跑測試的證據：哪個 commit、結果、輸出最後幾行（#16） */
export function testedLine(r: ChiefReport) {
  const t = r.tested
  if (!t || t.sha !== r.sha) return ''
  const tail = t.out.trim().split('\n').slice(-6).join('\n')
  return `\n\n🧪 沒設 CI，科長自己跑了測試（${t.sha.slice(0, 7)}${t.dirs.length ? '，' + t.dirs.join('、') : ''}）：${t.ok ? '全部通過' : '沒過'}\n${tail}`
}

export function itemsOf(flows: Flow[], reports: ChiefReport[], a: Actions, patterns: ChiefPattern[] = []): Item[] {
  const out: Item[] = []
  for (const f of flows) {
    const head = `【${f.project}】`
    if (f.error && !f.busy && !f.retrying) out.push({ key: `err:${f.id}`, text: `${head}⚠️ ${STAGE_TEXT[f.stage]}的時候出錯了：\n${f.error}`, ok: '再試一次', onOk: () => { void a.retry(f.id) } })
    if (f.stage === 'sort' && !f.busy && f.sort.msgs.at(-1)?.who === 'ai') {
      out.push({ key: `sort:${f.id}:${f.sort.msgs.length}`, text: `${head}分類員問你：\n${f.sort.msgs.at(-1)!.text}`, onReply: t => { void a.sortAnswer(f.id, t) } })
    }
    const p = f.sort.proposal
    if (f.stage === 'repo' && p) {
      const go = (dept: string, repo: string) => { if (p.isNew && dept === p.dept && !a.depts().includes(dept)) a.addDept(dept); void a.confirm(f.id, dept, repo) }
      out.push({
        key: `repo:${f.id}`, ok: '同意，建 repo', onOk: () => go(p.dept, p.repoName),
        text: `${head}分好了\n科室：${p.dept}${p.isNew ? '（新科室）' : ''}\n原因：${p.reason}\nGitHub repo：${p.repoName}\n\n要改就回科室、repo 名稱（例如「工作 my-app」，只寫一個也可以），會直接照你寫的建。\n科室有：${a.depts().join('、')}`,
        onReply: t => {
          const words = t.trim().split(/\s+/), dept = words.find(w => a.depts().includes(w) || w === p.dept), repo = words.find(w => w !== dept && /^[A-Za-z0-9._-]+$/.test(w))
          if (words.length !== [dept, repo].filter(Boolean).length) throw new Error('看不懂。請寫「科室 repo名稱」，例如「工作 my-app」')
          go(dept || p.dept, repo || p.repoName)
        },
      })
    }
    // 同一輪兩題以上的問題合成一則：可以一次「全部照建議」，或只改其中幾題（2026-12-28）
    const grouped = new Set<string>()
    for (const round of new Set(f.cards.filter(x => x.status === 'open' && x.kind === 'question' && !x.deputy).map(x => x.round))) {
      const list = openRound(f, round)
      if (list.length < 2) continue
      for (const c of list) grouped.add(c.id)
      const from = list[0].from, any = list.some(c => suggestionOf(c.text))
      out.push({
        key: `round:${list.map(c => c.id).join(',')}`,
        text: `${head}${roleName(f.dept, from)}問你 ${list.length} 題：\n${list.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}\n\n${any ? '全部照建議就回「同意」。' : ''}要自己答就一題一行寫「第幾題. 回答」，例如「2. 不用」${any ? '，沒寫到的照建議' : ''}。`,
        ...(any && { ok: '全部照建議', onOk: () => { void a.answerRound(list[0].id) } }),
        onReply: t => { void a.answerRound(list[0].id, roundAnswers(t, list.length)) },
      })
    }
    for (const c of f.cards.filter(x => x.status === 'open' && !x.deputy && !grouped.has(x.id))) { // 副局長接手的不用通知
      const approval = c.kind === 'approval', plan = approval && !c.action ? f.sa.plan : undefined
      out.push({
        key: `card:${c.id}`,
        text: `${head}${roleName(f.dept, c.from)}${approval ? '請你決定' : '問你'}：\n${c.text}${plan ? `\n\n技術棧：\n${plan.stack}\n\n說明：\n${plan.summary}` : ''}`
          + (!approval ? '' : c.action === 'qa' ? '\n\n回「測」，Claude 會把網站開起來、用瀏覽器照步驟點一遍，再把結果交回來。' : c.action === 'push' ? '\n\n不同意就回原因，會先停著。' : c.action === 'continue' || c.action === 'review' ? '\n\n想給提示就直接回，會帶著提示繼續。' : '\n\n要改就回意見。'),
        ...(approval && { ok: OK_TEXT[c.action || ''] || '同意', onOk: () => { void a.approve(c.id) } }),
        onReply: t => { void a.reply(c.id, t) },
        ...(c.action === 'design' && { doc: () => { const html = a.designFiles(f.id).html; return html ? { name: 'design.html', content: html } : null } }),
      })
    }
    if (f.stage === 'pr-ask' && !f.busy && !f.error && !f.cards.some(c => c.status === 'open')) out.push({ key: `again:${f.id}`, text: `${head}寫完了，但還沒 push 開 PR。`, ok: '再試一次', onOk: () => { void a.retry(f.id) } })
    if (f.stage === 'no-team') out.push({ key: `noteam:${f.id}`, info: true, text: `${head}repo 建好了，但「${f.dept}」科還沒有 AI 團隊，不會自動開發。` })
    const sl = f.dev?.slices || []
    sl.forEach((s, i) => { if (s.status === 'done') out.push({ key: `slice:${f.id}:${f.dev!.branch}:${s.id}`, info: true, text: `${head}✅ 小功能 ${i + 1}/${sl.length}「${s.title}」做好了，測試通過。\n${s.delivers}` }) })
  }
  for (const r of reports) {
    const head = `【${r.repo} #${r.number}】${r.title}\n`
    if (r.state === 'request' && r.auto) continue // 局長玩過這一版，科長正在自己合併
    if (r.state === 'merged' && r.auto) out.push({ key: `auto:${r.id}@${r.sha}`, info: true, text: `${head}✅ 你試玩說可以的那一版，科長看過、測試也過了，已經合併。\n${r.url}` })
    if (r.state === 'request') out.push({
      key: `merge:${r.id}@${r.sha}`, ok: '同意合併', onOk: async () => { const x = await a.merge(r.id, r.sha); return `${r.repo} #${r.number} 合併好了。${x.note || ''}` },
      text: `${head}${r.dept}科長看完了，請求合併到 ${r.base}：\n${r.verdict?.summary || ''}${testedLine(r)}\n\n${r.url}`,
    })
    else if (r.state === 'blocked' && r.ci !== 'pending') out.push({ key: `blocked:${r.id}@${r.sha}:${r.reasons?.join()}`, info: true, text: `${head}⛔ 現在不能合併：${r.reasons?.join('、') || '原因不明'}${r.tested && !r.tested.ok ? testedLine(r) : ''}\n${r.url}` })
    else if (r.state === 'error') out.push({ key: `rerr:${r.id}@${r.sha}`, info: true, text: `${head}⚠️ ${r.note || '科長 review 失敗'}` })
  }
  for (const p of patterns.filter(x => x.status === 'asked')) {
    const label = ISSUE_KINDS[p.kind] || p.kind
    out.push({
      key: `rule:${p.repo}:${p.kind}`, ok: '寫成規則',
      onOk: async () => { const x = await a.writeRule(p.repo, p.kind); return `規則 PR 開好了，科長會先看一次，合併前會再請你同意：\n${x.url}` },
      text: `【${p.repo}】${p.dept}科長在 ${p.prs.length} 個 PR（${p.prs.map(n => '#' + n).join('、')}）都提到「${label}」：\n${p.samples.slice(-3).map(x => `・#${x.pr}：${x.body.slice(0, 160)}`).join('\n')}\n\n要整理成規則，寫進 docs/review-rules.md（開 PR）嗎？以後工程師寫程式、科長審查都會照這份。\n回「不用」就不再問；回其他文字會當成寫規則的提示。`,
      onReply: t => { if (/^\s*(不用|不要|算了)\s*$/.test(t)) void a.dismissRule(p.repo, p.kind); else void a.writeRule(p.repo, p.kind, t) },
    })
  }
  return out
}

// ---------- 送通知、收指令 ----------
interface State { next: number; /** 在等局長的事 → 編號 */ nums: Record<string, number>; /** 通知過的 */ seen: string[]; /** 副局長代理中，先不傳給局長的事 → 從什麼時候開始等 */ held?: Record<string, string>; /** 副局長摘要送到哪個時間點 */ digestAt?: string }

/** 副局長代理時，要決定的事先留給巡邏的 Claude（/api/remote 的 list 看得到、有編號），超過這麼久沒人處理才傳給局長 */
export const HOLD_MS = 30 * 60_000
/** 每晚幾點送副局長摘要（本地時間） */
export const DIGEST_AT = { h: 21, m: 30 }
/** 副局長從 since 之後做了什麼；沒有就回 null */
export function digestOf(flows: Flow[], since: string): string | null {
  const list = flows.flatMap(f => f.deputyLog || []).filter(x => x.at > since).sort((a, b) => a.at.localeCompare(b.at))
  if (!list.length) return null
  const hm = (iso: string) => new Date(iso).toTimeString().slice(0, 5)
  return `🧑‍💼 副局長今天幫你處理了 ${list.length} 件：\n${list.map(x => `・${hm(x.at)} ${x.text}`).join('\n')}\n\n有哪件不該自動處理的，跟 Claude 說。`
}
/** 現在該不該送摘要：過了今天的 DIGEST_AT，而且今天的還沒送 */
export function digestDue(now: Date, last: string | undefined): boolean {
  const at = new Date(now); at.setHours(DIGEST_AT.h, DIGEST_AT.m, 0, 0)
  return now >= at && (!last || new Date(last) < at)
}
/** 一輪多題的回覆：「好／同意／照建議」＝全部照建議；否則一行一題「2. 回答」 */
export function roundAnswers(t: string, n: number): Record<number, string> {
  if (/^\s*(好|同意|ok|OK|照建議|全部照建議)\s*$/.test(t)) return {}
  const out: Record<number, string> = {}
  for (const line of t.split('\n')) {
    const m = line.match(/^\s*第?\s*(\d+)\s*題?\s*[.、．:：)）]\s*(.+)$/)
    if (m) out[Number(m[1])] = m[2].trim()
  }
  if (!Object.keys(out).length) throw new Error(n === 1 ? '要寫回答' : `看不懂。全部照建議就回「同意」；要改就一題一行寫「第幾題. 回答」，例如「2. 不用」`)
  return out
}
export interface TgDeps {
  api: Api; user: number; file: string
  flows(): Flow[]; reports(): ChiefReport[]; patterns?(): ChiefPattern[]
  act: Actions
  /** 副局長正在代理 */
  deputy?(): boolean
  now?(): number
  log?(s: string): void
}
const LIMIT = 4000

export function createTelegram(d: TgDeps) {
  const log = d.log || (s => console.log('[telegram] ' + s))
  const fresh = !existsSync(d.file)
  let st: State = { next: 1, nums: {}, seen: [] }
  if (!fresh) try { st = { ...st, ...JSON.parse(readFileSync(d.file, 'utf8')) } } catch { log('紀錄檔壞了，從頭開始') }
  function save() { mkdirSync(dirname(d.file), { recursive: true }); writeFileSync(d.file + '.tmp', JSON.stringify(st)); renameSync(d.file + '.tmp', d.file) }
  const items = () => itemsOf(d.flows(), d.reports(), d.act, d.patterns?.() || [])
  if (fresh) { st.seen = items().filter(x => x.info).map(x => x.key); save() } // 剛接上：以前的進度不用補通知

  const full = (x: Item, n: number) => `#${n} ${x.text}\n\n👉 回「#${n} ${x.ok ? '同意' : '你的回答'}」${x.ok ? `（${x.ok}）` : ''}`
  async function send(text: string) {
    for (let i = 0; i < text.length; i += LIMIT) await d.api('sendMessage', { chat_id: d.user, text: text.slice(i, i + LIMIT), link_preview_options: { is_disabled: true } })
  }

  // 同時只跑一個；跑的時候又有變化就再跑一次
  let running: Promise<void> | null = null, dirty = false
  function sync(): Promise<void> {
    dirty = true
    return running ||= (async () => { while (dirty) { dirty = false; await once() } })().catch(e => log((e as Error).message)).finally(() => { running = null })
  }
  async function once() {
    const list = items(), keys = new Set(list.map(x => x.key))
    const now = d.now?.() ?? Date.now(), held = st.held ||= {}
    for (const k of Object.keys(st.nums)) if (!keys.has(k)) delete st.nums[k]
    for (const k of Object.keys(held)) if (!st.nums[k]) delete held[k]
    st.seen = st.seen.filter(k => keys.has(k))
    for (const x of list) {
      if (x.info ? st.seen.includes(x.key) : st.nums[x.key] && !held[x.key]) continue
      if (!items().some(y => y.key === x.key)) continue // 前面幾則在送的時候已經處理掉了
      if (!x.info && d.deputy?.()) {
        if (!held[x.key]) { st.nums[x.key] = st.next++; held[x.key] = new Date(now).toISOString(); save() }
        if (now - Date.parse(held[x.key]) < HOLD_MS) continue
      }
      const n = x.info ? 0 : st.nums[x.key] || st.next++
      await send(x.info ? x.text : full(x, n))
      if (x.info) st.seen.push(x.key); else { st.nums[x.key] = n; delete held[x.key] }
      save()
      if (x.doc) try { const doc = x.doc(); if (doc) await d.api('sendDocument', { chat_id: d.user, caption: `#${n} 的設計稿，用瀏覽器打開就能點` }, doc) } catch (e) { log('設計稿沒送出去：' + (e as Error).message) }
    }
    save()
  }

  function find(n: unknown) {
    const key = Object.keys(st.nums).find(k => st.nums[k] === Number(n)), x = items().find(i => i.key === key)
    return x || fail(`#${n} 已經處理過了，或沒有這個編號`)
  }
  /** 遙控的 Claude Code 交進來的指令；回傳給局長看的結果 */
  async function command(b: { cmd?: unknown; target?: unknown; text?: unknown }): Promise<string> {
    const target = String(b.target ?? '').trim(), text = String(b.text ?? '').trim()
    if (b.cmd === 'list') return status()
    if (b.cmd === 'new') { d.act.addProject(target, text); return `「${target}」開好了，分類員想好會來問。` }
    if (b.cmd === 'bug' || b.cmd === 'feature') {
      const f = d.flows().find(x => x.project === target) || fail(`沒有「${target}」這個專案。有：${d.flows().map(x => x.project).join('、') || '（沒有）'}`)
      await d.act.change(f.id, b.cmd, text)
      return `交給「${target}」的 PM 了。`
    }
    if (b.cmd !== 'ok' && b.cmd !== 'say') fail('不認得的指令')
    const x = find(target)
    if (b.cmd === 'say' && !text) fail('要寫內容')
    const r = b.cmd === 'ok' ? (x.onOk || fail(`#${target} 是問題，要寫回答`))() : (x.onReply || fail(`#${target} 只能同意，不能寫意見`))(text)
    delete st.nums[x.key]; delete st.held?.[x.key]; save() // 馬上忘掉：同一件事又冒出來（例如再試一次又失敗、合併沒成功）才會用新編號再通知
    try { return await r || `#${target} 收到。` } finally { void sync() }
  }
  function status() {
    const fs = d.flows(), reps = d.reports(), wait = items().filter(x => st.nums[x.key])
    return (fs.map(f => {
      const sl = f.dev?.slices || [], n = sl.filter(s => s.status === 'done').length, doing = f.stage === 'dev' && sl.find(s => s.id === f.dev!.slice)
      return `【${f.project}】${stageText(f, reps)}${sl.length ? `，小功能 ${n}/${sl.length}` : ''}${doing ? `，正在做「${doing.title}」` : ''}${f.busy ? `\n　${f.busy}` : ''}${f.error ? `\n　⚠️ ${f.error}` : ''}`
    }).join('\n') || '現在沒有專案。') + `\n\n${wait.length ? '在等你：\n\n' + wait.map(x => full(x, st.nums[x.key])).join('\n\n') : '沒有事在等你。'}`
  }
  /** 每晚送一次副局長摘要；沒事就不送 */
  async function digest(now = new Date()) {
    if (!digestDue(now, st.digestAt)) return
    const since = st.digestAt || new Date(now.getTime() - 86400000).toISOString(), text = digestOf(d.flows(), since)
    if (text) await send(text)
    st.digestAt = now.toISOString(); save()
  }
  function start() { void sync(); setInterval(() => { void sync(); void digest().catch(e => log('摘要沒送出去：' + (e as Error).message)) }, 60000).unref(); log('已啟動') } // 剛才沒送成功的再送
  return { sync, command, start, digest }
}
function fail(msg: string): never { throw new Error(msg) }
