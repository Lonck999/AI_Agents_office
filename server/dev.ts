// 工作科第 2 階段：SA 拆工作 → 資料庫＋後端訂規格、設計做線框（給局長同意）→ 三人同時寫 → 串接 → 自我檢查 → 合回整合分支
//   規則（會議紀錄「工作科第 2 階段的細節」）：
//   - 不用串接的部分各寫各的；要串接的，先做完的人去跟還沒做完的人說「先等你」，對方做完再通知他來串接
//   - 同時最多 2 個 AI 在跑，其他人排隊；每次最多 15 分鐘或 50 步，超過就到交流區問要不要繼續
//   - 自我檢查最多 3 次，還不過就到交流區問局長；過不過看後端自己跑的測試（verify.ts），不看 AI 回報的
//   - commit、merge 由後端做；push 和開 PR 前要局長同意
import { AsyncLocalStorage } from 'node:async_hooks'
import { ROLE_NAME } from '../src/domain/flow.ts'
import type { Beat, DevRole, DevTask, Flow, FlowCard, FlowRole, Project } from '../src/domain/types.ts'
import type { Config } from './config.ts'
import { code, LIMITS, type CodeResult } from './coder.ts'
import { run } from './run.ts'
import { createVerify, type Verify } from './verify.ts'
import { ROLE_BRANCH, type Workspace } from './workspace.ts'

export interface DevCtx {
  get(id: string): Flow | undefined
  save(f: Flow): void
  beat(f: Flow, b: Omit<Beat, 'id' | 'at' | 'dept'>, delayMs?: number): void
  cards(f: Flow, from: FlowRole, texts: string[], kind?: FlowCard['kind'], extra?: Pick<FlowCard, 'action' | 'taskId'>): void
  project(f: Flow): Project | undefined
  config(): Config
  askJSON<T>(prompt: string): Promise<T>
  dataDir: string
  ws: Workspace
  /** 測試用：換掉真的 AI */
  coder?: (dir: string, prompt: string) => Promise<CodeResult>
  /** 測試用：換掉真的跑測試 */
  verify?: Verify
}

/** 每個角色負責的資料夾（避免三個人同時改到同一個檔案） */
export const ROLE_DIR: Record<DevRole, string> = { design: 'docs/design', db: 'db', be: 'server', fe: 'web' }
const ORDER: DevRole[] = ['db', 'be', 'fe', 'design']
const MAX_CHECK = 3
/** 什麼才算有用的測試（做法參考 mattpocock/skills 的 tdd，MIT） */
const TEST_RULES = `測試要求：
- 先寫會失敗的測試，再寫剛好讓它通過的程式；一次一個行為
- 從公開的介面測行為（API、畫面上看得到的結果），不要測內部函式或 mock 自己的模組
- 預期值寫死成已知的正確答案（來自規格），不要用跟程式一樣的算法再算一次`
const now = () => new Date().toISOString()
const rid = () => Math.random().toString(36).slice(2, 10)
function fail(msg: string): never { throw new Error(msg) }

/** 同時最多 n 個 AI 在跑；排隊的先標成「排隊」 */
export function createSlots(n: number) {
  let used = 0
  const waiting: (() => void)[] = []
  return {
    async run<T>(onQueued: () => void, fn: () => Promise<T>): Promise<T> {
      if (used >= n) { onQueued(); await new Promise<void>(r => waiting.push(r)) } else used++
      try { return await fn() } finally { const next = waiting.shift(); if (next) next(); else used-- }
    },
    get busy() { return used },
  }
}

/** AI 最後一行的 JSON（{"tests": "pass", "summary": "..."}）；沒有就當成沒說 */
export function lastJSON(text: string): { tests?: string; summary?: string; ok?: boolean } {
  const m = [...text.matchAll(/\{[^{}]*\}/g)].pop()
  if (!m) return {}
  try { return JSON.parse(m[0]) } catch { return {} }
}

/** SA 拆出來的工作：每個角色一件（沒有畫面就不用設計），串接順序固定 資料庫 → 後端 → 前端 */
export function normalizeTasks(raw: unknown, hasUI: boolean): DevTask[] {
  const list = Array.isArray(raw) ? raw : []
  const pick = (role: DevRole) => list.find((x: { role?: string }) => x && x.role === role) as { title?: string; detail?: string } | undefined
  const roles: DevRole[] = hasUI ? ['design', 'db', 'be', 'fe'] : ['db', 'be', 'fe']
  const WAIT: Partial<Record<DevRole, DevRole>> = { be: 'db', fe: 'be' }
  return roles.map(role => {
    const t = pick(role)
    return {
      id: rid(), role, status: 'todo' as const, waitFor: WAIT[role],
      title: String(t?.title || `${ROLE_NAME[role]}的部分`).slice(0, 40),
      detail: String(t?.detail || '').slice(0, 2000),
    }
  })
}

export function createDev(c: DevCtx) {
  const slots = createSlots(2)
  const testSlots = createSlots(2) // 跑測試不佔 AI 的名額，但也不要一次全開
  const runTests = c.verify || createVerify(c.dataDir)
  const ai = (dir: string, prompt: string) => (c.coder ? c.coder(dir, prompt) : code(c.config(), c.dataDir, dir, prompt))
  const repoOf = (f: Flow) => c.project(f)?.repo?.full || fail('這個專案還沒有 repo')

  /** 原子地改一件任務（中間不 await，不會蓋掉別的角色同時寫入的狀態） */
  function patch(id: string, taskId: string, p: Partial<DevTask>) {
    const f = c.get(id); if (!f?.dev) return
    const t = f.dev.tasks.find(x => x.id === taskId); if (!t) return
    Object.assign(t, p); c.save(f)
  }
  const task = (id: string, taskId: string) => c.get(id)?.dev?.tasks.find(x => x.id === taskId)
  const taskOf = (f: Flow, role: DevRole) => f.dev?.tasks.find(x => x.role === role)

  function context(f: Flow) {
    const plan = f.sa.plan
    return `專案：${f.project}
技術棧：
${plan?.stack || '（沒有）'}
架構摘要：
${plan?.summary || '（沒有）'}
PM 的需求文件：
${f.pm.requirements || '（沒有）'}`
  }
  function rules(role: DevRole) {
    return `工作規則：
- 你在一個 git worktree 裡（目前目錄）。不要 commit、不要 push，後端會幫你 commit。
- 你能用的指令只有：npm install／ci／test／run build／run test／run lint、npx vitest、npx tsc、git status／diff／log，要刪檔用 git rm（不能用 rm）。網路只通 npm。不能用 cd，要在子資料夾跑就用 --prefix，例如 npm test --prefix ${ROLE_DIR[role]}。
- 你只負責 ${ROLE_DIR[role]}/ 這個資料夾（docs/ 可以加說明）。不要改別人的資料夾，缺東西就在回報裡寫出來。
- 規格在 docs/spec.md，一定要照規格做；設計稿在 docs/design/（有的話）。
- 回覆用台灣繁體中文。最後一行只輸出 JSON：{"tests": "pass" 或 "fail" 或 "none", "summary": "一句話說你做了什麼"}`
  }

  // ---------- 開工：SA 拆工作 ----------
  async function start(id: string) {
    const f = c.get(id) || fail('找不到這個流程')
    const full = repoOf(f)
    const branch = `feat/office-${f.sa.rev || 1}`
    c.save({ ...f, stage: 'dev', busy: 'SA 在拆工作…', error: undefined, dev: { branch, tasks: [], design: 'todo' } })
    await c.ws.ensure(full, branch)
    const r = await c.askJSON<{ hasUI?: boolean; tasks?: unknown }>(
`你是「${f.dept}科」的 SA。局長同意了你的架構，現在要把工作分給團隊：設計（UI/UX）、資料庫、後端、前端，每人一件。

${context(f)}

分工固定：資料庫做 db/（資料表、migration、種子資料），後端做 server/（API），前端做 web/（畫面），設計做 docs/design/（頁面清單、操作流程、可以點的 HTML 線框）。
串接順序：資料庫 → 後端 → 前端。每件工作的 detail 要具體寫出要做什麼、交付什麼（台灣繁體中文，條列）。
這個專案沒有畫面（例如純 API 或指令工具）就把 hasUI 設成 false，不用設計。

{"hasUI": true, "tasks": [{"role": "design", "title": "短標題", "detail": "要做什麼"}, {"role": "db", ...}, {"role": "be", ...}, {"role": "fe", ...}]}`)
    const g = c.get(id)!
    const tasks = normalizeTasks(r.tasks, r.hasUI !== false)
    // SA 起身一趟，依序走去分給設計、資料庫、後端、前端（💬），全部講完才回座位
    if (tasks.length) c.beat(g, { actor: 'sa', kind: 'visit', target: tasks[0].role, targets: tasks.map(t => t.role) }) // 一趟依序交代完每個人才回座位
    c.save({ ...g, busy: undefined, dev: { ...g.dev!, tasks, design: tasks.some(t => t.role === 'design') ? 'todo' : 'approved' } })
    // 設計和訂規格同時開始
    const jobs: Promise<unknown>[] = [spec(id)]
    const d = tasks.find(t => t.role === 'design'); if (d) jobs.push(design(id, d.id))
    await Promise.all(jobs)
  }

  // ---------- 資料庫＋後端訂規格（寫在整合分支上） ----------
  async function spec(id: string) {
    const f = c.get(id)!, full = repoOf(f), branch = f.dev!.branch
    const dir = await c.ws.worktree(full, 'spec', branch)
    const be = taskOf(f, 'be')!, db = taskOf(f, 'db')!
    const g = c.get(id)!; c.beat(g, { actor: 'db', kind: 'visit', target: 'be' }, 2e3); c.save(g) // 兩人湊在一起訂規格
    const mark = (st: DevTask['status'], note?: string) => { patch(id, db.id, { status: st, note }); patch(id, be.id, { status: st, note }) }
    const res = await slots.run(() => mark('queued', '排隊中（同時最多 2 個 AI 在跑）'), () => {
      mark('coding', '和後端一起訂規格')
      return ai(dir, `你們是「${f.dept}科」的資料庫工程師和後端工程師，現在一起訂規格，之後三個人（資料庫、後端、前端）會照規格同時寫。

${context(f)}

資料庫的工作：${db.title}\n${db.detail}
後端的工作：${be.title}\n${be.detail}

請寫 docs/spec.md，內容：
1. 目錄分工：db/ 資料庫、server/ 後端、web/ 前端、docs/design/ 設計（每個資料夾各自有自己的 package.json 和測試）
2. 資料表：每張表的欄位、型別、限制、關聯
3. API：每支的方法、路徑、輸入、輸出（JSON 範例）、錯誤碼
4. 前端會用到的資料格式
5. 怎麼跑：每個資料夾的 npm test／npm run build
只寫 docs/spec.md（可以順便更新根目錄 README.md 的說明），不要寫程式。

工作規則：不要 commit、不要 push。最後一行只輸出 JSON：{"tests": "none", "summary": "一句話"}`)
    })
    if (res.limit || !res.ok) { patch(id, be.id, { status: 'todo', note: '等規格訂好' }); return stuck(id, db.id, res, '訂規格') }
    const sha = await c.ws.commit(dir, f.dept || '', '資料庫、後端', '訂規格：docs/spec.md')
    const h = c.get(id)!; h.dev!.spec = true; c.save(h)
    mark('todo', sha ? '規格訂好了' : '規格沒有變更')
    await kick(id)
  }

  // ---------- 設計：頁面清單、流程、HTML 線框 → 交流區給局長同意 ----------
  async function design(id: string, taskId: string, feedback = '') {
    const f = c.get(id)!, full = repoOf(f), t = task(id, taskId)!
    const dir = await c.ws.worktree(full, 'design', f.dev!.branch)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊中' }), () => {
      patch(id, taskId, { status: 'coding', note: feedback ? '照局長的意見修改設計' : '做設計稿', startedAt: now() })
      return ai(dir, `你是「${f.dept}科」的 UI/UX 設計師。

${context(f)}

你的工作：${t.title}\n${t.detail}
${feedback ? `\n局長對上一版設計的意見（一定要照著改）：\n${feedback}\n` : ''}
請在 docs/design/ 做：
1. README.md：頁面清單、每頁的用途和主要元件、操作流程（可以用 Mermaid）
2. index.html：一個檔案的可點擊線框原型（純 HTML＋CSS＋少量 JS，不要外部資源、不要連網路），各頁之間可以切換，標出按鈕、表單、錯誤和空狀態
只動 docs/design/。

${rules('design')}`)
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '設計')
    const sha = await c.ws.commit(dir, f.dept || '', '設計', feedback ? '設計：照意見修改' : '設計：頁面、流程、線框')
    patch(id, taskId, { status: 'waiting', note: '等局長同意設計', files: sha ? await c.ws.changed(dir) : t.files })
    const g = c.get(id)!
    g.dev!.design = 'review'
    c.beat(g, { actor: 'design', kind: 'lounge' })
    c.cards(g, 'design', [`「${f.project}」的設計${feedback ? '改好了' : '好了'}（頁面清單、流程和可以點的線框）。請到 2F 會議室看，沒問題按「同意設計」，要改就回覆意見。`], 'approval', { action: 'design', taskId })
    c.save(g)
  }
  function approveDesign(id: string, taskId: string) {
    const g = c.get(id)!; g.dev!.design = 'approved'; c.save(g)
    patch(id, taskId, { status: 'checking', note: '設計同意了，之後驗收前端畫面' })
    return kick(id)
  }

  // ---------- 排程：看誰可以開工、誰可以串接 ----------
  const running = new Set<string>()
  async function kick(id: string) {
    const f = c.get(id); if (!f?.dev?.spec) return
    const jobs: Promise<unknown>[] = []
    for (const t of f.dev.tasks) {
      if (t.role === 'design' || running.has(t.id)) continue
      if (t.status === 'todo') jobs.push(guard(t.id, () => work(id, t.id, 'own')))
      else if (t.status === 'waiting' && ready(c.get(id)!, t)) jobs.push(guard(t.id, () => joinUp(id, t.id)))
    }
    await Promise.all(jobs)
    const g = c.get(id)!
    const d = taskOf(g, 'design'), fe = taskOf(g, 'fe')
    if (d && d.status === 'checking' && fe?.status === 'done') await guard(d.id, () => review(id, d.id))
    const h = c.get(id)! // 驗收完要重讀：驗收裡面可能已經收尾過了
    if (h.dev!.tasks.every(t => t.status === 'done') && h.stage === 'dev') await guard('finish:' + id, () => finish(id))
  }
  /** 同一件工作同時只跑一條；但自己這條流程裡再進來（例如前端做完 → 設計驗收 → 退回前端修改）要放行，不然會卡死 */
  const owned = new AsyncLocalStorage<Set<string>>()
  async function guard(taskId: string, fn: () => Promise<unknown>) {
    const mine = owned.getStore()
    if (running.has(taskId)) { if (mine?.has(taskId)) await fn(); return }
    running.add(taskId)
    try { await owned.run(new Set([...(mine || []), taskId]), fn) } finally { running.delete(taskId) }
  }
  /** 等的人做完了沒（前端還要等設計同意） */
  function ready(f: Flow, t: DevTask) {
    if (!t.waitFor) return true
    const dep = taskOf(f, t.waitFor)
    if (dep && dep.status !== 'done') return false
    return t.role !== 'fe' || f.dev!.design === 'approved'
  }

  // ---------- 寫程式：先做自己的部分，要串接就等，最後自我檢查 ----------
  async function work(id: string, taskId: string, part: 'own' | 'join', hint = ''): Promise<unknown> {
    const f = c.get(id)!, full = repoOf(f), t = task(id, taskId)!, role = t.role
    const dir = await c.ws.worktree(full, role, f.dev!.branch)
    const dep = t.waitFor ? ROLE_NAME[t.waitFor] : ''
    const designNote = role === 'fe' && f.dev!.design !== 'approved' ? '\n設計稿還沒被局長同意：這次先不要做畫面，只做資料、狀態、API client 這些不用畫面的部分。' : ''
    const what = part === 'own'
      ? (t.waitFor ? `這次先做「不需要${dep}」的部分（${dep}還在做）；需要串接${dep}的地方先留介面或假資料，標 TODO。${designNote}` : '把這件工作完整做完，附上測試。')
      : `${dep}做完了，他的分支已經合進你的資料夾。現在把需要串接${dep}的部分接上，拿掉假資料和 TODO，附上測試。${role === 'fe' ? '設計稿已同意，照 docs/design/ 做畫面。' : ''}`
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊中（同時最多 2 個 AI 在跑）' }), () => {
      patch(id, taskId, { status: 'coding', note: part === 'own' ? '寫自己的部分' : `串接${dep}`, startedAt: t.startedAt || now() })
      return ai(dir, `你是「${f.dept}科」的${ROLE_NAME[role]}工程師。

${context(f)}

你的工作：${t.title}\n${t.detail}

這次要做的：${what}
${hint ? `\n局長給的提示：${hint}\n` : ''}
${rules(role)}`)
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, part === 'own' ? '寫程式' : '串接')
    const sha = await c.ws.commit(dir, f.dept || '', ROLE_NAME[role], `${t.title}${part === 'own' && t.waitFor ? '（先做不用串接的部分）' : part === 'join' ? `（串接${dep}）` : ''}`)
    const j = lastJSON(res.text)
    patch(id, taskId, { files: sha ? await c.ws.changed(dir) : task(id, taskId)?.files, note: j.summary?.slice(0, 200) })
    const g = c.get(id)!
    if (part === 'own' && t.waitFor && !ready(g, task(id, taskId)!)) {
      // 先做完的人去跟還沒做完的人說「先等你」
      c.beat(g, { actor: role, kind: 'visit', target: t.waitFor })
      c.save(g)
      patch(id, taskId, { status: 'waiting', note: `自己的部分做完了，等${dep}做完再串接` })
      return
    }
    if (part === 'own' && t.waitFor) return joinUp(id, taskId)
    return check(id, taskId)
  }
  async function joinUp(id: string, taskId: string): Promise<unknown> {
    const f = c.get(id)!, t = task(id, taskId)!, dir = c.ws.dirOf(repoOf(f), t.role)
    const froms = [ROLE_BRANCH[t.waitFor!], ...(t.role === 'fe' && taskOf(f, 'design') ? [ROLE_BRANCH.design] : [])]
    for (const from of froms) {
      const m = await c.ws.merge(dir, f.dept || '', ROLE_NAME[t.role], from)
      if (!m.ok) return conflict(id, taskId, from, m.conflicts)
    }
    return work(id, taskId, 'join')
  }

  /** 自我檢查：build、測試、重複、抽元件、違反規格、防呆；最多 3 次 */
  async function check(id: string, taskId: string, hint = '') {
    const f = c.get(id)!, t = task(id, taskId)!, role = t.role, dir = c.ws.dirOf(repoOf(f), role)
    for (let i = (t.tries || 0); i < MAX_CHECK; i++) {
      const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊等自我檢查' }), () => {
        patch(id, taskId, { status: 'checking', note: `自我檢查（第 ${i + 1} 次）`, tries: i + 1 })
        return ai(dir, `你是「${f.dept}科」的${ROLE_NAME[role]}工程師，工作寫完了，現在自我檢查 ${ROLE_DIR[role]}/：
1. npm run build --prefix ${ROLE_DIR[role]} 和 npm test --prefix ${ROLE_DIR[role]} 都要過。後端會自己再跑一次，沒有測試或沒過都不算完成
2. 有沒有重複的程式、能抽成元件或函式的地方
3. 有沒有違反 docs/spec.md 的地方
4. 防呆：輸入驗證、API 錯誤處理、重複送出、邊界情況（空值、超長、0、負數）
${TEST_RULES}
發現問題就直接改好，改完重跑第 1 步。
${hint ? `\n一定要處理：${hint}\n` : ''}
${rules(role)}`)
      })
      if (res.limit || !res.ok) return stuck(id, taskId, res, '自我檢查')
      const sha = await c.ws.commit(dir, f.dept || '', ROLE_NAME[role], `${t.title}：自我檢查`)
      patch(id, taskId, { note: `自我檢查（第 ${i + 1} 次）：後端在跑測試` })
      const v = await testSlots.run(() => {}, () => runTests(dir, ROLE_DIR[role]))
      patch(id, taskId, { test: { ok: v.ok, out: v.out, at: now() }, files: sha ? await c.ws.changed(dir) : task(id, taskId)?.files })
      if (v.ok) return done(id, taskId)
      if (v.broken) return stuck(id, taskId, { ok: false, text: '', turns: 0, error: v.out }, '自我檢查')
      hint = `後端跑測試沒過：\n${v.out}`
    }
    return stuck(id, taskId, { ok: false, text: '', turns: 0, error: `自我檢查 ${MAX_CHECK} 次測試還是沒過` }, '自我檢查')
  }

  async function done(id: string, taskId: string) {
    patch(id, taskId, { status: 'done', note: '完成', doneAt: now() })
    const g = c.get(id)!, t = task(id, taskId)!
    // 做完了：走去通知在等自己的人（💬），對方就可以來串接
    const waiters = g.dev!.tasks.filter(x => x.waitFor === t.role && x.status === 'waiting').map(x => x.role)
    if (waiters.length) c.beat(g, { actor: t.role, kind: 'visit', target: waiters[0], targets: waiters }) // 有好幾個人在等就一趟通知完
    c.save(g)
    await kick(id)
  }

  /** 設計驗收前端畫面 */
  async function review(id: string, taskId: string) {
    const f = c.get(id)!, full = repoOf(f), dir = await c.ws.worktree(full, 'design', f.dev!.branch)
    const m = await c.ws.merge(dir, f.dept || '', '設計', ROLE_BRANCH.fe)
    if (!m.ok) return conflict(id, taskId, ROLE_BRANCH.fe, m.conflicts)
    const g = c.get(id)!; c.beat(g, { actor: 'design', kind: 'visit', target: 'fe' }); c.save(g)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊等驗收' }), () => {
      patch(id, taskId, { status: 'checking', note: '驗收前端畫面' })
      return ai(dir, `你是「${f.dept}科」的 UI/UX 設計師。前端照你的設計稿（docs/design/）做好了 web/，請只讀程式碼驗收：頁面有沒有齊、元件和流程跟設計一不一致、錯誤和空狀態有沒有做。
不要改任何檔案。最後一行只輸出 JSON：{"ok": true 或 false, "summary": "不一致的地方（條列在一行內）"}`)
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '驗收')
    const j = lastJSON(res.text)
    if (j.ok === false && j.summary) {
      // 不一致：設計走去找前端改（💬），前端照意見改完、自我檢查過了會再驗收一次；最多 3 輪，還不行就問局長
      const round = (task(id, taskId)!.tries || 0) + 1
      patch(id, taskId, { status: 'checking', tries: round, note: `驗收第 ${round} 次有意見：${j.summary}` })
      if (round >= 3) return stuck(id, taskId, { ok: false, text: '', turns: 0, error: `驗收 3 次還是跟設計不一致（${j.summary}）` }, '驗收')
      const fe = taskOf(c.get(id)!, 'fe')!
      const h = c.get(id)!; c.beat(h, { actor: 'design', kind: 'visit', target: 'fe' }); c.save(h)
      patch(id, fe.id, { status: 'queued', tries: 0, note: '照設計的意見修改：' + j.summary })
      return guard(fe.id, () => fix(id, fe.id, `設計驗收的意見：${j.summary}`)).then(() => kick(id))
    }
    patch(id, taskId, { status: 'done', note: '驗收通過', doneAt: now() })
    return kick(id)
  }
  async function fix(id: string, taskId: string, hint: string) {
    const f = c.get(id)!, t = task(id, taskId)!, dir = c.ws.dirOf(repoOf(f), t.role)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued' }), () => {
      patch(id, taskId, { status: 'coding', note: '照意見修改' })
      return ai(dir, `你是「${f.dept}科」的${ROLE_NAME[t.role]}工程師。照下面的意見修改：\n${hint}\n\n${rules(t.role)}`)
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '修改')
    await c.ws.commit(dir, f.dept || '', ROLE_NAME[t.role], `${t.title}：照意見修改`)
    return check(id, taskId)
  }

  // ---------- 卡住了：到交流區問局長 ----------
  function stuck(id: string, taskId: string, res: CodeResult, what: string) {
    const why = res.limit === 'time' ? `跑了 ${LIMITS.minutes} 分鐘還沒做完` : res.limit === 'turns' ? `用完 ${LIMITS.turns} 步還沒做完` : res.error || '出錯了'
    patch(id, taskId, { status: 'failed', note: `${what}：${why}` })
    const g = c.get(id)!, t = task(id, taskId)!
    c.beat(g, { actor: t.role, kind: 'lounge' })
    c.cards(g, t.role, [`${ROLE_NAME[t.role]}在「${t.title}」${what}時卡住了：${why}。要讓他繼續嗎？可以順便寫提示給他。`], 'approval', { action: 'continue', taskId })
    c.save(g)
  }
  function conflict(id: string, taskId: string, from: string, files: string[]) {
    return stuck(id, taskId, { ok: false, text: '', turns: 0, error: `合併 ${from} 有衝突（${files.join('、') || '不明檔案'}）` }, '串接')
  }
  /** 局長按「讓他繼續」（可以附提示）：從卡住的地方接著做 */
  function resume(id: string, taskId: string, hint = '') {
    const f = c.get(id)!, t = task(id, taskId) || fail('找不到這件工作')
    const n = (t.note || '')
    patch(id, taskId, { status: 'todo', tries: 0 })
    if (t.role === 'design' && f.dev!.design !== 'approved') return guard(taskId, () => design(id, taskId, hint))
    if (t.role === 'design') { patch(id, taskId, { status: 'checking' }); return guard(taskId, () => review(id, taskId)).then(() => kick(id)) } // 設計同意後卡住的只會是驗收
    if (n.startsWith('訂規格')) return spec(id)
    if (n.startsWith('自我檢查') || n.startsWith('修改')) return guard(taskId, () => check(id, taskId, hint))
    if (n.startsWith('串接')) return guard(taskId, () => joinUp(id, taskId))
    return guard(taskId, () => work(id, taskId, 'own', hint)).then(() => kick(id))
  }

  // ---------- 收尾：全部合回整合分支，請局長同意 push 並開 PR ----------
  async function finish(id: string) {
    if (c.get(id)?.stage !== 'dev') return // 已經收尾過
    const f = c.get(id)!, full = repoOf(f), dir = await c.ws.worktree(full, 'spec', f.dev!.branch)
    for (const role of ORDER) {
      if (!taskOf(f, role)) continue
      const m = await c.ws.merge(dir, f.dept || '', 'SA', ROLE_BRANCH[role])
      if (!m.ok) return conflict(id, taskOf(f, role)!.id, ROLE_BRANCH[role], m.conflicts)
    }
    const g = c.get(id)!
    c.beat(g, { actor: 'sa', kind: 'lounge' })
    c.cards(g, 'sa', [`「${f.project}」寫完了：${g.dev!.tasks.map(t => `${ROLE_NAME[t.role]}「${t.title}」`).join('、')}都做完並通過自我檢查，已經合到 ${g.dev!.branch}。要 push 到 GitHub 並開 PR 給科長審嗎？`], 'approval', { action: 'push' })
    c.save({ ...g, stage: 'pr-ask' })
  }
  async function push(id: string) {
    const f = c.get(id)!, full = repoOf(f), branch = f.dev!.branch
    const r = await run('git', ['push', '-u', 'origin', branch], { cwd: c.ws.mainOf(full), timeout: 300000 })
    if (!r.ok) fail('push 失敗：' + (r.err || r.out).trim().slice(0, 300))
    const body = `${f.project}\n\n${f.dev!.tasks.map(t => `- ${ROLE_NAME[t.role]}：${t.title}`).join('\n')}\n\n規格：docs/spec.md${taskOf(f, 'design') ? '\n設計：docs/design/' : ''}\n\n（專案開發局${f.dept}科自動開的 PR）`
    const pr = await run('gh', ['pr', 'create', '--repo', full, '--base', 'main', '--head', branch, '--title', `${f.project}：第一版`, '--body', body], { timeout: 120000 })
    if (!pr.ok && !/already exists/.test(pr.err)) fail('開 PR 失敗：' + (pr.err || pr.out).trim().slice(0, 300))
    const g = c.get(id)!
    g.dev!.pr = pr.out.trim().split('\n').pop()
    c.beat(g, { actor: 'sa', kind: 'visit', target: 'pm' })
    c.save({ ...g, stage: 'pr' })
  }

  /** 後端重開：正在跑的工作標成卡住，讓局長按「讓他繼續」 */
  function recover() {
    return (f: Flow) => {
      if (!f.dev) return
      for (const t of f.dev.tasks) if (['coding', 'checking', 'queued'].includes(t.status)) {
        const what = t.note?.startsWith('自我檢查') ? '自我檢查' : t.note?.includes('規格') ? '訂規格' : t.note?.includes('驗收') ? '驗收' : '寫程式'
        stuck(f.id, t.id, { ok: false, text: '', turns: 0, error: '做到一半後端重開過' }, what)
      }
    }
  }

  return { start, approveDesign, design, resume, push, finish, kick, recover: recover() }
}
