// 手機版：要局長決定的事傳到 Telegram，按按鈕＝同意，回覆文字＝回答或修改意見；也能下指令開專案、回報 bug
//   做法：每次資料有變就重算「現在有哪些事在等局長」，跟送過的比對——新的送出去，處理完的拿掉按鈕。
//   按下去的時候也重算一次，所以舊訊息、在網頁處理過的、PR 又有新推送的，都不會誤觸。
//   token 只放 data/.env（權限 600），不進 config.json、不給網頁。只收局長本人的私訊。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseEnv } from 'node:util'
import { ROLE_NAME, STAGE_TEXT } from '../src/domain/flow.ts'
import type { ChiefReport, Flow } from '../src/domain/types.ts'

// ---------- 連線 ----------
export interface Doc { name: string; content: string }
export type Api = <T = unknown>(method: string, params?: Record<string, unknown>, opts?: { signal?: AbortSignal; timeout?: number; doc?: Doc }) => Promise<T>

export class TgError extends Error {
  code: number; retryAfter: number
  constructor(message: string, code = 0, retryAfter = 0) { super(message); this.code = code; this.retryAfter = retryAfter }
}
/** token 是網址的一部分，所以錯誤訊息一律先遮掉 */
export function createApi(token: string, doFetch: typeof fetch = fetch, base = 'https://api.telegram.org'): Api {
  const hide = (s: string) => s.split(token).join('***')
  return async (method, params = {}, opts = {}) => {
    const t = AbortSignal.timeout(opts.timeout ?? 20000)
    const init: RequestInit = { method: 'POST', signal: opts.signal ? AbortSignal.any([opts.signal, t]) : t }
    if (opts.doc) {
      const form = new FormData()
      for (const [k, v] of Object.entries(params)) form.set(k, typeof v === 'string' ? v : JSON.stringify(v))
      form.set('document', new Blob([opts.doc.content]), opts.doc.name)
      init.body = form
    } else { init.headers = { 'content-type': 'application/json' }; init.body = JSON.stringify(params) }
    let r: { ok?: boolean; result?: unknown; error_code?: number; description?: string; parameters?: { retry_after?: number } }
    try { r = await (await doFetch(`${base}/bot${token}/${method}`, init)).json() } catch (e) { throw new TgError(hide(`連不到 Telegram（${method}）：${(e as Error).message}`)) }
    if (!r.ok) throw new TgError(hide(`Telegram 回錯誤（${method}）：${r.description || '沒有說明'}`), r.error_code, r.parameters?.retry_after)
    return r.result as never
  }
}

export interface TgSettings { token: string; user: number }
export const envFile = (dataDir: string) => join(dataDir, '.env')
export const readSettings = (dataDir: string) => (existsSync(envFile(dataDir)) ? parseSettings(readFileSync(envFile(dataDir), 'utf8')) : null)
export function parseSettings(text: string): TgSettings | null {
  const e = parseEnv(text), user = Number(e.OFFICE_TELEGRAM_USER)
  return e.OFFICE_TELEGRAM_TOKEN && Number.isSafeInteger(user) && user > 0 ? { token: e.OFFICE_TELEGRAM_TOKEN, user } : null
}

// ---------- 現在有哪些事在等局長 ----------
export interface Actions {
  approve(cardId: string): unknown
  reply(cardId: string, text: string): unknown
  sortAnswer(id: string, text: string): unknown
  confirm(id: string, dept: string, repoName: string): unknown
  retry(id: string): unknown
  change(id: string, kind: string, text: string): Promise<unknown>
  designFiles(id: string): { readme: string; html: string }
  merge(id: string, sha: string): Promise<{ note?: string }>
  depts(): string[]
  addDept(name: string): void
  addProject(name: string, desc: string): void
}
export interface Item {
  key: string; text: string
  /** 按鈕上的字和按了要做的事。回傳 Promise 的話，做完把那段文字傳給局長 */
  ok?: string; onOk?: () => void | Promise<string>
  /** 回覆那則訊息要做的事 */
  onReply?: (text: string) => void
  /** 只是通知，送一次就好 */
  info?: boolean
  doc?: () => Doc | null
}
const OK_TEXT: Record<string, string> = { slices: '同意這樣切', design: '同意設計', continue: '繼續', review: '再修一輪', push: '同意 push 並開 PR' }

export function itemsOf(flows: Flow[], reports: ChiefReport[], a: Actions): Item[] {
  const out: Item[] = []
  for (const f of flows) {
    const head = `【${f.project}】`
    if (f.error && !f.busy) out.push({ key: `err:${f.id}`, text: `${head}⚠️ ${STAGE_TEXT[f.stage]}的時候出錯了：\n${f.error}`, ok: '再試一次', onOk: () => { void a.retry(f.id) } })
    if (f.stage === 'sort' && !f.busy && f.sort.msgs.at(-1)?.who === 'ai') {
      out.push({ key: `sort:${f.id}:${f.sort.msgs.length}`, text: `${head}分類員問你：\n${f.sort.msgs.at(-1)!.text}\n\n回覆這則就是回答。`, onReply: t => { void a.sortAnswer(f.id, t) } })
    }
    const p = f.sort.proposal
    if (f.stage === 'repo' && p) {
      const go = (dept: string, repo: string) => { if (p.isNew && dept === p.dept && !a.depts().includes(dept)) a.addDept(dept); void a.confirm(f.id, dept, repo) }
      out.push({
        key: `repo:${f.id}`, ok: '同意，建 repo', onOk: () => go(p.dept, p.repoName),
        text: `${head}分好了\n科室：${p.dept}${p.isNew ? '（新科室）' : ''}\n原因：${p.reason}\nGitHub repo：${p.repoName}\n\n要改就回覆科室、repo 名稱（例如「工作 my-app」，只寫一個也可以），會直接照你寫的建。\n科室有：${a.depts().join('、')}`,
        onReply: t => {
          const words = t.trim().split(/\s+/), dept = words.find(w => a.depts().includes(w) || w === p.dept), repo = words.find(w => w !== dept && /^[A-Za-z0-9._-]+$/.test(w))
          if (words.length !== [dept, repo].filter(Boolean).length) throw new Error('看不懂。請寫「科室 repo名稱」，例如「工作 my-app」')
          go(dept || p.dept, repo || p.repoName)
        },
      })
    }
    for (const c of f.cards.filter(x => x.status === 'open')) {
      const approval = c.kind === 'approval', plan = approval && !c.action ? f.sa.plan : undefined
      out.push({
        key: `card:${c.id}`,
        text: `${head}${ROLE_NAME[c.from]}${approval ? '請你決定' : '問你'}：\n${c.text}${plan ? `\n\n技術棧：\n${plan.stack}\n\n說明：\n${plan.summary}` : ''}\n\n`
          + (!approval ? '回覆這則就是回答。' : c.action === 'push' ? '不同意就回覆原因，會先停著。' : c.action === 'continue' || c.action === 'review' ? '想給提示就直接回覆，會帶著提示繼續。' : '要改就回覆意見。'),
        ...(approval && { ok: OK_TEXT[c.action || ''] || '同意', onOk: () => { void a.approve(c.id) } }),
        onReply: t => { void a.reply(c.id, t) },
        ...(c.action === 'design' && { doc: () => { const html = a.designFiles(f.id).html; return html ? { name: 'design.html', content: html } : null } }),
      })
    }
    if (f.stage === 'pr-ask' && !f.busy && !f.error && !f.cards.some(c => c.status === 'open')) out.push({ key: `again:${f.id}`, text: `${head}先不 push，停在這裡。想好了再按。`, ok: '重新請示', onOk: () => { void a.retry(f.id) } })
    if (f.stage === 'no-team') out.push({ key: `noteam:${f.id}`, info: true, text: `${head}repo 建好了，但「${f.dept}」科還沒有 AI 團隊，不會自動開發。` })
    const sl = f.dev?.slices || []
    sl.forEach((s, i) => { if (s.status === 'done') out.push({ key: `slice:${f.id}:${f.dev!.branch}:${s.id}`, info: true, text: `${head}✅ 小功能 ${i + 1}/${sl.length}「${s.title}」做好了，測試通過。\n${s.delivers}` }) })
  }
  for (const r of reports) {
    const head = `【${r.repo} #${r.number}】${r.title}\n`
    if (r.state === 'request') out.push({
      key: `merge:${r.id}@${r.sha}`, ok: '同意合併', onOk: async () => { const x = await a.merge(r.id, r.sha); return `${r.repo} #${r.number} 合併好了。${x.note || ''}` },
      text: `${head}${r.dept}科長看完了，請求合併到 ${r.base}：\n${r.verdict?.summary || ''}\n\n${r.url}`,
    })
    else if (r.state === 'blocked' && r.ci !== 'pending') out.push({ key: `blocked:${r.id}@${r.sha}:${r.reasons?.join()}`, info: true, text: `${head}⛔ 現在不能合併：${r.reasons?.join('、') || '原因不明'}\n${r.url}` })
    else if (r.state === 'error') out.push({ key: `rerr:${r.id}@${r.sha}`, info: true, text: `${head}⚠️ ${r.note || '科長 review 失敗'}` })
  }
  return out
}

// ---------- 機器人 ----------
interface State { offset: number; /** 等處理的事 → 訊息編號（太長會切成幾則） */ sent: Record<string, number[]>; /** 通知過的 */ seen: string[] }
interface Msg { message_id: number; from?: { id: number }; chat: { id: number; type: string }; text?: string; reply_to_message?: { message_id: number } }
export interface Update { update_id: number; message?: Msg; callback_query?: { id: string; from: { id: number }; message?: Msg; data?: string } }

export interface TgDeps {
  api: Api; user: number; file: string
  flows(): Flow[]; reports(): ChiefReport[]
  act: Actions
  /** 更新程式並重開（裝成背景服務才有） */
  update?(): Promise<string>
  log?(s: string): void
}
const LIMIT = 4000
const HELP = `可以這樣用：
/new 名稱 說明 — 開新專案
/bug 專案 內容 — 回報 bug
/feature 專案 內容 — 加功能
/status — 現在做到哪

要你決定的事我會傳過來：按按鈕＝同意，回覆那則訊息＝回答或修改意見。`

export function createTelegram(d: TgDeps) {
  const log = d.log || (s => console.log('[telegram] ' + s))
  const fresh = !existsSync(d.file)
  let st: State = { offset: 0, sent: {}, seen: [] }
  if (!fresh) try { st = { ...st, ...JSON.parse(readFileSync(d.file, 'utf8')) } } catch { log('紀錄檔壞了，從頭開始') }
  function save() { mkdirSync(dirname(d.file), { recursive: true }); writeFileSync(d.file + '.tmp', JSON.stringify(st)); renameSync(d.file + '.tmp', d.file) }
  const items = () => itemsOf(d.flows(), d.reports(), d.act)
  if (fresh) { st.seen = items().filter(x => x.info).map(x => x.key); save() } // 剛接上：以前的進度不用補通知

  async function send(text: string, button?: string, replyTo?: number) {
    const ids: number[] = []
    for (let i = 0; i < text.length || !i; i += LIMIT) {
      const last = i + LIMIT >= text.length
      const m = await d.api<{ message_id: number }>('sendMessage', {
        chat_id: d.user, text: text.slice(i, i + LIMIT) || '（空的）', link_preview_options: { is_disabled: true },
        ...(last && button && { reply_markup: { inline_keyboard: [[{ text: button, callback_data: 'ok' }]] } }),
        ...(replyTo && !i && { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }),
      })
      ids.push(m.message_id)
    }
    return ids
  }
  const say = (text: string, replyTo?: number) => send(text, undefined, replyTo).then(() => {}, e => log((e as Error).message))
  const unbutton = (id: number) => d.api('editMessageReplyMarkup', { chat_id: d.user, message_id: id }).catch(() => {}) // 訊息被刪了也沒關係

  // 同時只跑一個；跑的時候又有變化就再跑一次
  let running: Promise<void> | null = null, dirty = false
  function sync(): Promise<void> {
    dirty = true
    return running ||= (async () => { while (dirty) { dirty = false; await once() } })().catch(e => log((e as Error).message)).finally(() => { running = null })
  }
  async function once() {
    const list = items(), keys = new Set(list.map(x => x.key))
    for (const [k, ids] of Object.entries(st.sent)) if (!keys.has(k)) { delete st.sent[k]; save(); await unbutton(ids.at(-1)!) }
    st.seen = st.seen.filter(k => keys.has(k))
    for (const x of list) {
      if (x.info ? st.seen.includes(x.key) : st.sent[x.key]) continue
      if (!items().some(y => y.key === x.key)) continue // 前面幾則在送的時候已經處理掉了
      const ids = await send(x.text, x.ok)
      if (x.info) st.seen.push(x.key); else st.sent[x.key] = ids
      save()
      if (x.doc) try { const doc = x.doc(); if (doc) await d.api('sendDocument', { chat_id: d.user, caption: '用瀏覽器打開就能點' }, { doc, timeout: 60000 }) } catch (e) { log('設計稿沒送出去：' + (e as Error).message) }
    }
  }

  const keyOf = (mid: number) => Object.keys(st.sent).find(k => st.sent[k].includes(mid))
  /** 做完一件事：拿掉按鈕、忘掉這則，之後同一件事又冒出來（例如再試一次又失敗）才會重新通知 */
  async function done(key: string) { const ids = st.sent[key]; delete st.sent[key]; save(); if (ids) await unbutton(ids.at(-1)!) }

  async function press(q: NonNullable<Update['callback_query']>) {
    const toast = (text: string) => d.api('answerCallbackQuery', { callback_query_id: q.id, text: text.slice(0, 190) }).catch(() => {})
    if (q.data === 'update' && d.update) { await toast('開始更新'); if (q.message) await unbutton(q.message.message_id); return update() }
    const key = q.message && keyOf(q.message.message_id), x = key && items().find(i => i.key === key)
    if (!x || !x.onOk) { await toast('這件事已經處理過了'); if (q.message) await unbutton(q.message.message_id); return }
    try {
      const r = x.onOk()
      if (r) r.then(t => say(t), e => say('沒成功：' + (e as Error).message))
    } catch (e) { await toast('沒成功'); return say('沒成功：' + (e as Error).message, q.message!.message_id) }
    await Promise.all([done(x.key), toast('收到')]) // done 要馬上記，不然同一件事又冒出來的新通知會被當成這一則
  }

  async function text(m: Msg) {
    const t = (m.text || '').trim()
    if (!t) return say('我只看得懂文字。', m.message_id)
    if (t.startsWith('/')) return command(t, m.message_id)
    const list = items()
    let x: Item | undefined
    if (m.reply_to_message) {
      const key = keyOf(m.reply_to_message.message_id)
      x = list.find(i => i.key === key)
      if (!x) return say('那則已經處理過了，或不是在等你決定的事。', m.message_id)
      if (!x.onReply) return say('這件事只能按按鈕。', m.message_id)
    } else { // 沒有用回覆：只有一個「問題」在等才當成回答；請你同意的事一定要回覆那則，免得打錯
      const qs = list.filter(i => i.onReply && !i.ok && st.sent[i.key])
      if (qs.length !== 1) return say(qs.length ? `有 ${qs.length} 題在等，請用「回覆」選你要回答的那一則。` : HELP, m.message_id)
      x = qs[0]
    }
    try { x.onReply!(t) } catch (e) { return say('沒成功：' + (e as Error).message, m.message_id) }
    await Promise.all([done(x.key), d.api('setMessageReaction', { chat_id: d.user, message_id: m.message_id, reaction: [{ type: 'emoji', emoji: '👍' }] }).catch(() => {})])
  }

  async function command(t: string, mid: number) {
    const [, name, rest] = /^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/.exec(t) || ['', '', '']
    try {
      if (name === 'new') {
        const [, title, desc] = (rest.includes('\n') ? /^([^\n]+)\n([\s\S]*)$/ : /^(\S+)\s+([\s\S]*)$/).exec(rest) || fail('這樣寫：/new 名稱 說明\n名稱有空格的話，名稱寫第一行、說明寫第二行')
        d.act.addProject(title.trim(), desc.trim())
        return say(`「${title.trim()}」開好了，分類員想好會來問你。`, mid)
      }
      if (name === 'bug' || name === 'feature') {
        const fs = d.flows(), ready = fs.filter(f => f.stage === 'pr')
        const named = fs.filter(f => rest === f.project || (rest.startsWith(f.project) && /^\s/.test(rest.slice(f.project.length)))).sort((a, b) => b.project.length - a.project.length)[0]
        const f = named || (ready.length === 1 ? ready[0] : fail(ready.length ? `要寫是哪個專案，例如：/${name} ${ready[0].project} 內容\n可以選：${ready.map(x => x.project).join('、')}` : '現在沒有做完的專案可以改。'))
        const body = (named ? rest.slice(f.project.length) : rest).trim()
        if (!body) fail(`要寫內容，例如：/${name} ${f.project} 內容`)
        d.act.change(f.id, name, body).then(() => say(`收到，交給「${f.project}」的 PM 了。`, mid), e => say('沒成功：' + (e as Error).message, mid)) // 要查 GitHub，不卡住收訊息
        return
      }
      if (name === 'status') return say(status(), mid)
      if (name === 'update') return d.update ? void await d.api('sendMessage', { chat_id: d.user, text: '要更新成 GitHub 上最新的版本並重開嗎？正在做的事會中斷，重開後按「再試一次」接著做。', reply_markup: { inline_keyboard: [[{ text: '更新並重開', callback_data: 'update' }]] } }) : say('沒有裝成背景服務，不能從這裡更新。', mid)
      return say(HELP, mid)
    } catch (e) { return say((e as Error).message, mid) }
  }
  function status() {
    const fs = d.flows()
    if (!fs.length) return '現在沒有專案。用 /new 開一個。'
    const wait = items().filter(x => !x.info).length
    return fs.map(f => {
      const sl = f.dev?.slices || [], n = sl.filter(s => s.status === 'done').length, doing = f.stage === 'dev' && sl.find(s => s.id === f.dev!.slice)
      return `【${f.project}】${STAGE_TEXT[f.stage]}${sl.length ? `，小功能 ${n}/${sl.length}` : ''}${doing ? `，正在做「${doing.title}」` : ''}${f.busy ? `\n　${f.busy}` : ''}${f.error ? `\n　⚠️ ${f.error}` : ''}`
    }).join('\n') + `\n\n${wait ? `有 ${wait} 件事在等你。` : '沒有事在等你。'}`
  }
  let updating = false
  function update() {
    if (updating) return
    updating = true
    d.update!().then(t => say(t), e => say('更新失敗，繼續用原本的版本：' + (e as Error).message)).finally(() => { updating = false })
  }

  async function handle(u: Update) {
    const from = u.callback_query?.from ?? u.message?.from, chat = u.callback_query ? u.callback_query.message?.chat : u.message?.chat
    if (from?.id !== d.user || chat?.id !== d.user || chat.type !== 'private') return log(`忽略不是局長的訊息（來自 ${from?.id ?? '不明'}）`)
    if (u.callback_query) await press(u.callback_query); else if (u.message) await text(u.message)
    void sync()
  }

  // ---------- 收訊息（長輪詢） ----------
  const stopper = new AbortController()
  const nap = (ms: number) => new Promise<void>(r => { const t = setTimeout(r, ms); stopper.signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })
  async function poll() {
    let wait = 1000
    while (!stopper.signal.aborted) {
      let list: Update[]
      try {
        list = await d.api<Update[]>('getUpdates', { offset: st.offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, { signal: stopper.signal, timeout: 45000 })
        wait = 1000
      } catch (e) {
        if (stopper.signal.aborted) return
        log((e as Error).message); await nap((e as TgError).retryAfter * 1000 || wait); wait = Math.min(wait * 2, 60000); continue
      }
      for (const u of list) {
        st.offset = u.update_id + 1; save() // 先記再做：做到一半當掉，寧可請局長再按一次，也不要重複做
        try { await handle(u) } catch (e) { log('處理訊息出錯：' + (e as Error).message) }
      }
    }
  }
  function start() {
    void d.api('setMyCommands', { commands: [{ command: 'new', description: '開新專案' }, { command: 'bug', description: '回報 bug' }, { command: 'feature', description: '加功能' }, { command: 'status', description: '現在做到哪' }, ...(d.update ? [{ command: 'update', description: '更新程式' }] : []), { command: 'help', description: '怎麼用' }] }).catch(e => log((e as Error).message))
    void poll(); void sync()
    const t = setInterval(() => { void sync() }, 60000) // 剛才沒送成功的再送
    stopper.signal.addEventListener('abort', () => clearInterval(t), { once: true })
    log('已啟動')
  }
  return { sync, handle, start, stop: () => stopper.abort() }
}
function fail(msg: string): never { throw new Error(msg) }
