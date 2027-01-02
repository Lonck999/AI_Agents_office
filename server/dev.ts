// 工作科第 2 階段：SA 切小功能（給局長同意）→ 資料庫＋後端訂規格、設計做線框（給局長同意）
//   → 一個小功能一輪：三人寫 → 串接 → 自我檢查 → 設計驗收 → 合回整合分支、後端跑全部測試 → 下一個小功能
//   切法參考 mattpocock/skills 的 to-tickets（MIT）：每個小功能從資料庫到畫面一次做完，能單獨展示、單獨測試
//   規則（會議紀錄「工作科第 2 階段的細節」）：
//   - 不用串接的部分各寫各的；要串接的，先做完的人去跟還沒做完的人說「先等你」，對方做完再通知他來串接
//   - 同時最多 2 個 AI 在跑，其他人排隊；每次最多 15 分鐘或 50 步，超過就到交流區問要不要繼續
//   - 自我檢查最多 3 次，還不過就到交流區問局長；過不過看後端自己跑的測試（verify.ts），不看 AI 回報的
//   - commit、merge 由後端做；push 和開 PR 前要局長同意
//   - 有畫面的小功能合起來、測試過了之後，測試員照驗收條件寫瀏覽器測試步驟；遙控用的 Claude Code 照著點，結果交回來
//     （工程師自己有無頭瀏覽器可以先看畫面，但沒有顯示卡、速度不準，正式的瀏覽器測試還是在外面用真的 Chrome 跑）；沒過就交給負責的人修，最多 3 輪
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { designChoices } from '../src/domain/flow.ts'
import { floorOf, roleName } from '../src/domain/floors.ts'
import type { Beat, ChiefIssue, ChiefReport, DevRole, DevSlice, DevTask, Flow, FlowCard, FlowRole, Project, QaPlan } from '../src/domain/types.ts'
import type { Config } from './config.ts'
import { browserCommand, code, godotCommand, LIMITS, type CodeResult } from './coder.ts'
import { PROMPTS } from './floor-prompts.ts'
import { allowedByRole, listSkills, pickSkills, skillNote, type SkillInfo } from './skills.ts'
import { allowsTestChange, testsLoosened, trespass } from './guard.ts'
import { run } from './run.ts'
import { asUser } from './usage.ts'
import { createVerify, type Verify } from './verify.ts'
import { ROLE_BRANCH, type Workspace } from './workspace.ts'

export interface DevCtx {
  get(id: string): Flow | undefined
  save(f: Flow): void
  beat(f: Flow, b: Omit<Beat, 'id' | 'at' | 'dept'>, delayMs?: number): void
  cards(f: Flow, from: FlowRole, texts: string[], kind?: FlowCard['kind'], extra?: Pick<FlowCard, 'action' | 'taskId' | 'auto'>): void
  project(f: Flow): Project | undefined
  config(): Config
  askJSON<T>(prompt: string): Promise<T>
  dataDir: string
  ws: Workspace
  /** 在背景接著跑，出錯記在流程上（測試不給就直接跑） */
  bg?(id: string, fn: () => Promise<unknown>): void
  /** 測試用：換掉真的 AI */
  coder?: (dir: string, prompt: string) => Promise<CodeResult>
  /** 測試用：每個角色可以用的 skill（不給就掃本機 ~/.claude/skills，照 config.skills 的勾選） */
  skills?: () => Partial<Record<DevRole, SkillInfo[]>>
  /** 測試用：換掉真的跑測試 */
  verify?: Verify
  /** 測試用：換掉 gh 開 PR；回傳 PR 網址 */
  openPR?: (full: string, branch: string, title: string, body: string) => Promise<string>
  onPush?(): void
}

/** 每個角色負責的資料夾（避免三個人同時改到同一個檔案） */
export const ROLE_DIR: Record<DevRole, string> = floorOf('工作').dirs
const ORDER: DevRole[] = ['db', 'be', 'fe', 'design']
const MAX_CHECK = 3
const MAX_ASK = 2
/** 時間或步數用完時，同一件工作自動接著做幾次才問局長 */
const AUTO_RESUME = 2 // 同一件工作回去問給任務的人幾次，還不清楚就問局長
/** 安全上限：只防 AI 出錯切出幾百個；切多少由局長在切法卡片決定（2026-12-28） */
const MAX_SLICES = 30
const MAX_REVIEW = 3 // 科長退件最多自動修幾輪
const MAX_QA = 3 // 瀏覽器測試沒過，最多自動修幾輪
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
export function lastJSON(text: string): { tests?: string; summary?: string; ok?: boolean; ask?: string; unfinished?: string } {
  const m = [...text.matchAll(/\{[^{}]*\}/g)].pop()
  if (!m) return {}
  try { return JSON.parse(m[0]) } catch { return {} }
}

/** 測試員最後一行的測試步驟；不合格式就回原因（這些會交給別人照著跑指令，所以檢查要嚴） */
export function parsePlan(text: string, sha: string): QaPlan | string {
  const i = text.lastIndexOf('{"start"'), j = text.lastIndexOf('}')
  if (i < 0 || j < i) return '測試員沒有寫出測試步驟'
  let raw: { start?: unknown; url?: unknown; steps?: unknown }
  try { raw = JSON.parse(text.slice(i, j + 1)) } catch { return '測試員寫的測試步驟格式壞了' }
  const start = Array.isArray(raw.start) ? raw.start as { dir?: unknown; script?: unknown; port?: unknown }[] : []
  if (!start.length || start.length > 4) return '要寫 1～4 個開網站的指令'
  for (const s of start) {
    const dir = typeof s?.dir === 'string' ? s.dir.replace(/^\.\/|\/$/g, '') || '.' : ''
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(dir) || dir.split('/').some(p => p === '..' || (p.startsWith('.') && p !== '.'))) return `開網站的資料夾不合格式：${String(s?.dir)}`
    if (typeof s.script !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_-]*$/.test(s.script)) return `npm script 名稱不合格式：${String(s?.script)}`
    if (s.port === null) delete s.port // 不開 port 的 script（例如建資料庫），AI 常寫成 null，當成沒寫
    if (s.port !== undefined && !(Number.isInteger(s.port) && (s.port as number) >= 1024 && (s.port as number) <= 65535)) return `port 不合格式：${String(s.port)}`
    s.dir = dir
  }
  const url = typeof raw.url === 'string' ? raw.url.trim() : ''
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d{4,5}(\/\S*)?$/.test(url)) return `網址只能是本機（http://localhost:port）：${url}`
  const steps = (Array.isArray(raw.steps) ? raw.steps : []) as { do?: unknown; expect?: unknown }[]
  const ok = steps.filter(x => typeof x?.do === 'string' && x.do.trim() && typeof x.expect === 'string' && x.expect.trim())
  if (!ok.length || ok.length !== steps.length) return '每一步都要寫「做什麼」和「應該看到什麼」'
  if (steps.length > 30) return '測試步驟太多（最多 30 步）'
  return {
    start: start.map(s => ({ dir: s.dir as string, script: s.script as string, ...(s.port !== undefined && { port: s.port as number }) })),
    url, steps: ok.map(x => ({ do: (x.do as string).trim().slice(0, 300), expect: (x.expect as string).trim().slice(0, 300) })), sha,
  }
}
/** 給操作瀏覽器的人看的卡片 */
export function qaCardText(title: string, full: string, branch: string, plan: QaPlan, round: number) {
  return [
    `「${title}」要用瀏覽器測了${round > 1 ? `（第 ${round} 次）` : ''}。`,
    `repo：${full}，分支 ${branch}（${plan.sha}）`,
    '怎麼開：', ...plan.start.map(s => `- ${s.dir}/：npm run ${s.script}${s.port ? `（port ${s.port}）` : ''}`),
    `打開：${plan.url}`,
    '步驟：', ...plan.steps.map((s, i) => `${i + 1}. ${s.do} → ${s.expect}`),
    '',
    '全部都對就按「通過」（或回「通過」）；有不對的就回「沒過：第幾步、做了什麼、看到什麼」。',
  ].join('\n')
}
/** 回覆是不是「通過」 */
export const qaPassed = (text: string) => /^\s*(全部)?(通過|pass(ed)?)/i.test(text) && !/沒過|不通過|失敗/.test(text)

/** 前端自己開瀏覽器看畫面（2026-12-31 局長同意）；Godot 專案沒有網頁，用不到 */
const BROWSER_RULES = (dir: string) => `- 網頁做完要自己用瀏覽器看過（Godot 專案不用）：先 npm run build --prefix ${dir}，寫步驟檔 .office-shots/steps.mjs，再跑 ${browserCommand()} ${dir}/dist .office-shots/steps.mjs 1280x720（最後是畫面大小，手機用 375x812 或 844x390；Bash 的 timeout 設 300000）。截圖在 .office-shots/，用 Read 打開看，有問題就改到好。
  拍圖很慢，會把時間用完：只拍這次改到的畫面，最多 3 張；一次跑一個，不要同時開兩個；跑超過 3 分鐘或失敗一次就不要重拍，在回報寫「待測試員補測」。拍過之後沒再改畫面，就不用再拍。
  步驟檔的寫法：export default async ({ page, shot, log }) => { await page.click('text=開始'); await shot('開始後') }，page 是 Playwright 的 page。那是打包版，開發版才有的除錯變數不在裡面。
  這個瀏覽器只開得到打包好的檔案：沒有外網、沒有後端（要看有資料的畫面，就在步驟裡用 page.route 給假資料再 page.reload()）。3D 是軟體畫的，每秒只有幾格，載入和轉場要多等（等畫面上的字出現或消失，不要只等固定秒數），不能拿來量效能；要量效能、要真手機的，在回報寫「待測試員補測」，不用停下來問。
  跑出「沒有無頭瀏覽器」或打不開就跳過，在回報寫一句，不要自己裝。
`

/** 設計規範（2026-12-28）：先定主題和規則再畫畫面，整個專案才統一 */
const DESIGN_SYSTEM_NEW = `0. 先查 design-ref/ui-ux-pro-max/ 的設計資料庫（用 Grep，說明見 SOURCE.md）：products.csv 找最像的產品類型 → ui-reasoning.csv 看這類產品的決策規則和反模式 → styles.csv、colors.csv、typography.csv 挑風格、配色、字體氣質。查到的是起點，要照需求調整；DESIGN.md 最後寫一節「## 參考」，寫查了哪幾列、採用和沒採用什麼
1. DESIGN.md（設計規範）：
   - 主題：一句話講這個產品給人的感覺、3 個關鍵字，照需求文件的使用者和用途挑（不要預設成灰白後台風）
   - 顏色：主色、強調色最多各一個，加上中性色階（背景、表面、邊框、文字主次）和語意色（成功、警告、錯誤）；寫清楚強調色只用在哪裡；文字和背景的對比要夠（WCAG AA）
   - 字體：字體堆疊（系統字或一般電腦都有的字，不要連外部字型）、最多 5 級字級和行高
   - 間距（4 或 8 的倍數一套）、圓角、陰影各一套
   - 元件規則：按鈕（主要、次要、危險）、輸入框、卡片、清單列、提示訊息、空狀態、對話框，各自的樣子和 hover、focus、disabled、載入中
   - 版面和 RWD：手機優先（mobile-first），斷點：手機 <640px、平板 640～1023px、桌機 ≥1024px；每種寬度的排法（欄數、導覽列怎麼收、表格在手機怎麼顯示）、內容最大寬度；按得到的東西至少 44×44px；輸入框字級至少 16px（手機才不會自動放大）
   - 不要做的事（例如：不要每個區塊都加陰影、不要混用圓角、不要寫死寬度）
   - 不要像 AI 做的（參考 anthropics/skills 的 frontend-design）：靈感從這個行業自己的東西和用語來，換一個品牌名也能用的版型就是太通用；大膽的設計只用在一個地方，其他保持安靜；避開常見的 AI 樣子：米色底配襯線大標和陶土色、近黑底配一個螢光色、整頁同款圓角卡片、沒有順序卻編 01／02／03、每個標題上面都放一行小標
   - 需求沒有指定風格時，主題做 A、B 兩套讓局長選（寫進「## 待局長選」第 1 題，畫面稿加一個切換主題的按鈕）
2. tokens.css：把 DESIGN.md 寫成 CSS 變數（:root，斷點寫在註解裡），加上元件的基本 class（例如 .btn、.btn-primary、.input、.card）和版面 class（例如 .container 有最大寬度和左右留白），前端會直接拿去用`
const DESIGN_SYSTEM_KEEP = `1. DESIGN.md、tokens.css 已經有了：照現有的規範做，不要換主題、不要改現有的變數。真的缺（例如新元件）才加，加的寫進 DESIGN.md
2. 新的畫面只用現有的變數和元件 class
3. 要查做法可以用 design-ref/ui-ux-pro-max/ 的設計資料庫（例如 ux-guidelines.csv、charts.csv），但不要因此換主題`
const FE_STYLE = '樣式照設計規範：把 docs/design/tokens.css 複製到 web/ 裡（例如 web/src/styles/tokens.css，已經有就照設計稿更新）並全域載入；顏色、字級、間距、圓角、陰影都用裡面的 CSS 變數，按鈕、輸入框、卡片用規範的元件 class，不要另外寫死。要 RWD：照 DESIGN.md 的斷點，手機（375px）到桌機（1280px）都能用、不能橫向捲動；不要寫死寬度（用 max-width、%、flex、grid），web/index.html 要有 <meta name="viewport" content="width=device-width, initial-scale=1">。'
/** 設計參考資料庫（ui-ux-pro-max-skill 的資料檔，MIT）：設計師開工時複製進工作資料夾，commit 前刪掉 */
const DESIGN_REF = join(import.meta.dirname, 'design-ref')
export function withDesignRef<T>(dir: string, run: () => Promise<T>): Promise<T> {
  const to = join(dir, 'design-ref')
  if (existsSync(DESIGN_REF)) cpSync(DESIGN_REF, to, { recursive: true })
  return run().finally(() => rmSync(to, { recursive: true, force: true }))
}
/** 極端資料（做法參考 emilkowalski/skills 的 break-ui，MIT）：設計稿、驗收、瀏覽器測試都用 */
const WORST_CASE = '極端但真的會出現的資料：很長的名字或標題（例如「王陳美玲-Wiśniewska」、40 字的商品名）、長到不能斷行的 email 或網址、只有 1 個字的名字、選填的欄位沒填、0 筆、剛好 1 筆（單複數、「共 1 筆」）、很多筆（100 筆以上要有分頁或捲動）、很大的數字和金額（1,234,567）、負數、emoji'
/** 前端樣式有沒有寫死顏色（沒用 tokens 的變數）、寫死 400px 以上的寬度、web/index.html 缺 viewport：回傳「檔案：問題」，最多 10 筆；tokens 檔和測試不算 */
export function styleDrift(dir: string): string[] {
  const root = join(dir, 'web'), out: string[] = []
  const walk = (d: string) => {
    let names: string[] = []
    try { names = readdirSync(d) } catch { return }
    for (const n of names) {
      if (out.length >= 10) return
      if (n === 'node_modules' || n === 'dist' || n.startsWith('.')) continue
      const p = join(d, n)
      let st; try { st = statSync(p) } catch { continue }
      if (st.isDirectory()) { walk(p); continue }
      if (!/\.(css|scss|vue|tsx|jsx)$/.test(n) || /tokens\.(s?css)$/.test(n) || /\.(test|spec)\./.test(n)) continue
      const text = readFileSync(p, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
      const hits = [...new Set(text.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*\d[^)]*\)|\bhsla?\(\s*\d[^)]*\)/g) || [])]
      const wide = [...new Set([...text.matchAll(/(?<![-\w])(?:min-)?width\s*:\s*(\d{3,})px/g)].filter(m => Number(m[1]) >= 400).map(m => m[0].replace(/\s+/g, ' ')))] // 寫死的寬度，手機會被撐開（max-width 不算）
      if (hits.length || wide.length) out.push(`${p.slice(dir.length + 1)}：${[...hits.slice(0, 4), ...wide.slice(0, 2).map(w => `寫死寬度 ${w}`)].join('、')}`)
    }
  }
  walk(root)
  try { if (!/name=["']viewport["']/.test(readFileSync(join(root, 'index.html'), 'utf8'))) out.push('web/index.html：沒有 viewport meta，手機會縮成桌機版') } catch { /* 沒有 web/index.html（例如不是 Vite 專案）就不檢查 */ }
  return out
}
/** impeccable（pbakaus/impeccable，Apache-2.0）的 detect：用固定規則抓「一看就是 AI 做的」樣式（漸層字、紫色系、對比不足、過度使用的字型…），不用 AI、不連網；只讀檔案不執行專案的程式。沒裝或跑不動就當沒找到 */
const IMPECCABLE = join(import.meta.dirname, '..', 'node_modules', 'impeccable', 'cli', 'bin', 'cli.js')
export function slopCheck(dir: string, cli = IMPECCABLE): string[] {
  if (!existsSync(join(dir, 'web')) || !existsSync(cli)) return []
  const r = spawnSync(process.execPath, [cli, 'detect', '--json', 'web'], { cwd: dir, encoding: 'utf8', timeout: 60_000 })
  let list: unknown
  try { list = JSON.parse(r.stdout) } catch { return [] }
  if (!Array.isArray(list)) return []
  const seen = new Map<string, string>()
  for (const x of list as { antipattern?: string, name?: string, file?: string, line?: number, snippet?: string }[]) {
    const file = relative(realpathSync(dir), String(x.file || ''))
    const key = `${file}|${x.antipattern}` // 同一個檔案同一種問題只列一次
    if (!seen.has(key)) seen.set(key, `${file}${x.line ? ':' + x.line : ''}：${x.name || x.antipattern}${x.snippet ? `（${x.snippet}）` : ''}`)
  }
  return [...seen.values()].slice(0, 10)
}
/** 切法卡片上的預估：幾個小功能、幾次瀏覽器測試；多的話提示可以分批 */
/** 切法卡片上列出指派的 skill（沒有就不寫） */
export function skillsText(tasks: DevTask[], extra: Partial<Record<DevRole, string[]>> = {}, dept?: string) {
  const by = new Map<DevRole, Set<string>>()
  for (const t of tasks) for (const s of t.skills || []) by.set(t.role, (by.get(t.role) || new Set()).add(s))
  for (const [r, v] of Object.entries(extra) as [DevRole, string[]][]) for (const s of v) by.set(r, (by.get(r) || new Set()).add(s))
  return by.size ? `\n指派的 skill：${[...by].map(([r, v]) => `${roleName(dept, r)} ${[...v].join('、')}`).join('；')}` : ''
}
export function sliceEstimate(slices: DevSlice[], tasks: DevTask[]) {
  const ui = slices.filter(s => tasks.some(t => t.slice === s.id && t.role === 'fe')).length
  return `預估：共 ${slices.length} 個小功能${ui ? `，其中 ${ui} 個有畫面，要做 ${ui} 次瀏覽器測試` : '，都沒有畫面，不用瀏覽器測試'}。` +
    (slices.length > 3 ? `太多的話可以回「先做前 3 個」，剩下的之後用加功能接著做。` : '')
}
/** 局長回「先做前 N 個」：只留前 N 個小功能（已經照先後排好，要等的一定在前面），剩下的記起來之後再做 */
export function keepFirst(slices: DevSlice[], tasks: DevTask[], n: number) {
  if (!Number.isInteger(n) || n < 1) fail('要做幾個要寫正整數')
  if (n >= slices.length) return { slices, tasks, later: [] as string[] }
  const kept = slices.slice(0, n), ids = new Set(kept.map(s => s.id))
  const mine = tasks.filter(t => !t.slice || ids.has(t.slice))
  const keep = mine.some(t => t.role === 'fe') ? mine : mine.filter(t => t.role !== 'design') // 留下的都沒畫面就不用設計
  return { slices: kept, tasks: keep, later: slices.slice(n).map(s => s.title) }
}
/** 局長的回覆是不是「先做前 N 個」 */
export function firstN(text: string): number | null {
  const m = text.match(/先(?:做|處理)?前\s*(\d+)\s*個/)
  return m ? Number(m[1]) : null
}

/**
 * SA 切出來的小功能：照「要等誰」排好先後順序，每個小功能裡每個角色最多一件。
 * 串接順序固定 資料庫 → 後端 → 前端（這個小功能沒有的角色就跳過）；切壞了直接報錯，不會默默丟掉一部分。
 */
export function normalizeSlices(raw: unknown, hasUI: boolean, allowed: Partial<Record<DevRole, SkillInfo[]>> = {}, dept?: string): { slices: DevSlice[]; tasks: DevTask[] } {
  type Raw = { title?: unknown; delivers?: unknown; demo?: unknown; accept?: unknown; blockedBy?: unknown; tasks?: unknown }
  const list = (Array.isArray(raw) ? raw : []).filter((x): x is Raw => !!x && typeof x === 'object')
  if (!list.length) fail('SA 沒有切出小功能')
  if (list.length > MAX_SLICES) fail(`SA 切了 ${list.length} 個小功能，超過上限 ${MAX_SLICES} 個`)
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const tasks: DevTask[] = []
  const all = list.map((x, i): DevSlice => {
    const id = rid(), title = text(x.title, 40) || `小功能 ${i + 1}`
    const accept = (Array.isArray(x.accept) ? x.accept : []).map(a => text(a, 200)).filter(Boolean).slice(0, 20)
    if (!accept.length) fail(`小功能「${title}」沒有驗收條件`)
    const given = (Array.isArray(x.tasks) ? x.tasks : []) as ({ role?: unknown; title?: unknown; detail?: unknown; skills?: unknown } | null)[]
    const roles = floorOf(dept).coders.filter(role => given.some(t => t?.role === role))
    if (!roles.length) fail(`小功能「${title}」沒有分工`)
    roles.forEach((role, k) => {
      const t = given.find(y => y?.role === role)
      const skills = pickSkills(t?.skills, allowed[role] || [])
      tasks.push({ id: rid(), role, slice: id, status: 'todo', waitFor: roles[k - 1], title: text(t?.title, 40) || `${title}：${roleName(dept, role)}`, detail: text(t?.detail, 2000), ...(skills ? { skills } : {}) })
    })
    return { id, title, delivers: text(x.delivers, 300), demo: text(x.demo, 300), accept, blockedBy: [], status: 'todo' }
  })
  // blockedBy 寫的是第幾個（從 1 開始）
  list.forEach((x, i) => {
    all[i].blockedBy = [...new Set((Array.isArray(x.blockedBy) ? x.blockedBy : []).map(n => {
      const dep = Number.isInteger(n) && n !== i + 1 ? all[(n as number) - 1] : undefined
      return dep?.id || fail(`小功能「${all[i].title}」要等的對象不存在（${String(n)}）`)
    }))]
  })
  const slices: DevSlice[] = []
  while (slices.length < all.length) {
    const next = all.find(x => !slices.includes(x) && x.blockedBy.every(b => slices.some(y => y.id === b))) || fail('小功能互相等來等去，排不出先後順序')
    slices.push(next)
  }
  const sorted = slices.flatMap(x => tasks.filter(t => t.slice === x.id))
  const design: DevTask[] = hasUI && sorted.some(t => t.role === 'fe') ? [{ id: rid(), role: 'design', status: 'todo', title: PROMPTS[dept || ''] ? '美術和動作' : '頁面、流程、線框', detail: '' }] : []
  return { slices, tasks: [...design, ...sorted] }
}

/** 科長的意見照檔案位置分給人；不屬於任何人資料夾的（根目錄、docs/…）給 fallback，並註明可以改那個檔案 */
export function splitIssues(issues: ChiefIssue[], have: DevRole[], dirs = ROLE_DIR): Map<DevRole, string> {
  const fallback = (['fe', 'be', 'db'] as const).find(x => have.includes(x))
  const out = new Map<DevRole, string>()
  for (const i of issues) {
    const path = i.path.replace(/^\.?\//, '')
    const owner = (['db', 'be', 'fe'] as const).find(x => path.startsWith(dirs[x] + '/') && have.includes(x))
    const role = owner || fallback
    if (!role) continue
    const line = `- ${path ? `${path}${i.line ? ':' + i.line : ''}：` : ''}${i.body}${path && !owner ? `（這次可以改 ${path}）` : ''}`
    out.set(role, (out.has(role) ? out.get(role) + '\n' : '') + line)
  }
  return out
}

/** 修 bug 的規矩（做法參考 mattpocock/skills 的 diagnosing-bugs，MIT） */
const BUG_RULES = `
修 bug 的規矩：
1. 先寫一個能重現這個問題的測試，真的跑過、看到它因為這個 bug 失敗，才可以開始猜原因
2. 列出 2～3 個可能的原因，一個一個驗證，不要看到第一個像的就改
3. 修根本原因，不要只把症狀蓋掉；修完測試要變綠，測試留著
4. 重現不出來，或原因不在你的資料夾：不要硬改，在回報裡寫清楚你試了什麼、原因可能在哪
`

/** 給局長看的切法（交流區卡片） */
export function slicesText(slices: DevSlice[]): string {
  return slices.map((x, i) => [
    `${i + 1}. ${x.title}${x.blockedBy.length ? `（等第 ${x.blockedBy.map(b => slices.findIndex(y => y.id === b) + 1).join('、')} 個）` : ''}`,
    x.delivers && `   做完可以：${x.delivers}`, x.demo && `   怎麼看：${x.demo}`, `   驗收：${x.accept.join('；')}`,
  ].filter(Boolean).join('\n')).join('\n')
}

export function createDev(c: DevCtx) {
  const slots = createSlots(2)
  const testSlots = createSlots(2) // 跑測試不佔 AI 的名額，但也不要一次全開
  const runTests = c.verify || createVerify(c.dataDir)
  const allowed = (): Partial<Record<DevRole, SkillInfo[]>> => (c.skills ? c.skills() : allowedByRole(listSkills(), c.config().skills || {}))
  /** 花費記在這個人頭上 */
  const as = <T,>(f: Flow, who: string, what: string, fn: () => T) => asUser({ flow: f.id, dept: f.dept, who, what }, fn)
  const ai = (dir: string, prompt: string, skills: string[] = []) => {
    const p = prompt + skillNote(skills, skills.length ? Object.values(allowed()).flat() : [])
    return c.coder ? c.coder(dir, p) : code(c.config(), c.dataDir, dir, p, LIMITS, skills)
  }
  const aiAs = (f: Flow, who: string, what: string) => (dir: string, prompt: string, skills?: string[]) => as(f, who, what, () => ai(dir, prompt, skills))
  const askAs = (f: Flow, who: string, what: string) => <T,>(prompt: string) => as(f, who, what, () => c.askJSON<T>(prompt))
  /** 設計師、測試員的 skill 在 dev.skills；工程師的在自己的任務上 */
  const roleSkills = (f: Flow, role: DevRole) => f.dev?.skills?.[role] || []
  const nm = (f: Flow, role: FlowRole | 'chief') => roleName(f.dept, role)
  const dirOf = (f: Flow, role: DevRole) => floorOf(f.dept).dirs[role]
  const promptsOf = (f: Flow) => PROMPTS[f.dept || '']
  const repoOf = (f: Flow) => c.project(f)?.repo?.full || fail('這個專案還沒有 repo')

  /** 原子地改一件任務（中間不 await，不會蓋掉別的角色同時寫入的狀態） */
  function patch(id: string, taskId: string, p: Partial<DevTask>) {
    const f = c.get(id); if (!f?.dev) return
    const t = f.dev.tasks.find(x => x.id === taskId); if (!t) return
    Object.assign(t, p); c.save(f)
  }
  const task = (id: string, taskId: string) => c.get(id)?.dev?.tasks.find(x => x.id === taskId)
  /** 現在這個小功能的工作（舊資料沒有切，整個專案當成一個小功能） */
  const current = (f: Flow) => (f.dev?.tasks || []).filter(x => x.role !== 'design' && x.role !== 'qa' && x.slice === f.dev!.slice)
  /** 某個角色現在的工作：設計整個專案一份，測試員一個小功能一份，其他人看現在的小功能 */
  const taskOf = (f: Flow, role: DevRole) => (role === 'design' ? f.dev?.tasks.find(x => x.role === role) : role === 'qa' ? f.dev?.tasks.find(x => x.role === role && x.slice === f.dev!.slice) : current(f).find(x => x.role === role))
  const sliceOf = (f: Flow) => f.dev?.slices?.find(x => x.id === f.dev!.slice)

  /** 這次只做哪個小功能 */
  function scope(f: Flow) {
    const s = sliceOf(f); if (!s || f.dev!.review) return '' // 修科長退件時不限哪個小功能
    const before = f.dev!.slices!.filter(x => x.status === 'done').map(x => x.title)
    return `
現在做的小功能：${s.title}
做完可以：${s.delivers}
怎麼展示：${s.demo}
驗收條件：
${s.accept.map(a => `- ${a}`).join('\n')}
已經做好的小功能：${before.join('、') || '（還沒有，這是第一個）'}
只做這個小功能需要的部分，後面的先不要做，也不要弄壞已經做好的。
`
  }
  function context(f: Flow) {
    const plan = f.sa.plan
    return `專案：${f.project}
技術棧：
${plan?.stack || '（沒有）'}
架構摘要：
${plan?.summary || '（沒有）'}
PM 的需求文件：
${f.pm.requirements || '（沒有）'}${changeText(f)}`
  }
  /** 第一版之後的修 bug／加功能：這次要做什麼、之前做過什麼 */
  function changeText(f: Flow) {
    if (!f.change) return ''
    return `

專案已經做好在用了。之前做過：${(f.past || []).map(x => `${x.title}（${x.done.join('、')}）`).join('；')}
這次要做的（${f.change.kind === 'bug' ? '修 bug' : '加功能'}）：${f.change.title}
${f.change.brief}
只改這次需要的部分，原本正常的功能不能壞。`
  }
  function rules(f: Flow, role: DevRole) {
    const P = promptsOf(f), dir = dirOf(f, role)
    const at = (min: number) => new Date(Date.now() + min * 60e3).toTimeString().slice(0, 5)
    return `工作規則：
${role === 'design' ? '' : `- 時間限制：現在 ${at(0)}，到 ${at(LIMITS.minutes)} 會被強制結束。用 date 看現在幾點；${at(LIMITS.minutes - 3)} 之後不要再開始測試、打包或拍圖，馬上收尾回報。沒做完就在最後一行的 JSON 加 "unfinished": "還剩什麼"，下一輪會接著做；做完了就不要加。\n`}- 你在一個 git worktree 裡（目前目錄）。不要 commit、不要 push，後端會幫你 commit。
- 你能用的指令只有：npm install／ci／test／run build／run test／run lint、npx vitest、npx tsc、git status／diff／log、date，要刪檔用 git rm（不能用 rm）。網路只通 npm。不能用 cd，要在子資料夾跑就用 --prefix，例如 npm test --prefix ${dir}。
- 你只負責 ${dir}/ 這個資料夾（docs/ 可以加說明）。不要改別人的資料夾，後端會還原；缺東西就在回報裡寫出來。
- 不要為了通過而刪測試、減少檢查或加 skip／only，後端會比對數量，變少就退回。
${P ? `- Godot 專案跑測試只能用這個指令：${godotCommand()} ${dir}（不能直接叫 godot）\n${P.codeRules}\n` : ''}${role === 'fe' ? BROWSER_RULES(dir) : ''}- 規格在 docs/spec.md，一定要照規格做；設計稿在 docs/design/（有的話）。
- 專案有 docs/review-rules.md（科長整理的審查規則）就先讀，照著做。
- 工作或意見不清楚、互相矛盾（例如跟規格、設計稿或另一份指示對不起來），或不是改你資料夾的檔案能做到的（例如要你提供別的東西），不要硬做、不要猜，馬上停下來問給你工作的人：最後一行改成只輸出 {"ask": "你的問題：哪裡不清楚、哪兩處矛盾、你打算怎麼做"}。
- 回覆用台灣繁體中文。最後一行只輸出 JSON：{"tests": "pass" 或 "fail" 或 "none", "summary": "一句話說你做了什麼"}`
  }

  // ---------- 開工：SA 拆工作 ----------
  async function start(id: string, feedback = '') {
    const f = c.get(id) || fail('找不到這個流程')
    const full = repoOf(f)
    const ch = f.change
    const branch = `feat/office-${f.sa.rev || 1}${ch ? `-${ch.n}` : ''}`
    const last = feedback && f.dev?.slices?.length ? `\n上一版的切法：\n${slicesText(f.dev.slices)}\n\n局長的意見（一定要照著改）：${feedback}\n` : f.dev?.sliceAsk || '' // 重切失敗按「再試一次」時，意見還在
    c.save({ ...f, stage: 'dev', busy: 'SA 在切小功能…', error: undefined, dev: { branch, tasks: [], design: 'todo', sliceAsk: last || undefined } })
    await c.ws.ensure(full, branch)
    if (ch) await c.ws.reset(full, branch) // 切法同意之前沒人動工，這時候重設不會弄丟東西
    const can = allowed()
    const P = promptsOf(f), floor = floorOf(f.dept)
    const catalog = [...floor.coders, 'design' as const, 'qa' as const].filter(r => can[r]?.length).map(r => `- ${nm(f, r)}：${can[r]!.map(s => `${s.name}（${s.description.slice(0, 120)}）`).join('；')}`).join('\n')
    const r = await askAs(f, 'sa', '切小功能')<{ hasUI?: boolean; slices?: unknown; skills?: { design?: unknown; qa?: unknown } }>(
`你是「${f.dept}科」的 SA。${ch ? `專案做好之後，局長${ch.kind === 'bug' ? '回報了 bug' : '要加功能'}，PM 已經問清楚了。現在把這次要做的切成小功能，一個一個做完。` : '局長同意了你的架構，現在要把專案切成小功能，一個一個做完。'}

${context(f)}
${last}
${P ? P.slices(f) + '\n' : `切法：
- 每個小功能都是很窄但完整的一條線：從資料表、API 到畫面都做到，做完就能單獨展示、單獨測試。不要切成「先做全部資料表、再做全部 API」。
${ch?.kind === 'bug' ? '- 一個 bug 就是一個小功能，不要為了它順便重構。驗收條件第一條寫怎麼確認 bug 修好了，最後一條寫哪些原本正常的功能要照舊。只列真的要改的角色。' : ch ? '- 專案骨架已經有了，只切這次要加的部分，照現有的做法接上去。' : '- 第一個小功能要最小，順便把專案骨架跑起來。'}
- 每個小功能小到每個工程師一次（${LIMITS.minutes} 分鐘內）做得完。寧可切細：一個小功能只做一件使用者看得到的事，驗收條件才會具體；不要為了少切幾個把功能合在一起。數量不限，局長會看數量決定要不要分批做。
- blockedBy 寫真的要等的小功能是第幾個（從 1 開始），沒有就給空陣列。
- accept 是驗收條件：從使用者的角度寫，看得到、測得到的結果，1～8 條。
- demo 寫怎麼展示：打開哪一頁、按什麼、會看到什麼（沒畫面就寫呼叫哪支 API）。
- 分工：db 做 db/（資料表、migration、種子資料），be 做 server/（API），fe 做 web/（畫面）。這個小功能用不到的角色就不要列。
- 資料很簡單的小專案（存一個 JSON 檔，或只有一兩張表、沒有 migration）整個專案都不要列 db，資料存取由 be 在 server/ 裡一起做；真的要用資料庫（多張表、關聯、migration）才分出 db。detail 寫具體要做什麼、交付什麼（條列）。
- UI/UX 設計師會另外先做整個專案的線框。專案沒有畫面（例如純 API 或指令工具）就把 hasUI 設成 false。${ch ? '這次沒有新頁面、也沒有大改版面，一樣設成 false，前端照現有的畫面改。' : ''}
`}${catalog ? `- skill：每個任務可以指派這個角色能用的 skill（tasks 的 skills，填名稱，最多 5 個），設計師和測試員的寫在最外層的 skills。只挑這次真的用得到的（技術對得上、做法用得到），用不到就不要填；清單外的不能填。各角色能用的：\n${catalog}\n` : ''}- 用台灣繁體中文。

{"hasUI": true, "slices": [{"title": "短標題", "delivers": "做完使用者可以做到什麼", "demo": "怎麼展示", "accept": ["驗收條件"], "blockedBy": [], "tasks": [{"role": "${floor.coders[0]}", "title": "短標題", "detail": "要做什麼"${catalog ? ', "skills": []' : ''}}${floor.coders.slice(1).map(x => `, {"role": "${x}", ...}`).join('')}]}]${catalog ? ', "skills": {"design": [], "qa": []}' : ''}}`)
    const { slices, tasks } = normalizeSlices(r.slices, r.hasUI !== false, can, f.dept)
    const extra = Object.fromEntries((['design', 'qa'] as const).map(k => [k, pickSkills(r.skills?.[k], can[k] || [])]).filter(([, v]) => v)) as Partial<Record<DevRole, string[]>>
    const g = c.get(id)!
    const next = { ...g, busy: undefined, dev: { ...g.dev!, slices, slice: slices[0].id, tasks, skills: Object.keys(extra).length ? extra : undefined, design: tasks.some(t => t.role === 'design') ? 'todo' as const : 'approved' as const } }
    if (!floor.gates.slices) { // 這一科怎麼拆不用問局長，任務牆看得到
      c.save(next)
      if (c.bg) return c.bg(id, () => approveSlices(id))
      return approveSlices(id)
    }
    c.beat(g, { actor: 'sa', kind: 'lounge' })
    c.cards(g, 'sa', [`「${f.project}」${ch ? `這次的「${ch.title}」` : ''}切成 ${slices.length} 個小功能，會照順序一個做完、測過再做下一個：\n${slicesText(slices)}\n\n${sliceEstimate(slices, tasks)}${skillsText(tasks, extra, f.dept)}\n\n這樣切可以嗎？`], 'approval', { action: 'slices', auto: ch?.kind === 'bug' && !feedback ? `bug:${ch.n}` : undefined }) // 修 bug 的切法副局長可以代同意
    c.save(next)
  }
  /** 局長回「先做前 N 個」：只做前 N 個，其他的記在 later，PR 說明會列出來 */
  async function keepSlices(id: string, n: number) {
    const g = c.get(id) || fail('找不到這個流程')
    const k = keepFirst(g.dev!.slices!, g.dev!.tasks, n)
    c.save({ ...g, dev: { ...g.dev!, slices: k.slices, tasks: k.tasks, later: k.later.length ? k.later : undefined, design: k.tasks.some(t => t.role === 'design') ? g.dev!.design : 'approved' } })
    return approveSlices(id)
  }
  /** 局長同意切法：分工作，設計和訂規格同時開始 */
  async function approveSlices(id: string) {
    const g = c.get(id) || fail('找不到這個流程')
    const d = taskOf(g, 'design')
    const roles = [...(d ? [d] : []), ...current(g)].map(t => t.role)
    // SA 起身一趟，依序走去分給每個人（💬），全部講完才回座位
    c.beat(g, { actor: 'sa', kind: 'visit', target: roles[0], targets: roles })
    g.dev!.slices![0].status = 'doing'
    c.save(g)
    await Promise.all([spec(id), ...(d ? [design(id, d.id)] : [])])
  }

  // ---------- 規格審查：開工前另外開一個 AI，只找規格的盲點，不寫程式（vault〈動工前先讓AI審規格〉） ----------
  async function specReview(f: Flow, dir: string): Promise<{ fix: string[]; assume: string[] } | null> {
    let text = ''
    try { text = readFileSync(join(dir, 'docs/spec.md'), 'utf8') } catch { return null }
    if (!text.trim()) return null
    try {
      const r = await askAs(f, 'sa', '審規格')<{ fix?: unknown; assume?: unknown }>(`你是「${f.dept}科」的規格審查員。${promptsOf(f)?.specWriter || '資料庫和後端'}剛寫好 docs/spec.md，${promptsOf(f) ? '' : '三個工程師'}等一下就要照著寫程式和測試。你只負責找規格的盲點，不寫程式。

${context(f)}
${f.dev!.slices ? `\n小功能和驗收條件：\n${slicesText(f.dev!.slices)}\n` : ''}
docs/spec.md：
${text.slice(0, 40000)}

找這幾種問題：
1. 說得不清楚、邊界沒定義，工程師只能自己猜的地方（例如空值、上限、時區、重複送出、刪掉之後）
2. 照現在的寫法做，最可能「看起來正常、其實邏輯錯」的情況
3. 只照這份規格寫測試，會「測試全過，但沒測到真正要的」的驗收條件
4. 跟需求文件、小功能的驗收條件對不起來的地方
只列真的會讓人做錯的，最多 8 條，小事不用列。規格寫得夠清楚就兩個陣列都給空的。

只回一個 JSON：{"fix": ["規格要怎麼改（工程師自己就能決定的）"], "assume": ["需要做假設的地方：問題，以及你建議的最保守做法"]}`)
      const list = (x: unknown) => (Array.isArray(x) ? x : []).filter((v): v is string => typeof v === 'string' && !!v.trim()).slice(0, 8).map(v => v.trim().slice(0, 400))
      return { fix: list(r?.fix), assume: list(r?.assume) }
    } catch { return null } // 審查失敗不擋開工
  }

  // ---------- 資料庫＋後端訂規格（寫在整合分支上） ----------
  async function spec(id: string, notes = '') {
    const f = c.get(id)!, full = repoOf(f), branch = f.dev!.branch
    const dir = await c.ws.worktree(full, 'spec', branch)
    const mine = current(f).filter(t => t.role !== 'fe'), lead = mine[0] || current(f)[0], marked = mine.length ? mine : [lead]
    const hasDb = f.dev!.tasks.some(t => t.role === 'db'), P = promptsOf(f), writers = P?.specWriter || (hasDb ? '資料庫工程師和後端工程師' : '後端工程師'), lead0: DevRole = P ? floorOf(f.dept).coders[0] : 'be'
    const g = c.get(id)!; if (hasDb) c.beat(g, { actor: 'db', kind: 'visit', target: 'be' }, 2e3); c.save(g) // 兩人湊在一起訂規格
    const mark = (st: DevTask['status'], note?: string) => { for (const t of marked) patch(id, t.id, { status: st, note }) }
    const res = await slots.run(() => mark('queued', '排隊中（同時最多 2 個 AI 在跑）'), () => {
      mark('coding', notes ? '照規格審查的意見改規格' : hasDb ? '資料庫和後端一起訂規格' : `${nm(f, lead0)}訂規格`)
      return aiAs(f, lead0, '訂規格')(dir, `你${hasDb ? '們' : ''}是「${f.dept}科」的${writers}，現在${hasDb ? '一起' : ''}訂規格，之後${P ? '你' : hasDb ? '三個人（資料庫、後端、前端）' : '後端和前端'}會照規格，一個小功能一個小功能做。

${context(f)}
${f.dev!.slices ? `\n小功能（照順序做）：\n${slicesText(f.dev!.slices)}\n` : ''}
分工：
${f.dev!.tasks.filter(t => t.role !== 'design').map(t => `- ${nm(f, t.role)}「${t.title}」：${t.detail}`).join('\n')}

請寫 docs/spec.md，內容：
${P ? P.spec : `1. 目錄分工：${hasDb ? 'db/ 資料庫、' : ''}server/ 後端${hasDb ? '' : '（資料存取也在這裡，不另外開 db/）'}、web/ 前端、docs/design/ 設計（每個資料夾各自有自己的 package.json 和測試）
2. 資料表：每張表的欄位、型別、限制、關聯
3. API：每支的方法、路徑、輸入、輸出（JSON 範例）、錯誤碼
4. 前端會用到的資料格式
5. 怎麼跑：每個資料夾的 npm test／npm run build
6. 每個小功能各用到哪些資料表、API、頁面，和它的驗收條件`}
${f.change ? 'docs/spec.md 已經有了：先讀完，只更新這次改到的部分，其他保留。修 bug 而且規格沒錯的話可以不改。\n' : ''}${notes ? `\n規格審查員看過你們寫的 docs/spec.md，意見如下。照著改；要你們做假設的，選最保守的做法，寫進 docs/spec.md 的「## 假設（審規格時補的）」一節：\n${notes}\n\n` : ''}只寫 docs/spec.md（可以順便更新根目錄 README.md 的說明），不要寫程式。

工作規則：不要 commit、不要 push。最後一行只輸出 JSON：{"tests": "none", "summary": "一句話"}`)
    })
    if (res.limit || !res.ok) { mark('todo', '等規格訂好'); return stuck(id, lead.id, res, '訂規格') }
    const sha = await c.ws.commit(dir, f.dept || '', P?.specWriter || '資料庫、後端', notes ? '訂規格：照規格審查的意見修改' : '訂規格：docs/spec.md')
    if (!notes) { // 開工前另外找一個 AI 審規格，有意見就讓資料庫、後端改一次（只改一次，不會一直來回）
      mark('coding', '規格審查中')
      const r = await specReview(f, dir)
      if (r && (r.fix.length || r.assume.length)) {
        const h0 = c.get(id)!; h0.dev!.specNotes = r.assume.length ? r.assume : undefined; c.save(h0)
        return spec(id, [...r.fix.map((x, i) => `${i + 1}. ${x}`), ...r.assume.map((x, i) => `假設 ${i + 1}：${x}`)].join('\n'))
      }
    }
    const h = c.get(id)!; h.dev!.spec = true; c.save(h)
    mark('todo', sha ? '規格訂好了' : '規格沒有變更')
    await kick(id)
  }

  // ---------- 設計：頁面清單、流程、HTML 線框 → 交流區給局長同意 ----------
  /** 設計稿裡等局長選的版本（docs/design/README.md 的「## 待局長選」，每題一行）；沒有就回空陣列 */
  const choicesIn = (dir: string) => { try { return designChoices(readFileSync(join(dir, 'docs/design/README.md'), 'utf8')) } catch { return [] } }
  async function design(id: string, taskId: string, feedback = '') {
    const f = c.get(id)!, full = repoOf(f), t = task(id, taskId)!
    const dir = await c.ws.worktree(full, 'design', f.dev!.branch)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊中' }), () => {
      patch(id, taskId, { status: 'coding', note: feedback ? '照局長的意見修改設計' : '做設計稿', startedAt: now() })
      const P = promptsOf(f)
      if (P) return aiAs(f, 'design', '畫圖和動作')(dir, `你是「${f.dept}科」的${nm(f, 'design')}。

${P.design({ context: context(f), slices: f.dev!.slices, slicesText: f.dev!.slices ? slicesText(f.dev!.slices) : '', feedback, again: !!f.change || !!feedback || existsSync(join(dir, 'docs/design/DESIGN.md')) })}

${rules(f, 'design')}`, roleSkills(f, 'design'))
      return withDesignRef(dir, () => aiAs(f, 'design', '做設計稿')(dir, `你是「${f.dept}科」的 UI/UX 設計師。

${context(f)}

你的工作：${t.title}\n${t.detail}
${f.dev!.slices ? `\n之後會照這些小功能一個一個做，線框要標出每一頁屬於哪個小功能：\n${slicesText(f.dev!.slices)}\n` : ''}${feedback ? `\n局長對上一版設計的意見（一定要照著改）：\n${feedback}\n` : ''}
${f.change ? 'docs/design/ 已經有上一版：在上面加這次的部分，其他保留。\n' : ''}請在 docs/design/ 做（先定設計規範，所有畫面都照它做，整個專案才會統一）：
${existsSync(join(dir, 'docs/design/DESIGN.md')) ? DESIGN_SYSTEM_KEEP : DESIGN_SYSTEM_NEW}
3. README.md：頁面清單、每頁的用途和主要元件、操作流程（可以用 Mermaid）
4. index.html：一個檔案的可點擊畫面稿（純 HTML＋CSS＋少量 JS，不要外部資源、不要連網路），用 <link rel="stylesheet" href="tokens.css"> 載入規範，只用 tokens.css 的變數和元件 class，不要另外寫死顏色、字級、間距。要有主題的樣子（照規範的顏色、字體、圓角），不是灰色線框。各頁之間可以切換，按鈕、表單、錯誤、空狀態、載入中都要畫出來。上方加「示範資料／極端資料」切換，極端資料用${WORST_CASE}，畫面不能爆版（決定好超長文字要截斷還是換行，寫進 DESIGN.md）。畫面稿本身要 RWD（有 viewport meta），上方加「手機／桌機」切換，把畫面寬度切成 375px 和 1280px，兩種都要排得好看
5. 需求文件的未決事項裡註明「交給設計師」的畫面問題：各做 A、B 兩種版本放進畫面稿讓局長比較。README.md 加一節「## 待局長選」，每題一行，格式：「1. 題目：A 是…；B 是…（推薦 A：理由）」。沒有要選的就不要寫這一節
${feedback ? '6. 局長的意見裡選了版本的題目：畫面稿只留選定的版本、刪掉另一版（選的是主題就把 tokens.css、DESIGN.md 改成那一套），把那一題從「## 待局長選」移到「## 已選定」，寫明局長選了哪一版\n' : ''}只動 docs/design/（design-ref/ 是參考資料，不要改，做完後端會刪掉）。

${rules(f, 'design')}`, roleSkills(f, 'design')))
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '設計')
    const sha = await c.ws.commit(dir, f.dept || '', nm(f, 'design'), feedback ? '設計：照意見修改' : promptsOf(f) ? '美術和動作' : '設計：頁面、流程、線框')
    patch(id, taskId, { status: 'waiting', note: '等局長同意設計', files: sha ? await c.ws.changed(dir) : t.files })
    const g = c.get(id)!, choices = choicesIn(dir)
    g.dev!.design = 'review'
    g.dev!.designChoices = choices.length ? choices : undefined
    c.beat(g, { actor: 'design', kind: 'lounge' })
    const ask = choices.length ? `\n\n有 ${choices.length} 題要你選版本：\n${choices.join('\n')}\n回覆選哪一版（例如「1A、2B」），設計師改好再給你看；直接按「同意設計」＝全部照設計師推薦的版本。` : ''
    c.cards(g, 'design', [`「${f.project}」的${promptsOf(f) ? '美術和動作' : '設計'}${feedback ? '改好了' : '好了'}（${promptsOf(f) ? '美術規範、動作表，和每個動作都能播放的預覽' : '設計規範、頁面清單、流程和可以點的畫面稿'}）。請到 2F 會議室看，沒問題按「同意設計」，要改就回覆意見。${ask}`], 'approval', { action: 'design', taskId })
    c.save(g)
  }
  function approveDesign(id: string, taskId: string) {
    const g = c.get(id)!; g.dev!.design = 'approved'; c.save(g)
    patch(id, taskId, { status: 'waiting', note: `同意了，等${nm(g, 'fe')}做完再驗收`, tries: 0, fixing: undefined })
    return kick(id)
  }

  // ---------- 排程：看誰可以開工、誰可以串接 ----------
  const running = new Set<string>()
  async function kick(id: string): Promise<unknown> {
    const f = c.get(id); if (!f?.dev?.spec) return
    const jobs: Promise<unknown>[] = []
    for (const t of current(f)) {
      if (running.has(t.id)) continue
      if (t.status === 'todo') jobs.push(guard(t.id, () => work(id, t.id, 'own')))
      else if (t.status === 'waiting' && ready(c.get(id)!, t)) jobs.push(guard(t.id, () => joinUp(id, t.id)))
    }
    await Promise.all(jobs)
    // 這個小功能的人都做完了：設計驗收畫面 → 合回整合分支、跑全部測試 → 下一個小功能
    const g = c.get(id)!
    if (g.stage !== 'dev' || !settled(g)) return
    if (g.cards.some(x => x.action === 'play' && x.status === 'open')) return // 全部做完了，在等局長試玩
    if (needReview(g)) { // 驗收卡住了就等局長回，不要自己再驗一次
      if (taskOf(g, 'design')!.status === 'failed') return
      return guard('review:' + (g.dev!.slice || id), () => review(id, taskOf(g, 'design')!.id))
    }
    // 瀏覽器測試的步驟寫好了在等結果（或卡住了）：不要再合一次、再出一張卡
    const q = taskOf(g, 'qa'); if (q && q.status !== 'todo' && q.status !== 'done') return
    await guard('integrate:' + (g.dev!.slice || id), () => integrate(id))
  }
  /** 開工過的小功能全部做完了沒：前面小功能的人可能被叫回來修，他還沒修好就不能往下 */
  function settled(f: Flow) {
    const todo = new Set(f.dev!.slices?.filter(x => x.status === 'todo').map(x => x.id))
    return f.dev!.tasks.every(t => t.role === 'design' || t.role === 'qa' || t.status === 'done' || (!!t.slice && todo.has(t.slice)))
  }
  /** 這個小功能有畫面，而且設計還沒驗收過 */
  function needReview(f: Flow) {
    const d = taskOf(f, 'design')
    return !!d && !!taskOf(f, 'fe') && d.status !== 'done' && !sliceOf(f)?.reviewed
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
    const dep = t.waitFor && taskOf(f, t.waitFor)
    if (dep && dep.status !== 'done') return false
    return t.role !== 'fe' || f.dev!.design === 'approved'
  }

  /** 工程師的東西 commit 前先擋：動到別人資料夾的還原，並記下來告訴他 */
  async function commitOwn(id: string, taskId: string, dir: string, msg: string) {
    const f = c.get(id)!, t = task(id, taskId)!
    const bad = trespass(await c.ws.pending(dir), t.role, floorOf(f.dept).dirs, f.dev!.tasks.map(x => x.role))
    if (bad.length) {
      await c.ws.undo(dir, bad)
      patch(id, taskId, { undone: `你改到別人的資料夾，後端已經還原（${bad.slice(0, 10).join('、')}${bad.length > 10 ? ` 等 ${bad.length} 個檔案` : ''}）。只改 ${dirOf(f, t.role)}/ 就能做完的話，改你自己這邊；做不到就照規則用 ask 問，不要再改那些檔案。` })
    }
    const sha = await c.ws.commit(dir, f.dept || '', nm(f, t.role), msg)
    patch(id, taskId, { handoff: undefined }) // 進了 commit，交接單就用完了
    return { sha, undone: bad.length > 0 }
  }
  /** 上一輪沒做完留下的交接單 */
  function handoffNote(id: string, taskId: string) {
    const h = task(id, taskId)?.handoff
    return h ? `\n上一輪時間用完留下的交接單（後端照紀錄整理的）。檔案都還在，先用 git status、git diff 看一下，從沒做完的地方接著做。已經過、之後又沒改到的測試和截圖不要重做：\n${h}\n` : ''
  }
  /** 工程師自己說時間不夠、先交出來：當成時間用完，接著做，不能算做完 */
  const unfinished = (res: CodeResult): CodeResult | null => {
    const left = lastJSON(res.text).unfinished
    return typeof left === 'string' && left.trim() ? { ok: false, text: '', turns: res.turns, limit: 'time', handoff: `他說還剩：${left.trim().slice(0, 600)}\n他的回報：${res.text.slice(-900)}` } : null
  }
  /** 拿出要告訴他的還原紀錄（只講一次） */
  function takeUndone(id: string, taskId: string) {
    const u = task(id, taskId)?.undone || ''
    if (u) patch(id, taskId, { undone: undefined })
    return u
  }

  // ---------- 寫程式：先做自己的部分，要串接就等，最後自我檢查 ----------
  async function work(id: string, taskId: string, part: 'own' | 'join', hint = ''): Promise<unknown> {
    const f = c.get(id)!, full = repoOf(f), t = task(id, taskId)!, role = t.role
    const dir = await c.ws.worktree(full, role, f.dev!.branch)
    const P = promptsOf(f), dep = t.waitFor ? nm(f, t.waitFor) : nm(f, 'design')
    const early = role === 'fe' && f.dev!.design !== 'approved' // 設計還沒同意：先做不用畫面的
    const split = part === 'own' && (!!t.waitFor || early)
    if (part === 'own') { // 先拿到前面的小功能（設計已經同意的話，也拿設計稿）
      for (const from of [f.dev!.branch, ...(role === 'fe' && !early && taskOf(f, 'design') ? [ROLE_BRANCH.design] : [])]) {
        const m = await c.ws.merge(dir, f.dept || '', nm(f, role), from)
        if (!m.ok) return conflict(id, taskId, from, m.conflicts)
      }
    }
    const designNote = early ? P?.early || '\n設計稿還沒被局長同意：這次先不要做畫面，只做資料、狀態、API client 這些不用畫面的部分。' : ''
    const picked = role === 'fe' && !early && f.dev!.designChoices?.length ? '設計稿「待局長選」的題目，局長同意照設計師推薦的版本做，另一版不要做，也不用再問。' : ''
    const what = P && part === 'join' ? P.join + picked : P && !split ? P.full + picked : P ? designNote.trim() : part === 'own'
      ? (split ? `這次先做「不需要${dep}」的部分（${dep}還在做）；需要串接${dep}的地方先留介面或假資料，標 TODO。${designNote}` : `把這件工作完整做完，附上測試。${role === 'fe' && taskOf(f, 'design') ? '照 docs/design/ 做畫面。' + FE_STYLE + picked : ''}`)
      : `${dep}做完了，他的分支已經合進你的資料夾。現在把需要串接${dep}的部分接上，拿掉假資料和 TODO，附上測試。${role === 'fe' ? '設計稿已同意，照 docs/design/ 做畫面。' + FE_STYLE + picked : ''}`
    const undone = takeUndone(id, taskId)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊中（同時最多 2 個 AI 在跑）' }), () => {
      patch(id, taskId, { status: 'coding', note: part === 'own' ? '寫自己的部分' : `串接${dep}`, startedAt: t.startedAt || now() })
      return aiAs(f, role, '寫程式')(dir, `你是「${f.dept}科」的${nm(f, role)}工程師。

${context(f)}
${scope(f)}
你的工作：${t.title}\n${t.detail}

這次要做的：${what}
${f.change?.kind === 'bug' ? BUG_RULES : ''}${hint ? `\n局長給的提示：${hint}\n` : ''}${undone ? `\n${undone}\n` : ''}${handoffNote(id, taskId)}
${rules(f, role)}`, t.skills)
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, part === 'own' ? '寫程式' : '串接')
    const left = unfinished(res); if (left) return stuck(id, taskId, left, part === 'own' ? '寫程式' : '串接')
    const q = lastJSON(res.text).ask?.trim()
    if (q) return askBack(id, taskId, q, `${t.title}\n${t.detail}`, h => work(id, taskId, part, [hint, h].filter(Boolean).join('\n')), true)
    const { sha } = await commitOwn(id, taskId, dir, `${t.title}${split ? '（先做不用串接的部分）' : part === 'join' ? `（串接${dep}）` : ''}`)
    const j = lastJSON(res.text)
    patch(id, taskId, { files: sha ? await c.ws.changed(dir) : task(id, taskId)?.files, note: j.summary?.slice(0, 200) })
    const g = c.get(id)!
    if (split && !ready(g, task(id, taskId)!)) {
      // 先做完的人去跟還沒做完的人說「先等你」
      c.beat(g, { actor: role, kind: 'visit', target: t.waitFor || 'design' })
      c.save(g)
      patch(id, taskId, { status: 'waiting', note: `自己的部分做完了，等${dep}做完再串接` })
      return
    }
    if (split) return joinUp(id, taskId)
    return check(id, taskId)
  }
  async function joinUp(id: string, taskId: string): Promise<unknown> {
    const f = c.get(id)!, t = task(id, taskId)!, dir = c.ws.dirOf(repoOf(f), t.role)
    const froms = [f.dev!.branch, ...(t.waitFor ? [ROLE_BRANCH[t.waitFor]] : []), ...(t.role === 'fe' && taskOf(f, 'design') ? [ROLE_BRANCH.design] : [])]
    for (const from of froms) {
      const m = await c.ws.merge(dir, f.dept || '', nm(f, t.role), from)
      if (!m.ok) return conflict(id, taskId, from, m.conflicts)
    }
    return work(id, taskId, 'join')
  }

  /** 自我檢查：build、測試、重複、抽元件、違反規格、防呆；最多 3 次 */
  async function check(id: string, taskId: string, hint = '') {
    const f = c.get(id)!, t = task(id, taskId)!, role = t.role, dir = c.ws.dirOf(repoOf(f), role)
    let last = '測試還是沒過'
    if (allowsTestChange(hint)) patch(id, taskId, { testsFrom: await c.ws.fullHead(dir) }) // 局長看過、同意現在這樣：之後從這版開始比
    for (let i = (t.tries || 0); i < MAX_CHECK; i++) {
      hint = [hint, takeUndone(id, taskId)].filter(Boolean).join('\n')
      const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊等自我檢查' }), () => {
        patch(id, taskId, { status: 'checking', note: `自我檢查（第 ${i + 1} 次）`, tries: i + 1 })
        return aiAs(f, role, '自我檢查')(dir, `你是「${f.dept}科」的${nm(f, role)}工程師，工作寫完了，現在自我檢查 ${dirOf(f, role)}/。
${scope(f)}
1. ${promptsOf(f)?.runTests || `npm run build --prefix ${ROLE_DIR[role]} 要過；測試只跑測得到這次改動的那幾個檔，全套由後端跑，沒過會把輸出給你。沒有測試或沒過都不算完成`}
2. 有沒有重複的程式、能抽成元件或函式的地方
3. 有沒有違反 docs/spec.md 的地方；驗收條件裡你負責的部分，每一條至少要有一個測試
4. 防呆：輸入驗證、API 錯誤處理、重複送出、邊界情況（空值、超長、0、負數）
${TEST_RULES}
發現問題就直接改好，改完重跑第 1 步。沒發現問題就直接回報，不用為了保險再測一次。
${handoffNote(id, taskId)}${hint ? `\n一定要處理：${hint}\n` : ''}
${rules(f, role)}`, t.skills)
      })
      if (res.limit || !res.ok) return stuck(id, taskId, res, '自我檢查')
      const left = unfinished(res); if (left) return stuck(id, taskId, left, '自我檢查')
      const { sha, undone } = await commitOwn(id, taskId, dir, `${t.title}：自我檢查`)
      hint = ''
      if (undone && i + 1 < MAX_CHECK) continue // 還原後的樣子他還沒看過：讓他再檢查一次
      const loose = await testsLoosened(dir, dirOf(f, role), task(id, taskId)!.testsFrom || f.dev!.branch)
      if (loose) {
        last = `測試變鬆了（${loose}）。真的該刪改就回「可以改測試」，不然回要補什麼`
        patch(id, taskId, { note: `自我檢查（第 ${i + 1} 次）：${loose}` })
        hint = `後端比對過，你把測試改鬆了：${loose}。把拿掉的測試和檢查補回來，跳過的打開；測試沒過要改程式，不是改測試。功能真的改了，就改成測新的行為，數量不能變少。`
        continue
      }
      patch(id, taskId, { note: `自我檢查（第 ${i + 1} 次）：後端在跑測試` })
      const v = await testSlots.run(() => {}, () => runTests(dir, dirOf(f, role)))
      patch(id, taskId, { test: { ok: v.ok, out: v.out, at: now() }, files: sha ? await c.ws.changed(dir) : task(id, taskId)?.files })
      if (v.ok) return done(id, taskId)
      if (v.broken) return stuck(id, taskId, { ok: false, text: '', turns: 0, error: v.out }, '自我檢查')
      last = '測試還是沒過'
      hint = `後端跑測試沒過：\n${v.out}`
    }
    return stuck(id, taskId, { ok: false, text: '', turns: 0, error: `自我檢查 ${MAX_CHECK} 次，${last}` }, '自我檢查')
  }

  async function done(id: string, taskId: string) {
    patch(id, taskId, { status: 'done', note: '完成', doneAt: now() })
    const g = c.get(id)!, t = task(id, taskId)!
    // 做完了：走去通知在等自己的人（💬），對方就可以來串接
    const waiters = current(g).filter(x => x.waitFor === t.role && x.status === 'waiting').map(x => x.role)
    if (waiters.length) c.beat(g, { actor: t.role, kind: 'visit', target: waiters[0], targets: waiters }) // 有好幾個人在等就一趟通知完
    c.save(g)
    await kick(id)
  }

  /** 設計驗收前端畫面 */
  async function review(id: string, taskId: string): Promise<unknown> {
    const f = c.get(id)!, full = repoOf(f), dir = await c.ws.worktree(full, 'design', f.dev!.branch)
    const m = await c.ws.merge(dir, f.dept || '', '設計', ROLE_BRANCH.fe)
    if (!m.ok) return conflict(id, taskId, ROLE_BRANCH.fe, m.conflicts)
    const g = c.get(id)!; c.beat(g, { actor: 'design', kind: 'visit', target: 'fe' }); c.save(g)
    const drift = styleDrift(dir), slop = slopCheck(dir)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊等驗收' }), () => {
      patch(id, taskId, { status: 'checking', note: '驗收前端畫面' })
      const P = promptsOf(f)
      if (P) return aiAs(f, 'design', '驗收美術和動作')(dir, `你是「${f.dept}科」的${nm(f, 'design')}。${P.review}
${scope(f)}${sliceOf(f) ? '只驗收這個小功能用到的，後面才要做的還沒有是正常的。\n' : ''}不要改任何檔案。最後一行只輸出 JSON：{"ok": true 或 false, "summary": "不一致的地方（條列在一行內）"}`, roleSkills(f, 'design'))
      return aiAs(f, 'design', '設計驗收')(dir, `你是「${f.dept}科」的 UI/UX 設計師。前端照你的設計稿（docs/design/）做好了 web/，請只讀程式碼驗收：頁面有沒有齊、元件和流程跟設計一不一致、錯誤和空狀態有沒有做，還有有沒有照設計規範（docs/design/DESIGN.md、tokens.css）：顏色、字級、間距、圓角都用變數，同一種元件（按鈕、輸入框、卡片、提示）每頁長得一樣，RWD 照規範的斷點做（手機不會橫向捲動、按鈕夠大），遇到${WORST_CASE}，畫面會不會爆版（看程式有沒有處理截斷、換行、空狀態、分頁、數字格式）。
${drift.length ? `機器檢查找到寫死、沒用變數的樣式（一定要列進不一致）：\n${drift.join('\n')}\n` : ''}${slop.length ? `另一個機器檢查（impeccable）找到常見的「AI 味」樣式：\n${slop.join('\n')}\n對照設計規範判斷：規範沒有刻意這樣設計的就列進不一致；是規範選的（例如規範本來就用這個字型或顏色）就放過，在 summary 寫一句理由。\n` : ''}${scope(f)}${sliceOf(f) ? '只驗收這個小功能的畫面，後面才要做的頁面還沒有是正常的。\n' : ''}不要改任何檔案。最後一行只輸出 JSON：{"ok": true 或 false, "summary": "不一致的地方（條列在一行內）"}`, roleSkills(f, 'design'))
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '驗收')
    const j = lastJSON(res.text)
    if (drift.length && j.ok !== false) Object.assign(j, { ok: false, summary: [j.summary, `樣式寫死沒用變數：${drift.slice(0, 5).join('；')}`].filter(Boolean).join('；') }) // 機器檢查到的不能放過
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
    const h = c.get(id)!, s = sliceOf(h)
    if (s) { s.reviewed = true; c.save(h) }
    // 後面還有要畫面的小功能就繼續等，不然設計的工作就結束了
    const more = h.dev!.slices?.some(x => x.status === 'todo' && h.dev!.tasks.some(t => t.slice === x.id && t.role === 'fe'))
    patch(id, taskId, more ? { status: 'waiting', tries: 0, note: `「${s?.title}」驗收通過，等下一個小功能的畫面` } : { status: 'done', note: '驗收通過', doneAt: now() })
    return kick(id)
  }
  async function fix(id: string, taskId: string, hint: string): Promise<unknown> {
    patch(id, taskId, { fixing: hint })
    const f = c.get(id)!, t = task(id, taskId)!, dir = c.ws.dirOf(repoOf(f), t.role)
    const res = await slots.run(() => patch(id, taskId, { status: 'queued' }), () => {
      patch(id, taskId, { status: 'coding', note: '照意見修改' })
      return aiAs(f, t.role, '照意見修改')(dir, `你是「${f.dept}科」的${nm(f, t.role)}工程師。照下面的意見修改：\n${hint}\n${handoffNote(id, taskId)}${scope(f)}\n${rules(f, t.role)}`, t.skills)
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '修改')
    const left = unfinished(res); if (left) return stuck(id, taskId, left, '修改')
    const q = lastJSON(res.text).ask?.trim()
    if (q) return askBack(id, taskId, q, hint, h => fix(id, taskId, h))
    await commitOwn(id, taskId, dir, `${t.title}：照意見修改`)
    patch(id, taskId, { fixing: undefined })
    return check(id, taskId)
  }

  /** 先拿到整合分支的最新版再修 */
  async function syncFix(id: string, taskId: string, hint: string): Promise<unknown> {
    patch(id, taskId, { fixing: hint })
    const f = c.get(id)!, t = task(id, taskId)!
    const dir = await c.ws.worktree(repoOf(f), t.role, f.dev!.branch)
    const m = await c.ws.merge(dir, f.dept || '', nm(f, t.role), f.dev!.branch)
    if (!m.ok) return conflict(id, taskId, f.dev!.branch, m.conflicts)
    return fix(id, taskId, hint)
  }

  // ---------- 科長退件：分給對應的人修 → 自我檢查 → 合起來測 → 請局長同意 push 更新 PR ----------
  /** 記下這次退件；回傳要不要馬上修（退太多次就先問局長） */
  function receiveReview(id: string, r: ChiefReport): boolean {
    const g = c.get(id)!, v = r.verdict!, round = (g.dev!.review?.round || 0) + 1
    // 有時候 AI 只寫總結、沒列出每一點
    const issues = v.issues.length ? v.issues : [{ path: '', body: v.summary }]
    g.dev!.review = { sha: r.sha, round, summary: v.summary, issues, pending: true }
    if (round > MAX_REVIEW) {
      c.beat(g, { actor: 'sa', kind: 'lounge' })
      c.cards(g, 'sa', [`「${g.project}」的 PR 修了 ${MAX_REVIEW} 輪，科長還是有意見：\n${v.summary}\n\n要再修一輪嗎？`], 'approval', { action: 'review', auto: g.dev!.branch })
    }
    c.save(g)
    return round <= MAX_REVIEW
  }
  async function fixReview(id: string, hint = '') {
    const f = c.get(id) || fail('找不到這個流程'), rv = f.dev?.review
    if (f.stage !== 'pr' || !rv?.pending) return
    const full = repoOf(f)
    await c.ws.pull(full, await c.ws.worktree(full, 'spec', f.dev!.branch), f.dept || '', f.dev!.branch)
    const g = c.get(id)!, dev = g.dev!
    const last = (role: DevRole) => dev.tasks.filter(t => t.role === role).at(-1)
    const jobs = [...splitIssues(rv.issues, floorOf(f.dept).coders.filter(last), floorOf(f.dept).dirs)].map(([role, text]) => ({ t: last(role)!, text: `科長 Code Review 的意見：\n${text}${hint ? `\n局長給的提示：${hint}` : ''}` }))
    if (!jobs.length) fail('科長的意見找不到可以修的人')
    // 先一次全部標好再開工：不然先修好的人會以為大家都做完了
    for (const { t, text } of jobs) Object.assign(t, { status: 'queued', tries: 0, fixing: text, note: '科長退件，排隊修改' })
    dev.review = { ...rv, pending: undefined, round: rv.round > MAX_REVIEW ? 1 : rv.round }
    const roles = jobs.map(j => j.t.role)
    c.beat(g, { actor: 'sa', kind: 'visit', target: roles[0], targets: roles })
    c.save({ ...g, stage: 'dev', error: undefined })
    await Promise.all(jobs.map(({ t, text }) => guard(t.id, () => syncFix(id, t.id, text))))
    await kick(id)
  }

  // ---------- 測試員：寫瀏覽器測試步驟 → 遙控用的 Claude Code 照著點 → 結果交回來 ----------
  async function qaPlan(id: string, hint = ''): Promise<unknown> {
    const f = c.get(id)!, full = repoOf(f), s = sliceOf(f) || fail('找不到現在的小功能')
    let t = taskOf(f, 'qa')
    if (!t) {
      t = { id: rid(), role: 'qa', slice: s.id, status: 'todo', title: `瀏覽器測試：${s.title}`.slice(0, 40), detail: '照驗收條件寫瀏覽器測試步驟，交給 Claude 用瀏覽器照著點' }
      f.dev!.tasks.push(t); c.save(f)
    }
    const taskId = t.id, last = t.fixing, round = (t.tries || 0) + 1
    // 每次都從整合分支最新版重新開始，測試員改到的東西不會留下來
    const dir = await c.ws.fresh(full, 'qa', f.dev!.branch), sha = await c.ws.head(dir)
    const g0 = c.get(id)!; c.beat(g0, { actor: 'qa', kind: 'visit', target: 'fe' }); c.save(g0)
    const P = promptsOf(f)
    if (P && existsSync(join(dir, dirOf(f, 'fe'), 'project.godot'))) { // 沒有網頁可以開：測試員自己在無視窗模式玩一遍
      const r = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊試玩' }), () => {
        patch(id, taskId, { status: 'checking', note: '試玩中' })
        return aiAs(f, 'qa', '試玩')(dir, `你是「${f.dept}科」的${nm(f, 'qa')}。這個小功能已經合起來，單元測試也都過了。
${context(f)}
${scope(f)}${last ? `上一次的問題：\n${last}\n負責的人說修好了，一定要重測。\n` : ''}${hint ? `局長給的提示：${hint}\n` : ''}
${P.play}

${rules(f, 'fe')}
最後一行改成只輸出 JSON：{"ok": true 或 false, "summary": "試了什麼；沒過的寫第幾步、做了什麼、結果是什麼"}`, roleSkills(f, 'qa'))
      })
      if (r.limit || !r.ok) return stuck(id, taskId, r, '寫測試步驟')
      const j = lastJSON(r.text)
      if (typeof j.ok !== 'boolean') return stuck(id, taskId, { ok: false, text: '', turns: 0, error: '沒有回報試玩結果' }, '寫測試步驟')
      return qaResult(id, taskId, j.ok, j.summary || (j.ok ? '通過' : '沒過，但沒寫原因'))
    }
    const res = await slots.run(() => patch(id, taskId, { status: 'queued', note: '排隊寫測試步驟' }), () => {
      patch(id, taskId, { status: 'checking', note: '寫瀏覽器測試步驟' })
      return aiAs(f, 'qa', '寫測試步驟')(dir, `你是「${f.dept}科」的測試員。這個小功能已經跟其他人的程式合起來，單元測試也都過了。接下來會有人用真的瀏覽器，照使用者的角度把它點一遍。你的工作是讀程式碼，寫出給那個人照著做的測試步驟。
${context(f)}
${scope(f)}${last ? `上一次用瀏覽器測沒過，回報是：
${last}
負責的人說已經修好了。這次的步驟一定要包含重測那個地方。
` : ''}${hint ? `局長給的提示：${hint}
` : ''}
怎麼寫（做法參考 affaan-m/ECC 的 e2e-runner，MIT）：
1. start：要把網站開起來，在哪些資料夾跑哪個 npm script（只能用那個資料夾的 package.json 裡已經有的 script，例如 dev），各開在哪個 port（不開 port 的 script 就不要寫 port 這一欄）。後端、前端都要開就都列，照啟動順序；要先建資料庫或放測試資料的，也用 package.json 裡的 script 列在最前面。
2. url：全部開好之後，瀏覽器要打開的網址，只能是 http://localhost:port 開頭。
3. steps：照使用者真的會做的順序，每條驗收條件至少一步。每步寫「做什麼」（點哪個按鈕、在哪一格輸入什麼）和「應該看到什麼」（看得到、可以檢查的結果）。
4. 正常的流程之外也要測：必填沒填就送出、輸入不合規定的值、沒有資料時的畫面、重新整理後資料還在不在（有存資料的話）。有畫面的話加 1～2 步輸入極端資料（例如 40 字的名稱、1,234,567 這種大數字、emoji），看畫面不會爆版、文字有截斷或換行。
5. 只用畫面上看得到的字描述（按鈕文字、標題、提示文字），不要寫程式裡的變數、class 或 id。看程式確認那些字真的會出現在畫面上，不確定的就不要寫。
6. 有畫面的話，最後加 1～2 步用手機寬度（把瀏覽器寬度調成 375px）看主要畫面：不會橫向捲動、字讀得到、按鈕按得到。
7. 只測這個小功能和它會影響到的地方，最多 ${P ? 28 : 20} 步。
${P ? P.qaExtra + '\n' : ''}不要改任何檔案，也不要裝套件。回覆用台灣繁體中文。最後一行只輸出 JSON（寫在同一行）：{"start": [{"dir": "server", "script": "dev", "port": 3000}, {"dir": "web", "script": "dev", "port": 5173}], "url": "http://localhost:5173/", "steps": [{"do": "做什麼", "expect": "應該看到什麼"}]}`, roleSkills(f, 'qa'))
    })
    if (res.limit || !res.ok) return stuck(id, taskId, res, '寫測試步驟')
    const plan = parsePlan(res.text, sha)
    if (typeof plan === 'string') return stuck(id, taskId, { ok: false, text: '', turns: 0, error: plan }, '寫測試步驟')
    patch(id, taskId, { status: 'waiting', qa: plan, note: '等 Claude 用瀏覽器照步驟測' })
    const g = c.get(id)!
    c.beat(g, { actor: 'qa', kind: 'lounge' })
    c.cards(g, 'qa', [qaCardText(s.title, full, g.dev!.branch, plan, round)], 'approval', { action: 'qa', taskId })
    c.save(g)
  }
  /** 瀏覽器測完了：通過就做下一個小功能；沒過就交給負責的人修，修好再測 */
  async function qaResult(id: string, taskId: string, pass: boolean, report = '') {
    const f = c.get(id)!, t = task(id, taskId) || fail('找不到這件工作')
    if (t.role !== 'qa' || t.slice !== f.dev!.slice || t.status === 'done') fail('這個瀏覽器測試已經不是現在要測的了')
    if (pass) {
      patch(id, taskId, { status: 'done', note: '瀏覽器測試通過', doneAt: now(), fixing: undefined, test: { ok: true, out: report || '通過', at: now() } })
      return sliceDone(id)
    }
    const round = (t.tries || 0) + 1
    patch(id, taskId, { tries: round, fixing: report, test: { ok: false, out: report, at: now() } })
    if (round >= MAX_QA) return stuck(id, taskId, { ok: false, text: '', turns: 0, error: `瀏覽器測了 ${MAX_QA} 次還是沒過（${report.slice(0, 300)}）` }, '瀏覽器測試')
    return qaFix(id, taskId, report)
  }
  async function qaFix(id: string, taskId: string, report: string) {
    const f = c.get(id)!, mine = current(f)
    const pick = await askAs(f, 'qa', '判斷誰修')<{ role?: string }>(`瀏覽器測試沒過，要交給誰修？
這個小功能的工作：
${mine.map(t => `- ${t.role}（${nm(f, t.role)}）：${t.title}`).join('\n')}
測試的回報：
${report}

${promptsOf(f) ? '- design（美術動畫）：圖和動作本身要重畫、重調\n圖不好看、動作太快太慢太僵、看不清楚是 design；操作、判定、數值、難度、關卡、接錯圖是 fe。兩邊都有就選 fe。' : '只能從上面的角色選一個。畫面顯示、操作不對通常是 fe；資料沒存到、API 回錯是 be；資料庫結構、查詢錯是 db。'}
只輸出 JSON：{"role": "fe"}`).catch(() => ({} as { role?: string }))
    const d = promptsOf(f) && pick.role === 'design' ? taskOf(f, 'design') : undefined
    if (d) { // 圖或動作要改：美術改好、局長同意後，寫程式的人換上去，再重新驗收和測試
      const h = c.get(id)!, fe = taskOf(h, 'fe')!
      Object.assign(h.dev!.tasks.find(x => x.id === taskId)!, { status: 'todo', note: `沒過，等${nm(h, 'design')}改好再測` })
      Object.assign(fe, { status: 'waiting', tries: 0, note: `等${nm(h, 'design')}改好、你同意後換上去` })
      Object.assign(h.dev!.tasks.find(x => x.id === d.id)!, { status: 'todo', tries: 0, fixing: report })
      h.dev!.design = 'todo'; const sl = sliceOf(h); if (sl) sl.reviewed = false
      c.beat(h, { actor: 'qa', kind: 'visit', target: 'design' }); c.save(h)
      return guard(d.id, () => design(id, d.id, report))
    }
    const who = mine.find(x => x.role === pick.role) || mine.find(x => x.role === 'fe') || mine.at(-1) || fail('找不到可以修的人')
    patch(id, taskId, { status: 'todo', note: `沒過，等${nm(f, who.role)}修好再測` }) // todo：修好合起來後要再測
    const g = c.get(id)!; c.beat(g, { actor: 'qa', kind: 'visit', target: who.role }); c.save(g)
    patch(id, who.id, { status: 'queued', tries: 0, note: '照瀏覽器測試的結果修改' })
    return guard(who.id, () => syncFix(id, who.id, report.startsWith('局長試玩') ? report : `${promptsOf(f) ? '試玩' : '瀏覽器'}測試沒過（照測試員的步驟${promptsOf(f) ? '實際玩' : '用真的瀏覽器點'}出來的）：\n${report}`)).then(() => kick(id))
  }

  // ---------- 卡住了：到交流區問局長 ----------
  function stuck(id: string, taskId: string, res: CodeResult, what: string) {
    const why = res.limit === 'time' ? `跑了 ${LIMITS.minutes} 分鐘還沒做完` : res.limit === 'turns' ? `用完 ${LIMITS.turns} 步還沒做完` : res.error || '出錯了'
    const n = task(id, taskId)?.autoResumes || 0
    if (res.limit && res.handoff) patch(id, taskId, { handoff: [task(id, taskId)?.handoff, res.handoff].filter(Boolean).join('\n---\n').slice(-5000) }) // 連續好幾輪沒做完，前面跑過的也留著
    // 只是時間或步數用完：同一件工作前 AUTO_RESUME 次自動接著做，不用問局長（2026-12-28 局長決定）
    if (res.limit && n < AUTO_RESUME) {
      patch(id, taskId, { status: 'failed', note: `${what}：${why}`, autoResumes: n + 1 })
      setTimeout(() => { void Promise.resolve().then(() => resume(id, taskId, `上一次${why}，接著把剩下的做完，不要從頭來`)).catch(e => cardStuck(id, taskId, what, `${why}（自動繼續失敗：${(e as Error).message}）`)) }, 0)
      return
    }
    cardStuck(id, taskId, what, why)
  }
  function cardStuck(id: string, taskId: string, what: string, why: string) {
    patch(id, taskId, { status: 'failed', note: `${what}：${why}` })
    const g = c.get(id)!, t = task(id, taskId)!
    c.beat(g, { actor: t.role, kind: 'lounge' })
    c.cards(g, t.role, [`${nm(g, t.role)}在「${t.title}」${what}時卡住了：${why}。要讓他繼續嗎？可以順便寫提示給他。`], 'approval', { action: 'continue', taskId, auto: `${g.dev?.branch || ''}:${taskId}` })
    c.save(g)
  }
  /**
   * 工作不清楚：先回去問給工作的人（科長的意見問科長，其他問 SA），對方用 AI 回答後照著重做；
   * 對方也說要局長決定、或已經問了 MAX_ASK 次，才到交流區問局長
   */
  async function askBack(id: string, taskId: string, question: string, given: string, redo: (hint: string) => Promise<unknown>, fresh = false): Promise<unknown> {
    const f = c.get(id)!, t = task(id, taskId)!, asks = (t.asks || 0) + 1
    const giver: 'chief' | 'sa' = given.startsWith('科長') ? 'chief' : 'sa', who = nm(f, giver)
    patch(id, taskId, { asks, status: 'waiting', note: `不清楚，回去問${who}` })
    if (giver === 'sa') { const g = c.get(id)!; c.beat(g, { actor: t.role, kind: 'visit', target: 'sa' }); c.save(g) }
    let a: { answer?: string; unsure?: boolean; why?: string } = {}
    if (asks <= MAX_ASK) {
      try {
        a = await askAs(f, giver, '回答問題')(`你是「${f.dept}科」的${who}。你交給${nm(f, t.role)}的${fresh ? '工作' : '意見'}是：
${given.slice(0, 6000)}

${nm(f, t.role)}看不懂，回來問你：
${question.slice(0, 2000)}

${context(f)}
請回答他，讓他能直接照著做：哪裡要改、哪裡不用改、兩處矛盾時以哪一個為準（規格 docs/spec.md 優先）。你原本的${fresh ? '工作' : '意見'}如果有一部分他根本做不到（例如是你自己這邊看不到東西），就直接說那部分不用做。
只有真的要局長決定的事（需求本身沒講、要取捨），才回 unsure: true，並在 why 寫要問局長什麼。
只回 JSON：{"answer": "給他的明確指示", "unsure": false, "why": ""}`)
      } catch (e) { a = { unsure: true, why: `${who}回答時出錯：${(e as Error).message}` } }
    }
    const answer = a.answer?.trim()
    if (asks > MAX_ASK || a.unsure || !answer) {
      const why = asks > MAX_ASK ? `已經回去問${who} ${MAX_ASK} 次還是不清楚` : a.why?.trim() || `${who}也沒辦法決定`
      patch(id, taskId, { status: 'failed', note: `${fresh ? '寫程式' : '修改'}：不清楚，等局長回答`, ...(fresh ? {} : { fixing: given }) })
      const g = c.get(id)!
      c.beat(g, { actor: t.role, kind: 'lounge' })
      c.cards(g, t.role, [`${nm(f, t.role)}在「${t.title}」不清楚：\n${question}\n\n${why}。請回覆告訴他怎麼做。`], 'approval', { action: 'continue', taskId })
      c.save(g)
      return
    }
    if (giver === 'sa') { const g = c.get(id)!; c.beat(g, { actor: 'sa', kind: 'visit', target: t.role }); c.save(g) }
    return redo(`${fresh ? '' : given + '\n'}你回去問了${who}：${question}\n${who}的回答：${answer}`)
  }
  function conflict(id: string, taskId: string, from: string, files: string[]) {
    return stuck(id, taskId, { ok: false, text: '', turns: 0, error: `合併 ${from} 有衝突（${files.join('、') || '不明檔案'}）` }, '串接')
  }
  /** 局長按「讓他繼續」（可以附提示）：從卡住的地方接著做 */
  function resume(id: string, taskId: string, hint = '') {
    const f = c.get(id)!, t = task(id, taskId) || fail('找不到這件工作')
    const n = (t.note || '')
    patch(id, taskId, { status: 'todo', tries: 0 })
    if (t.role === 'design' && f.dev!.design !== 'approved') return guard(taskId, () => design(id, taskId, [t.fixing, hint].filter(Boolean).join('\n')))
    if (t.role === 'design') { patch(id, taskId, { status: 'waiting', note: '等驗收' }); return kick(id) } // 設計同意後卡住的只會是驗收
    if (t.role === 'qa') return n.startsWith('瀏覽器測試') && t.fixing ? qaFix(id, taskId, t.fixing + (hint ? `\n局長給的提示：${hint}` : '')) : guard('integrate:' + (t.slice || id), () => qaPlan(id, hint))
    if (n.startsWith('訂規格')) return spec(id)
    if (t.fixing) return guard(taskId, () => syncFix(id, taskId, t.fixing + (hint ? `\n局長給的提示：${hint}` : '')))
    if (n.startsWith('自我檢查') || n.startsWith('修改')) return guard(taskId, () => check(id, taskId, hint))
    if (n.startsWith('整合測試')) return guard(taskId, async () => {
      return syncFix(id, taskId, `跟其他人的程式合在一起之後，後端跑 ${dirOf(f, t.role)}/ 的測試沒過：\n${t.test?.out || ''}${hint ? `\n局長給的提示：${hint}` : ''}`)
    })
    if (n.startsWith('串接')) return guard(taskId, () => joinUp(id, taskId))
    return guard(taskId, () => work(id, taskId, 'own', hint)).then(() => kick(id))
  }

  // ---------- 一個小功能做完：合回整合分支，後端把全部測試再跑一次 ----------
  async function integrate(id: string) {
    const f = c.get(id)!, full = repoOf(f), dir = await c.ws.worktree(full, 'spec', f.dev!.branch)
    if (f.stage !== 'dev') return
    for (const role of ORDER) {
      // 前面小功能的人也要合：整合測試沒過時，可能是他回來修的。還沒同意的設計不合進來
      const t = role === 'design' ? (f.dev!.design === 'approved' ? taskOf(f, role) : undefined) : f.dev!.tasks.filter(x => x.role === role && x.status === 'done').at(-1)
      if (!t) continue
      const m = await c.ws.merge(dir, f.dept || '', 'SA', ROLE_BRANCH[role])
      if (!m.ok) return conflict(id, t.id, ROLE_BRANCH[role], m.conflicts)
    }
    const s0 = sliceOf(f), label = s0 ? `「${s0.title}」` : ''
    c.save({ ...c.get(id)!, busy: `後端在跑${label}合起來的全部測試…`, error: undefined })
    const outs: string[] = []
    try {
      for (const role of floorOf(f.dept).coders) {
        const sub = dirOf(f, role)
        if (!existsSync(join(dir, sub))) continue // 還沒有小功能用到這個角色
        const v = await testSlots.run(() => {}, () => runTests(dir, sub))
        if (v.broken) fail(v.out) // 沙盒的問題：記在流程上，修好按「再試一次」
        outs.push(`${sub}/：${v.ok ? '通過' : '沒過'}\n${v.out}`)
        if (v.ok) continue
        const g = c.get(id)!
        const s = sliceOf(g); if (s) { s.test = { ok: false, out: outs.join('\n\n').slice(-3000), at: now() }; c.save(g) }
        // 交給最近做過這個資料夾的那件工作去修
        const t = current(g).find(x => x.role === role) || g.dev!.tasks.filter(x => x.role === role && x.status === 'done').at(-1) || current(g).at(-1)!
        patch(id, t.id, { test: { ok: false, out: v.out, at: now() } })
        return stuck(id, t.id, { ok: false, text: '', turns: 0, error: `跟其他人的程式合起來後，${sub}/ 的測試沒過` }, '整合測試')
      }
    } finally { c.save({ ...c.get(id)!, busy: undefined }) }
    const g = c.get(id)!, s = sliceOf(g)
    if (!s) return finish(id)
    s.test = { ok: true, out: outs.join('\n\n').slice(-3000), at: now() }; c.save(g)
    // 有畫面的小功能：還要用真的瀏覽器測過（修科長退件時不再測：那時每個小功能都測過了）
    if (!g.dev!.review && g.dev!.tasks.some(t => t.slice === s.id && t.role === 'fe') && taskOf(g, 'qa')?.status !== 'done') return qaPlan(id)
    return sliceDone(id)
  }
  async function sliceDone(id: string) {
    const g = c.get(id)!, s = sliceOf(g)!
    Object.assign(s, { status: 'done', doneAt: now() })
    const next = g.dev!.slices!.find(x => x.status === 'todo')
    if (next) {
      next.status = 'doing'; g.dev!.slice = next.id
      const roles = current(g).map(t => t.role)
      c.beat(g, { actor: 'sa', kind: 'visit', target: roles[0], targets: roles }) // SA 去分下一個小功能
    }
    c.save(g)
    if (next) return kick(id)
    // 全部做完：這一科要局長自己玩過才開 PR（修科長退件時不再問，那時已經玩過了；但版本變了，合併會照舊問局長）
    if (floorOf(g.dept).gates.play && !g.dev!.review) return askPlay(id)
    return finish(id)
  }

  // ---------- 局長試玩（遊戲科）：說可以才開 PR，有意見就交給對應的人改，改完重新測、再玩一次 ----------
  async function askPlay(id: string) {
    const g = c.get(id)!
    if (g.cards.some(x => x.action === 'play' && x.status === 'open')) return
    const q = g.dev!.tasks.filter(t => t.role === 'qa').at(-1), full = repoOf(g)
    const how = q?.qa ? `怎麼開：${q.qa.start.map(x => `${x.dir}/ 跑 npm run ${x.script}`).join('，再 ')}，打開 ${q.qa.url}` : `怎麼開：用 Godot 打開 ${dirOf(g, 'fe')}/`
    c.beat(g, { actor: 'qa', kind: 'lounge' })
    c.cards(g, 'qa', [`「${g.project}」${g.change ? `這次的「${g.change.title}」` : ''}做好、測過了，換你玩玩看。\n這次做的：\n${g.dev!.slices!.map((x, i) => `${i + 1}. ${x.title}${x.demo ? `：${x.demo}` : ''}`).join('\n')}\n\nrepo：${full}，分支 ${g.dev!.branch}\n${how}\n不在電腦前就跟 Claude 說「給我試玩網址」。\n\n可以就按「可以，開 PR」；要改就回哪裡不對（太快、太難、看不清楚…都可以）。`], 'approval', { action: 'play' })
    c.save(g)
  }
  async function playResult(id: string, pass: boolean, report = ''): Promise<unknown> {
    const g = c.get(id) || fail('找不到這個流程')
    if (g.stage !== 'dev' || !g.dev?.slices?.every(x => x.status === 'done')) fail('現在不是試玩的時候')
    if (pass) {
      g.dev!.played = await c.ws.fullHead(await c.ws.worktree(repoOf(g), 'spec', g.dev!.branch))
      c.save(g)
      return finish(id)
    }
    const s = sliceOf(g)!; s.status = 'doing'
    const q = taskOf(g, 'qa') || fail('找不到試玩測試的工作')
    // checking：判斷交給誰改的時候，派工不要以為可以重測
    Object.assign(q, { tries: 0, status: 'checking', note: '瀏覽器測試：看要交給誰改', fixing: `局長試玩之後說：${report}` })
    c.save(g)
    return qaFix(id, q.id, `局長試玩之後說：${report}`)
  }

  // ---------- 收尾：每個小功能都合回整合分支了，直接 push 並開 PR ----------
  async function finish(id: string) {
    const st = c.get(id)?.stage
    if (st !== 'dev' && st !== 'pr-ask') return // 已經收尾過（pr-ask＝上次 push 失敗，再試一次）
    const g = c.get(id)!
    c.beat(g, { actor: 'sa', kind: 'lounge' })
    // 測試都過了就直接 push 開 PR，不用再問局長：開 PR 不等於合併，合併還是要局長同意（2026-12-28 局長決定）
    c.save({ ...g, stage: 'pr-ask', busy: '正在 push 並開 PR…' })
    try { await push(id) } finally { const h = c.get(id); if (h?.busy) c.save({ ...h, busy: undefined }) }
  }
  async function openPR(full: string, branch: string, title: string, body: string) {
    const r = await run('gh', ['pr', 'create', '--repo', full, '--base', 'main', '--head', branch, '--title', title, '--body', body], { timeout: 120000 })
    // 已經有 PR 時 gh 會失敗，但錯誤訊息裡有網址
    const url = (r.out + '\n' + r.err).match(/https:\/\/\S+\/pull\/\d+/)?.[0]
    return (r.ok || /already exists/.test(r.err)) && url ? url : fail('開 PR 失敗：' + (r.err || r.out).trim().slice(0, 300))
  }
  async function push(id: string) {
    const f = c.get(id)!, full = repoOf(f), branch = f.dev!.branch
    const r = await run('git', ['push', '-u', 'origin', branch], { cwd: c.ws.mainOf(full), timeout: 300000 })
    if (!r.ok) fail('push 失敗：' + (r.err || r.out).trim().slice(0, 300))
    const ch = f.change, title = ch ? `${ch.kind === 'bug' ? '修正' : '新增'}：${ch.title}` : `${f.project}：第一版`
    const body = `${f.project}\n\n${ch ? `${ch.brief}\n\n` : ''}${f.dev!.slices ? slicesText(f.dev!.slices) : f.dev!.tasks.map(t => `- ${nm(f, t.role)}：${t.title}`).join('\n')}\n\n規格：docs/spec.md${taskOf(f, 'design') ? '\n設計：docs/design/' : ''}${f.dev!.specNotes?.length ? `\n\n規格審查時補的假設（寫在 docs/spec.md「假設」一節，請確認）：\n${f.dev!.specNotes.map(x => `- ${x}`).join('\n')}` : ''}${f.dev!.later?.length ? `\n\n這次先做到這裡，之後再用加功能接著做：\n${f.dev!.later.map(x => `- ${x}`).join('\n')}` : ''}\n\n（專案開發局${f.dept}科自動開的 PR）`
    const url = f.dev!.pr || await (c.openPR || openPR)(full, branch, title, body) // 已經開過就只要 push
    const g = c.get(id)!
    g.dev!.pr = url
    c.beat(g, { actor: 'sa', kind: 'visit', target: 'pm' })
    c.save({ ...g, stage: 'pr' })
    c.onPush?.()
  }

  /** 後端重開：正在跑的工作標成卡住，讓局長按「讓他繼續」 */
  function recover() {
    return (f: Flow) => {
      if (!f.dev) return
      for (const t of f.dev.tasks) if (['coding', 'checking', 'queued'].includes(t.status)) {
        const what = t.role === 'qa' ? (t.fixing && t.note?.startsWith('瀏覽器測試') ? '瀏覽器測試' : '寫測試步驟') : t.fixing ? '修改' : t.note?.startsWith('自我檢查') ? '自我檢查' : t.note?.includes('規格') ? '訂規格' : t.note?.includes('驗收') ? '驗收' : '寫程式'
        stuck(f.id, t.id, { ok: false, text: '', turns: 0, error: '做到一半後端重開過' }, what)
      }
    }
  }

  return { start, approveSlices, keepSlices, approveDesign, design, resume, push, finish, kick, receiveReview, fixReview, qaResult, playResult, recover: recover() }
}
