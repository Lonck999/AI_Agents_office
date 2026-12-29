// 工作流程引擎：第 1 階段 分類 → PM 問需求 → SA 規劃 → 局長同意架構；第 2 階段（開發）交給 dev.ts
//   每一步都用局長連的 AI 想；要問局長的事變成交流區的卡片，局長回覆後再往下走。
//   畫面上的走路、💬 由 beats 驅動（後端只記「誰在什麼時候去找誰」）。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from './config.ts'
import { sample } from './ai.ts'
import { run } from './run.ts'
import { asUser } from './usage.ts'
import { floorOf, roleName } from '../src/domain/floors.ts'
import { PROMPTS } from './floor-prompts.ts'
import { hasTeam, inlineTokens, openRound, suggestionOf } from '../src/domain/flow.ts'
import type { Beat, ChiefReport, Flow, FlowCard, FlowRole, FlowsDoc, Project } from '../src/domain/types.ts'
import { createDev, firstN, qaPassed, type DevCtx } from './dev.ts'
import type { Workspace } from './workspace.ts'

export interface FlowDeps {
  getFlows(): FlowsDoc | undefined
  setFlows(doc: FlowsDoc): void
  getProjects(): Project[]
  setProjects(list: Project[]): void
  depts(): string[]
  config(): Config
  syncGithub(): Promise<unknown>
  /** 第 2 階段：工作資料夾放哪（data/），git worktree */
  dataDir: string
  ws: Workspace
  /** 測試用：換掉寫程式的 AI */
  coder?: DevCtx['coder']
  verify?: DevCtx['verify']
  openPR?: DevCtx['openPR']
  /** push 完了：請科長來看 */
  onPush?(): void
  /** 測試用：換掉問 AI、查 PR 狀態 */
  ask?: <T>(prompt: string) => Promise<T>
  prState?(url: string): Promise<string>
  /** 開副局長：例行的卡片（卡住要不要繼續、再修一輪、push 開 PR）和出錯重試照 DEPUTY 的規則自動處理，不用局長回；
   *  修 bug 時 PM 附了建議的題目直接採用建議、SA 的切法也代同意 */
  deputy?: boolean | (() => boolean)
}

/** 副局長能代同意的卡片，和同一件事（卡片的 auto 相同）最多代幾次；超過就交給局長 */
export const DEPUTY: Partial<Record<NonNullable<FlowCard['action']>, { max: number; what: string }>> = {
  continue: { max: 2, what: '讓卡住的工作繼續' },
  review: { max: 1, what: '再修一輪' },
  push: { max: Infinity, what: 'push 並開 PR' },
  slices: { max: 1, what: '同意 SA 的切法' }, // 只有修 bug 的切法帶 auto（dev.ts）；局長提意見重切就交回局長
}
/** 題目裡 PM 建議的答案：「…？（建議：…）」的括號內容，沒有就回空字串 */
export { suggestionOf } from '../src/domain/flow.ts'
const LOG_MAX = 100
/** 副局長能不能代同意這張卡片：要有規則、有 auto，而且同一件事代同意的次數還沒到上限 */
export function deputyAllows(cards: FlowCard[], c: FlowCard) {
  const rule = c.action && DEPUTY[c.action]
  if (!rule || !c.auto) return false
  return cards.filter(x => x.by === 'deputy' && x.action === c.action && x.auto === c.auto).length < rule.max
}

const now = () => new Date().toISOString()
const rid = () => Math.random().toString(36).slice(2, 10)
function fail(msg: string): never { throw new Error(msg) }
const REVIEW_LABEL = '科長退件，大家在修…'
const MAX_ROUNDS = 4 // 同一件事最多來回幾輪，避免 AI 一直問
const PM_MAX_ROUNDS = 8 // PM 問需求要準，寧可多問；一輪題目會變少，所以輪數放寬
/** PM 問需求的共同規則：照順序問、看得到才答得出的留給設計 */
const PM_ASK_RULES = `- 只問局長現在就答得出來的題目；答案要看別題結果的，等那題答完下一輪再問，所以一輪少於 3 題沒關係。
- 寧可多問也要問準，不要為了少問而自己猜。局長回「不知道」就寫進未決事項，不要硬要答案。
- 畫面長相、版面、操作手感這類要看到東西才答得出來的，不要問，寫進未決事項，註明「交給設計師做出來再決定」。`

/** 叫 AI 回 JSON（會多包文字或 ``` 也沒關係） */
async function askJSON<T>(cfg: Config, prompt: string, maxTokens = 4096): Promise<T> {
  const text = await sample(cfg, prompt + '\n\n只回一個 JSON，不要加任何其他文字或 ```。', undefined, { timeout: 600000, maxTokens })
  const s = text.indexOf('{'), e = text.lastIndexOf('}')
  if (s < 0 || e <= s) fail('AI 的回覆不是約定的格式')
  try { return JSON.parse(text.slice(s, e + 1)) } catch { return fail('AI 的回覆不是約定的格式') }
}
const strs = (v: unknown, max = 3) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()).slice(0, max) : [])
const qaText = (qa: { q: string; a: string }[]) => qa.map((x, i) => `${i + 1}. 問：${x.q}\n   答：${x.a}`).join('\n') || '（還沒有）'

export function createFlows(d: FlowDeps) {
  const all = () => d.getFlows()?.list || []
  const get = (id: string) => all().find(f => f.id === id)
  function save(f: Flow) {
    const list = all().filter(x => x.id !== f.id)
    d.setFlows({ list: [...list, { ...f, beats: f.beats.slice(-30), updatedAt: now() }], updatedAt: now() })
  }
  const project = (f: Flow) => d.getProjects().find(p => p.id === f.id)

  // 同一個專案的步驟一個接一個跑
  const chains = new Map<string, Promise<unknown>>()
  function queue(id: string, label: string, fn: (f: Flow) => Promise<void>) {
    const run = async () => {
      const f0 = get(id); if (!f0) return
      save({ ...f0, busy: label, error: undefined, retrying: undefined })
      try { await fn(get(id)!) } catch (e) { failed(id, (e as Error).message) }
      finally { const f = get(id); if (f) save({ ...f, busy: undefined }) }
    }
    const p = (chains.get(id) || Promise.resolve()).then(run, run)
    chains.set(id, p)
    return p
  }
  /** 副局長現在有沒有在代理（局長室按「是」開始、叫醒局長停止） */
  const deputyOn = () => typeof d.deputy === 'function' ? d.deputy() : !!d.deputy
  function beat(f: Flow, b: Omit<Beat, 'id' | 'at' | 'dept'>, delayMs = 0) {
    f.beats.push({ id: rid(), at: new Date(Date.now() + delayMs).toISOString(), dept: f.dept || '', ...b })
  }
  function cards(f: Flow, from: FlowRole, texts: string[], kind: FlowCard['kind'] = 'question', extra: Pick<FlowCard, 'action' | 'taskId'> = {}) {
    const round = rid(), made: FlowCard[] = []
    for (const text of texts) {
      const c: FlowCard = { id: rid(), flowId: f.id, dept: f.dept || '', from, kind, text, status: 'open', at: now(), round, ...extra }
      f.cards.push(c); made.push(c)
      if (deputyOn() && kind === 'approval' && deputyAllows(f.cards, c)) { c.deputy = true; setTimeout(() => deputyApprove(f.id, c.id), 0) } // 等呼叫的人 save 完再同意
    }
    return made
  }

  // ---------- 副局長 ----------
  function deputyLog(f: Flow, text: string): Flow {
    return { ...f, deputyLog: [...(f.deputyLog || []), { at: now(), text: `【${f.project}】${text}` }].slice(-LOG_MAX) }
  }
  function deputyApprove(id: string, cardId: string) {
    const f = get(id), c = f?.cards.find(x => x.id === cardId)
    if (!f || !c || c.status !== 'open' || !c.deputy) return
    c.by = 'deputy'
    save(deputyLog(f, `${DEPUTY[c.action!]!.what}：${c.text.split('\n')[0].slice(0, 80)}`))
    try { void Promise.resolve(approve(cardId)).catch(() => {}) } catch (e) { giveBack(id, cardId, (e as Error).message) }
  }
  /** 修 bug 時 PM 的題目：副局長採用 PM 建議的答案 */
  function deputyAnswer(id: string, cardId: string, answer: string) {
    const f = get(id), c = f?.cards.find(x => x.id === cardId)
    if (!f || !c || c.status !== 'open' || !c.deputy) return
    c.by = 'deputy'
    save(deputyLog(f, `採用 PM 的建議回答：${c.text.slice(0, c.text.lastIndexOf('（建議：')).slice(0, 60)} → ${answer.slice(0, 60)}`))
    try { void Promise.resolve(reply(cardId, answer)).catch(() => {}) } catch (e) { giveBack(id, cardId, (e as Error).message) }
  }
  /** 副局長沒辦法處理：卡片交回局長 */
  function giveBack(id: string, cardId: string, why: string) {
    const f = get(id), c = f?.cards.find(x => x.id === cardId)
    if (!f || !c) return
    c.deputy = false; delete c.by; if (c.status === 'approved' || c.status === 'answered') { c.status = 'open'; delete c.answer; delete c.answeredAt }
    save(deputyLog(f, `沒辦法代為同意，交回局長：${why}`))
  }
  /** 步驟出錯：同一步副局長自動重試一次，還是錯才通知局長 */
  function failed(id: string, error: string) {
    const f = get(id); if (!f) return
    const key = `${f.stage}:${f.dev?.branch || ''}`
    if (!deputyOn() || f.autoRetry === key) return save({ ...f, error, retrying: undefined })
    save(deputyLog({ ...f, error, autoRetry: key, retrying: true }, `出錯自動重試一次：${error.slice(0, 80)}`))
    setTimeout(() => {
      try {
        // 重試真的開跑時會清掉 retrying；跑完還掛著代表重試什麼都沒做，錯誤交給局長
        const g0 = get(id), pushed = g0?.stage === 'pr-ask' && g0.cards.filter(c => c.action === 'push').at(-1)?.status === 'approved'
        const again = pushed ? bg(id, '正在 push 並開 PR…', () => dev.push(id)) : retry(id) // push 失敗：重試是再 push 一次，不是重新請示
        void Promise.resolve(again).finally(() => { const g = get(id); if (g?.retrying) save({ ...g, retrying: undefined }) })
      } catch (e) { const g = get(id); if (g) save({ ...g, retrying: undefined, error: `${error}（自動重試沒辦法：${(e as Error).message}）` }) }
    }, 0)
  }
  const askBig = d.ask || (<T,>(p: string) => askJSON<T>(d.config(), p, 16000))
  const dev = createDev({ get, save, beat, cards, project, config: d.config, askJSON: askBig, dataDir: d.dataDir, ws: d.ws, coder: d.coder, verify: d.verify, openPR: d.openPR, onPush: d.onPush, bg: (id, fn) => { void bg(id, '', fn) } })
  /** 第 2 階段的步驟在背景跑（不佔專案的步驟佇列，三個人要能同時寫）；出錯記在流程上 */
  function bg(id: string, label: string, fn: () => Promise<unknown>) {
    const f = get(id); if (f) save({ ...f, ...(label && { busy: label }), error: undefined, retrying: undefined })
    return fn().catch(e => { const g = get(id); if (g) save({ ...g, busy: undefined }); failed(id, (e as Error).message) })
      .finally(() => { const g = get(id); if (g && label && g.busy === label) save({ ...g, busy: undefined }) })
  }

  /** 問 AI，花費記在這個人頭上 */
  const ask = <T,>(f: Flow, who: string, what: string, prompt: string) => asUser({ flow: f.id, dept: f.dept, who, what }, () => d.ask ? d.ask<T>(prompt) : askJSON<T>(d.config(), prompt))

  // ---------- 分類 ----------
  /** 新建的專案（還沒分科室、還沒上 GitHub）開一個流程，企鵝頭上冒 ❗ */
  function startNew() {
    const have = new Set(all().map(f => f.id))
    for (const p of d.getProjects()) {
      if (p.status !== 'open' || p.dept || p.github || have.has(p.id)) continue
      const f: Flow = { id: p.id, project: p.name, stage: 'sort', sort: { msgs: [] }, pm: { qa: [] }, sa: { qa: [], feedback: [], rev: 0 }, cards: [], beats: [], updatedAt: now() }
      save(f)
      void queue(f.id, '分類角色在想問題…', sortStep)
    }
  }

  async function sortStep(f: Flow) {
    const p = project(f) || fail('找不到這個專案')
    const depts = d.depts()
    const asked = f.sort.msgs.filter(m => m.who === 'ai').length
    const r = await ask<{ done?: boolean; question?: string; dept?: string; isNew?: boolean; reason?: string; repoName?: string }>(f, 'sorter', '分類',
`你是「專案開發局」1F 佈告欄旁的分類員。局長剛公布一個新專案，你要決定它歸哪個科室。

現有科室：${depts.join('、')}
（工作＝正職工作的系統和任務；遊戲＝做給人玩的遊戲；副業＝自己接案或想賺錢的產品；家庭；學習；財務；知識；其他＝都不像的時候）

專案名稱：${p.name}
專案說明：${p.desc}

到目前為止的問答：
${f.sort.msgs.map(m => (m.who === 'ai' ? '你：' : '局長：') + m.text).join('\n') || '（還沒問）'}

規則：
- 資訊不夠判斷就問局長一題（一次一題，簡短口語，用台灣繁體中文）。你已經問了 ${asked} 題，最多問 ${MAX_ROUNDS} 題，夠了就直接決定。
- 現有科室都不適合時，可以提議一個新科室（2 到 4 個字），isNew 設 true。
- 決定時順便取一個 GitHub repo 名稱：英文小寫、單字用 - 連接、20 字以內。

還要問：{"done": false, "question": "問題"}
決定了：{"done": true, "dept": "科室名稱", "isNew": false, "reason": "一句話說明為什麼", "repoName": "repo-name"}`)
    const g = get(f.id)!
    if (r.done && r.dept) {
      const repoName = String(r.repoName || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project-' + f.id.slice(0, 6)
      save({ ...g, stage: 'repo', sort: { ...g.sort, proposal: { dept: String(r.dept).trim().slice(0, 8), isNew: !!r.isNew && !depts.includes(String(r.dept).trim()), reason: String(r.reason || ''), repoName } } })
    } else save({ ...g, sort: { ...g.sort, msgs: [...g.sort.msgs, { who: 'ai', text: String(r.question || '這個專案主要是為了什麼？') }] } })
  }

  function sortAnswer(id: string, text: string) {
    const f = get(id) || fail('找不到這個流程')
    if (f.stage !== 'sort') fail('現在不是分類的時候')
    if (!text.trim()) fail('要寫回答')
    save({ ...f, sort: { ...f.sort, seen: true, msgs: [...f.sort.msgs, { who: 'me', text: text.trim().slice(0, 1000) }] } })
    void queue(id, '分類角色在想…', sortStep)
  }
  function seen(id: string) { const f = get(id); if (f && !f.sort.seen) save({ ...f, sort: { ...f.sort, seen: true } }) }

  /** 局長確認科室和 repo 名稱：建 repo、#24 卡片，綁給科長；有團隊的科室就交給 PM */
  function confirm(id: string, dept: string, repoName: string) {
    const f = get(id) || fail('找不到這個流程')
    if (f.stage !== 'repo' && !(f.stage === 'creating' && f.error)) fail('現在不是確認的時候')
    if (!d.depts().includes(dept)) fail(`沒有「${dept}」這個科室`)
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(repoName)) fail('repo 名稱只能用英文字母、數字和 - _ .')
    save({ ...f, stage: 'creating', dept })
    d.setProjects(d.getProjects().map(p => p.id === id ? { ...p, dept, repoName, github: p.github?.state === 'linked' ? p.github : { state: 'requested' } } : p))
    return queue(id, '建 repo 和 GitHub 卡片中…', async () => {
      await d.syncGithub()
      const p = project(get(id)!)
      if (p?.github?.state !== 'linked') fail('GitHub 沒建成功，按「再試一次」')
      const g = get(id)!
      if (!hasTeam(dept)) { save({ ...g, stage: 'no-team' }); return }
      save({ ...g, stage: 'pm-ask' })
      await pmStep(get(id)!)
    })
  }

  // ---------- PM：問需求 ----------
  async function pmStep(f: Flow) {
    const p = project(f) || fail('找不到這個專案')
    const P = PROMPTS[f.dept || '']
    const rounds = new Set(f.cards.filter(c => c.from === 'pm' && c.kind === 'question' && !c.text.startsWith('SA 想知道')).map(c => c.round)).size
    const r = await ask<{ done?: boolean; questions?: unknown; requirements?: string }>(f, 'pm', '問需求',
`你是「${f.dept}科」的 PM${P ? `（${roleName(f.dept, 'pm')}）` : ''}。局長要做一個新專案，你要把需求問清楚，之後交給${P ? roleName(f.dept, 'sa') : ' SA '}規劃架構。

專案名稱：${p.name}
專案說明：${p.desc}

已經問到的：
${qaText(f.pm.qa)}

規則：
- 先檢查已經問到的答案清不清楚；不清楚的要追問。
- 還缺重要資訊就再問（一次最多 3 題，簡短口語，台灣繁體中文）：${P?.pmAsk || '使用者是誰、要解決什麼問題、核心功能、資料、平台、時程、限制'}。每題最後附上你建議的答案，寫成「（建議：…）」，讓局長回「好」或「全部照建議」就行。
${PM_ASK_RULES}
- 已經問了 ${rounds} 輪，最多 ${PM_MAX_ROUNDS} 輪；每一項都清楚了才寫需求。
- 都清楚了就寫${P?.pmDoc || '一份需求文件給 SA（markdown，條列：目標、使用者、功能清單、非功能需求、限制、未決事項）'}。

還要問：{"done": false, "questions": ["問題1（建議：…）", "問題2（建議：…）"]}
問清楚了：{"done": true, "requirements": "需求文件 markdown"}`)
    const g = get(f.id)!
    const qs = strs(r.questions)
    if (!r.done && qs.length) {
      cards(g, 'pm', qs); beat(g, { actor: 'pm', kind: 'lounge' })
      save({ ...g, stage: 'pm-ask' }); return
    }
    const requirements = String(r.requirements || '').trim() || '（PM 沒有寫出需求文件）'
    if (floorOf(f.dept).gates.brief) { // 這一科的說明要局長先同意，才交給下一位
      beat(g, { actor: 'pm', kind: 'lounge' })
      cards(g, 'pm', [`「${f.project}」的玩法說明寫好了：\n\n${requirements}\n\n這樣可以嗎？`], 'approval', { action: 'brief' })
      save({ ...g, pm: { ...g.pm, requirements }, stage: 'brief' }); return
    }
    save({ ...g, pm: { ...g.pm, requirements } })
    await handOver(f.id)
  }
  /** PM 走去交接給 SA，SA 開始規劃 */
  async function handOver(id: string) {
    save({ ...get(id)!, stage: 'sa-plan' })
    const h = get(id)!; beat(h, { actor: 'pm', kind: 'visit', target: 'sa' }); save(h)
    await saStep(get(id)!)
  }

  // ---------- SA：規劃架構 ----------
  async function saStep(f: Flow) {
    const p = project(f) || fail('找不到這個專案')
    const P = PROMPTS[f.dept || '']
    const asked = new Set(f.cards.filter(c => c.text.startsWith('SA 想知道')).map(c => c.round)).size
    const prev = f.sa.plan ? `\n上一版架構（局長有意見要修改）：\n技術棧：${f.sa.plan.stack}\n摘要：${f.sa.plan.summary}\n架構圖：\n${f.sa.plan.arch}\n流程圖：\n${f.sa.plan.flow}\n` : ''
    const r = await ask<{ questions?: unknown; stack?: string; summary?: string; arch?: string; flow?: string }>(f, 'sa', '規劃架構',
`你是「${f.dept}科」的 ${P?.saRole || 'SA（系統分析師），要依照 PM 的需求文件規劃專案架構、選技術棧。之後會分給前端、後端、資料庫三個工程師實作'}。

專案名稱：${p.name}
PM 的需求文件：
${f.pm.requirements || '（沒有）'}

你之前問過、局長的回答：
${qaText(f.sa.qa)}

局長對架構的意見：
${f.sa.feedback.map((x, i) => `${i + 1}. ${x}`).join('\n') || '（沒有）'}
${prev}
規則：
- 有不清楚、會影響架構的地方，就列出要問局長的問題（最多 3 題，簡短，台灣繁體中文），PM 會幫你去問。已經問了 ${asked} 輪，最多 ${MAX_ROUNDS} 輪。
- 清楚了就交出架構：
${P?.saPlan || '  - stack：技術棧（前端、後端、資料庫、部署，各一行）'}
  - summary：給局長看的架構說明（markdown 條列，300 字內）
  - arch：系統架構圖，Mermaid 的 flowchart 語法（第一行 flowchart LR 或 TD），節點文字用雙引號包起來
  - flow：主要使用流程圖，Mermaid 的 sequenceDiagram 或 flowchart 語法
- 局長有意見時，一定要照意見修改。

有疑問：{"questions": ["問題1"]}
規劃好了：{"stack": "...", "summary": "...", "arch": "flowchart LR\\n ...", "flow": "sequenceDiagram\\n ..."}`)
    const g = get(f.id)!
    const qs = strs(r.questions)
    if (qs.length && !r.arch) {
      // SA 頭上 ❓ 走去問 PM（💬），PM 再下樓到交流區問局長
      beat(g, { actor: 'sa', kind: 'visit', target: 'pm', ask: true })
      beat(g, { actor: 'pm', kind: 'lounge' }, 14e3)
      cards(g, 'pm', qs.map(q => `SA 想知道：${q}`))
      save({ ...g, stage: 'sa-ask' }); return
    }
    if (!r.arch || !r.stack) fail('SA 沒有交出架構')
    const plan = { stack: String(r.stack), summary: String(r.summary || ''), arch: String(r.arch), flow: String(r.flow || '') }
    if (!floorOf(f.dept).gates.plan) { // 這一科的技術規劃不用問局長，會議室照樣看得到
      save({ ...g, stage: 'approved', sa: { ...g.sa, plan, rev: g.sa.rev + 1 } })
      await dev.start(f.id); return
    }
    beat(g, { actor: 'sa', kind: 'lounge' })
    cards(g, 'sa', [`「${f.project}」的架構${g.sa.rev ? '改好了' : '好了'}，技術棧：${plan.stack.replace(/\n+/g, '；')}。請到 2F 會議室看架構圖和流程圖，沒問題按「同意」，要改就回覆意見。`], 'approval')
    save({ ...g, stage: 'review', sa: { ...g.sa, plan, rev: g.sa.rev + 1 } })
  }

  // PM 拿到局長對 SA 問題的回答：清楚就帶回去給 SA，不清楚就再問
  async function pmRelay(f: Flow, round: string) {
    const answered = f.cards.filter(c => c.round === round)
    const r = await ask<{ clear?: boolean; questions?: unknown }>(f, 'pm', '看回答',
`你是「${f.dept}科」的 PM。SA 規劃架構時有疑問，你去問了局長，下面是局長的回答。判斷回答夠不夠清楚、SA 能不能照著做。

${answered.map((c, i) => `${i + 1}. ${c.text}\n   局長：${c.answer}`).join('\n')}

清楚：{"clear": true}
不清楚，要再問局長（最多 3 題，簡短，台灣繁體中文）：{"clear": false, "questions": ["追問1"]}`)
    const g = get(f.id)!
    const qs = strs(r.questions)
    const qa = answered.map(c => ({ q: c.text.replace(/^SA 想知道：/, ''), a: c.answer || '' }))
    if (!r.clear && qs.length) {
      g.sa.qa.push(...qa)
      cards(g, 'pm', qs.map(q => `SA 想知道：${q}`)); beat(g, { actor: 'pm', kind: 'lounge' })
      save(g); return
    }
    g.sa.qa.push(...qa)
    beat(g, { actor: 'pm', kind: 'visit', target: 'sa' }) // 帶回去給 SA
    save({ ...g, stage: 'sa-plan' })
    await saStep(get(f.id)!)
  }

  // ---------- 做完之後：回報 bug、加功能 ----------
  async function prState(url: string): Promise<string> {
    const r = await run('gh', ['pr', 'view', url, '--json', 'state', '--jq', '.state'], { timeout: 60000 })
    return r.ok ? r.out.trim() : fail('查不到上一個 PR 的狀態：' + (r.err || r.out).trim().slice(0, 200))
  }
  /** 回傳的 done 是背景工作（PM 開始看），不用等它 */
  async function change(id: string, kind: string, text: string) {
    if (kind !== 'bug' && kind !== 'feature') fail('要選是 bug 還是加功能')
    if (!text.trim()) fail('要寫內容')
    const ready = () => { const f = get(id) || fail('找不到這個流程'); return f.stage === 'pr' && f.dev?.pr && !f.busy ? f : fail('這個專案還有事情在進行，做完再回報') }
    const state = await (d.prState || prState)(ready().dev!.pr!)
    if (state === 'OPEN') fail('上一個 PR 還沒合併。先請科長審完、合併，再做這個，兩批改動才不會混在一起')
    const f = ready() // 查 PR 的時候可能有變，重讀
    const past = [...(f.past || []), { title: (f.change?.title || '第一版') + (state === 'MERGED' ? '' : '：PR 沒合併，程式不在 main'), pr: f.dev!.pr!, done: (f.dev!.slices || f.dev!.tasks).map(x => x.title) }]
    for (const c of f.cards) if (c.status === 'open') Object.assign(c, { status: 'answered', answer: '（PR 已經結束，不用回了）', answeredAt: now() })
    save({ ...f, stage: 'change', error: undefined, dev: undefined, past, change: { n: past.length, kind, text: text.trim().slice(0, 4000), qa: [], rounds: 0 } })
    return { done: queue(id, 'PM 在看你的回報…', changeStep) }
  }
  async function changeStep(f: Flow) {
    const ch = f.change!, bug = ch.kind === 'bug', rounds = ch.rounds
    const r = await asUser({ flow: f.id, dept: f.dept, who: 'pm', what: '看回報' }, () => askBig<{ done?: boolean; questions?: unknown; title?: string; brief?: string }>(
`你是「${f.dept}科」的 PM。專案做好之後，局長${bug ? '回報了一個 bug' : '想加功能'}，你要問清楚再交給 SA。

專案：${f.project}
需求文件：
${f.pm.requirements || '（沒有）'}
之前做過：${(f.past || []).map(x => `${x.title}（${x.done.join('、')}）`).join('；')}

局長說：
${ch.text}

已經問到的：
${qaText(ch.qa)}

規則：
- ${bug ? '要知道：怎麼操作會發生、看到什麼、原本應該怎樣、每次都會還是偶爾。跟需求文件對照，如果其實是沒做過的功能，在 brief 裡寫明。' : '要知道：誰會用、要解決什麼、做到什麼程度算完成、跟現有功能怎麼接。跟需求文件有衝突就問清楚。'}
- 缺重要資訊才問，一次最多 3 題，簡短口語，台灣繁體中文，每題附上你建議的答案，讓局長回「好」就行。
${PM_ASK_RULES}
- 已經問了 ${rounds} 輪，最多 ${PM_MAX_ROUNDS} 輪；每一項都清楚了才寫 brief。
- 清楚了就寫 title（20 字內）和 brief（markdown 條列：${bug ? '重現步驟、實際結果、預期結果、影響範圍、未決事項' : '目標、使用者、要做的、不做的、怎樣算完成、未決事項'}）。不要猜原因或指定怎麼寫程式。

還要問：{"done": false, "questions": ["問題1（建議：…）"]}
清楚了：{"done": true, "title": "短標題", "brief": "markdown"}`))
    const g = get(f.id)!, qs = strs(r.questions)
    if (!r.done && qs.length && rounds < PM_MAX_ROUNDS) {
      g.change!.rounds++
      const made = cards(g, 'pm', qs); beat(g, { actor: 'pm', kind: 'lounge' })
      // 修 bug：附了建議的題目副局長直接採用，沒附的才留給局長（等 save 完再回）
      if (deputyOn() && bug) for (const c of made) { const s = suggestionOf(c.text); if (s) { c.deputy = true; setTimeout(() => deputyAnswer(f.id, c.id, s), 0) } }
      save({ ...g, stage: 'change-ask' }); return
    }
    const brief = String(r.brief || '').trim() || [ch.text, ...(ch.qa.length ? [qaText(ch.qa)] : [])].join('\n\n') // 問滿了還沒寫：原話交給 SA，不要弄丟
    g.change = { ...g.change!, title: String(r.title || ch.text).trim().split('\n')[0].slice(0, 40), brief }
    beat(g, { actor: 'pm', kind: 'visit', target: 'sa' })
    save({ ...g, stage: 'approved' })
    await dev.start(f.id)
  }

  /**
   * 一輪的問題一次回（2026-12-28）：answers 是「第幾題 → 回答」（從 1 開始），沒寫到的題目照建議；
   * 沒建議又沒寫到的留著，局長之後再回。回傳還沒回的題數
   */
  function answerRound(cardId: string, answers: Record<number, string> = {}) {
    const f = all().find(x => x.cards.some(c => c.id === cardId)) || fail('找不到這張卡片')
    const c = f.cards.find(x => x.id === cardId)!
    const list = openRound(f, c.round) // 照原本的順序編號
    if (!list.length) fail('這一輪都回過了')
    for (const n of Object.keys(answers).map(Number)) if (!list[n - 1]) fail(`沒有第 ${n} 題，這一輪只有 ${list.length} 題`)
    const plan = list.map((x, i) => ({ x, a: (answers[i + 1] || '').trim() || (suggestionOf(x.text) ? `照建議：${suggestionOf(x.text)}` : '') }))
    if (!plan.some(p => p.a)) fail('這幾題都沒有建議，要自己寫回答')
    let last: unknown
    for (const p of plan) if (p.a) last = reply(p.x.id, p.a) // 最後一題回完才會往下走
    return { left: plan.filter(p => !p.a).length, next: last }
  }

  // ---------- 局長在交流區回覆 ----------
  function reply(cardId: string, text: string) {
    const f = all().find(x => x.cards.some(c => c.id === cardId)) || fail('找不到這張卡片')
    const c = f.cards.find(x => x.id === cardId)!
    if (c.status !== 'open') fail('這張卡片已經回過了')
    if (!text.trim()) fail('要寫回覆')
    c.status = 'answered'; c.answer = text.trim().slice(0, 2000); c.answeredAt = now()
    if (c.action === 'review') { save(f); return bg(f.id, REVIEW_LABEL, () => dev.fixReview(f.id, c.answer!)) }
    if (c.action === 'slices') { // 「先做前 N 個」＝同意前 N 個；其他意見＝SA 重切
      const n = firstN(c.answer!)
      save(f)
      return n ? bg(f.id, '', () => dev.keepSlices(f.id, n)) : bg(f.id, 'SA 照你的意見重切小功能…', () => dev.start(f.id, c.answer!))
    }
    if (c.action === 'design') { save(f); return bg(f.id, '', () => dev.design(f.id, c.taskId!, c.answer!)) } // 設計照意見改
    if (c.action === 'continue') { save(f); return bg(f.id, '', () => dev.resume(f.id, c.taskId!, c.answer!)) } // 帶著提示再試
    if (c.action === 'push') { save(f); return } // 不同意 push：先停在這裡，按「再試一次」會重新請示
    if (c.action === 'brief') { // 對說明有意見：PM 照著改，再給局長看一次
      f.pm.qa.push({ q: `局長看了你寫的說明，要改（照著改，沒提到的保留）。上一版：\n${f.pm.requirements || ''}`, a: c.answer })
      save({ ...f, stage: 'pm-ask' })
      return queue(f.id, `${roleName(f.dept, 'pm')}在照你的意見修改…`, pmStep)
    }
    if (c.action === 'play') { save(f); return bg(f.id, '', () => dev.playResult(f.id, false, c.answer!)) }
    if (c.action === 'qa') { save(f); return bg(f.id, '', () => dev.qaResult(f.id, c.taskId!, qaPassed(c.answer!), c.answer!)) } // 瀏覽器測試的結果
    if (c.kind === 'approval') { // 對架構有意見：SA 照意見改
      f.sa.feedback.push(c.answer)
      save({ ...f, stage: 'sa-plan' })
      return queue(f.id, 'SA 照你的意見修改架構中…', saStep)
    }
    save(f)
    if (f.cards.some(x => x.round === c.round && x.status === 'open')) return // 同一輪還有沒回的
    if (f.stage === 'pm-ask') {
      const g = get(f.id)!
      g.pm.qa.push(...g.cards.filter(x => x.round === c.round).map(x => ({ q: x.text, a: x.answer || '' })))
      save(g)
      return queue(f.id, 'PM 在整理你的回答…', pmStep)
    }
    if (f.stage === 'change-ask') {
      const g = get(f.id)!
      g.change!.qa.push(...g.cards.filter(x => x.round === c.round).map(x => ({ q: x.text, a: x.answer || '' })))
      save(g)
      return queue(f.id, 'PM 在看你的回答…', changeStep)
    }
    if (f.stage === 'sa-ask') return queue(f.id, 'PM 在看你的回答清不清楚…', g => pmRelay(g, c.round))
  }

  function approve(cardId: string) {
    const f = all().find(x => x.cards.some(c => c.id === cardId)) || fail('找不到這張卡片')
    const c = f.cards.find(x => x.id === cardId)!
    if (c.kind !== 'approval' || c.status !== 'open') fail('這張卡片不能同意')
    c.status = 'approved'; c.answeredAt = now()
    if (c.action === 'review') { save(f); return bg(f.id, REVIEW_LABEL, () => dev.fixReview(f.id)) }
    if (c.action === 'slices') { save(f); return bg(f.id, '', () => dev.approveSlices(f.id)) }
    if (c.action === 'design') { save(f); return bg(f.id, '', () => dev.approveDesign(f.id, c.taskId!)) }
    if (c.action === 'continue') { save(f); return bg(f.id, '', () => dev.resume(f.id, c.taskId!)) }
    if (c.action === 'push') { save(f); return bg(f.id, '正在 push 並開 PR…', () => dev.push(f.id)) }
    if (c.action === 'brief') { save({ ...f, stage: 'sa-plan' }); return queue(f.id, `${roleName(f.dept, 'sa')}在規劃…`, g => handOver(g.id)) }
    if (c.action === 'play') { save(f); return bg(f.id, '', () => dev.playResult(f.id, true)) }
    if (c.action === 'qa') { save(f); return bg(f.id, '', () => dev.qaResult(f.id, c.taskId!, true)) } // 瀏覽器測試通過
    save({ ...f, stage: 'approved' })
    if (hasTeam(f.dept)) return bg(f.id, '', () => dev.start(f.id)) // 架構同意了：第 2 階段開工
  }

  /** 科長退件：是這裡開的 PR 就交回去修；同一版只處理一次，不是我們的 PR 不理 */
  function prIssues(r: ChiefReport) {
    const f = all().find(x => x.stage === 'pr' && !!x.dev?.pr && x.dev.pr === r.url)
    if (!f || !r.verdict || f.dev!.review?.sha === r.sha) return
    if (dev.receiveReview(f.id, r)) return bg(f.id, REVIEW_LABEL, () => dev.fixReview(f.id))
  }

  /**
   * 科長看完沒問題，這個 PR 要不要直接合併、不問局長：樓層範本說不用問，而且局長玩過、說可以的就是 PR 這一版
   *（科長退件後修過、或有人另外推東西上去，版本就不一樣，照舊問局長）
   */
  async function autoMerge(r: ChiefReport): Promise<boolean> {
    const f = all().find(x => x.stage === 'pr' && !!x.dev?.pr && x.dev.pr === r.url)
    return !!f && !floorOf(f.dept).gates.merge && !!f.dev!.played && f.dev!.played === r.sha
  }

  /** 出錯時重跑目前這一步 */
  function retry(id: string) {
    const f = get(id) || fail('找不到這個流程')
    const step: Record<string, [string, (f: Flow) => Promise<void>]> = {
      sort: ['分類角色在想…', sortStep], 'pm-ask': ['PM 在想…', pmStep], 'sa-plan': ['SA 規劃中…', saStep], change: ['PM 在看你的回報…', changeStep], 'change-ask': ['PM 在看你的回答…', changeStep],
    }
    if (f.stage === 'creating' && f.dept) return confirm(id, f.dept, project(f)?.repoName || f.sort.proposal?.repoName || '')
    if (f.stage === 'approved' || (f.stage === 'dev' && !f.dev?.tasks.length)) return bg(id, '', () => dev.start(id))
    if (f.stage === 'dev') return bg(id, '', () => dev.kick(id))
    if (f.stage === 'pr-ask') return bg(id, '', () => dev.finish(id))
    if (f.stage === 'pr' && f.dev?.review?.pending) return bg(id, REVIEW_LABEL, () => dev.fixReview(id))
    const s = step[f.stage] || fail('這一步不用重試')
    return queue(id, s[0], s[1])
  }

  /** 後端重開：上次做到一半的步驟不會自己接著跑，標成出錯讓局長按「再試一次」 */
  function recover() {
    for (const f of all()) if (f.busy) save({ ...f, busy: undefined, error: '上次做到一半中斷了（後端重開過）' })
    for (const f of all()) if (f.stage === 'dev') dev.recover(f)
  }

  /** 設計稿（會議室看）：docs/design/ 的 README.md 和 index.html */
  function designFiles(id: string) {
    const f = get(id) || fail('找不到這個流程')
    const full = project(f)?.repo?.full || fail('這個專案還沒有 repo')
    const dir = join(d.ws.dirOf(full, 'design'), 'docs', 'design')
    const read = (n: string, max: number) => { const p = join(dir, n); return existsSync(p) ? readFileSync(p, 'utf8').slice(0, max) : '' }
    // 畫面稿用 <link href="tokens.css"> 載規範：會議室和 Telegram 只拿到一個檔，所以把 tokens.css 直接嵌進去；DESIGN.md 接在 README 後面一起看
    const sys = [read('DESIGN.md', 20000), read('MOTION.md', 20000)].filter(Boolean).join('\n\n---\n\n')
    return { readme: read('README.md', 20000) + (sys ? `\n\n---\n\n${sys}` : ''), html: inlineTokens(read('index.html', 400000), read('tokens.css', 100000)) }
  }

  return { recover, change, prIssues, autoMerge, startNew, sortAnswer, seen, confirm, reply, answerRound, approve, retry, designFiles }
}
