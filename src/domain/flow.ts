// 工作流程的共用規則（純函式）：角色名稱、要局長處理的卡片、動畫的時間軸
import type { Beat, ChiefReport, DevStatus, DevTask, Flow, FlowCard, FlowRole } from './types'

export const ROLE_NAME: Record<FlowRole | 'sorter' | 'chief', string> = { sorter: '分類', pm: 'PM', sa: 'SA', design: '設計', db: '資料庫', be: '後端', fe: '前端', qa: '測試', chief: '科長' }
/** 目前只有工作科有 PM、SA（其他科室的團隊之後再定） */
export const TEAM_DEPTS = ['工作']
export const hasTeam = (dept: string | undefined) => !!dept && TEAM_DEPTS.includes(dept)
/** 科室固定的團隊角色（不含科長） */
export const TEAM_ROLES: readonly FlowRole[] = ['pm', 'sa', 'design', 'db', 'be', 'fe', 'qa']
/** 本機版每層固定的 AI 角色數：科長＋團隊 */
/** 科長＋團隊；沒團隊回 0（不顯示「1 位團隊」，那 1 位只是科長） */
export const teamSize = (dept: string) => (hasTeam(dept) ? 1 + TEAM_ROLES.length : 0)

/** 這個科室團隊手上還沒結案的專案（佈告欄關掉的不算） */
export const activeProjects = (flows: Flow[], projects: { id: string; status: string }[], dept: string) =>
  flows.filter(f => f.dept === dept && projects.find(p => p.id === f.id)?.status !== 'closed').length

/** 交流區最上面的卡片：還沒回的在前面（舊的先） */
/** 畫面稿裡 <link rel="stylesheet" href="tokens.css"> 換成內嵌的 <style>（會議室和 Telegram 只拿得到一個檔）；沒有 tokens.css 就原樣 */
export function inlineTokens(html: string, css: string) {
  if (!css) return html
  return html.replace(/<link\b[^>]*href=["']\.?\/?tokens\.css["'][^>]*>/i, () => `<style>\n${css.replace(/<\/style/gi, '<\\/style')}\n</style>`)
}
/** 題目裡附的建議答案：「…（建議：xxx）」取出 xxx；沒有就回空字串 */
export function suggestionOf(text: string) {
  const i = text.lastIndexOf('（建議：')
  return i < 0 ? '' : text.slice(i + 4).replace(/）\s*$/, '').trim()
}
/** 同一輪還沒回的問題（局長要回的，不含副局長接手的）；兩題以上才值得「全部照建議」 */
export function openRound(f: Flow, round: string): FlowCard[] {
  return f.cards.filter(c => c.round === round && c.status === 'open' && c.kind === 'question' && !c.deputy)
}
export function openCards(flows: Flow[]): FlowCard[] {
  return flows.flatMap(f => f.cards.filter(c => c.status === 'open')).sort((a, b) => a.at.localeCompare(b.at))
}
export const doneCards = (flows: Flow[]) => flows.flatMap(f => f.cards.filter(c => c.status !== 'open')).sort((a, b) => (b.answeredAt || b.at).localeCompare(a.answeredAt || a.at))
/** 分類角色頭上要不要冒 ❗：有專案在等分類，而且局長還沒點開看 */
export const sorterAlert = (flows: Flow[]) => flows.some(f => (f.stage === 'sort' || f.stage === 'repo') && !f.sort.seen)
/** 正在等局長處理分類的專案（點企鵝時打開這一個） */
export const sortingFlow = (flows: Flow[]) => flows.find(f => f.stage === 'sort' || f.stage === 'repo' || f.stage === 'creating')

export const STAGE_TEXT: Record<Flow['stage'], string> = {
  sort: '分類中', repo: '等你確認科室和 repo', creating: '建 repo 中', 'pm-ask': 'PM 在問需求', 'sa-plan': 'SA 規劃中',
  'sa-ask': 'SA 有疑問，PM 在問你', review: '架構等你確認', approved: '架構已同意，準備開工', 'no-team': '這個科室還沒有團隊',
  dev: '開發中', 'pr-ask': '寫完了，正在 push 並開 PR', pr: 'PR 已開，交給科長', change: 'PM 在看你的回報', 'change-ask': 'PM 有問題要問你',
}

/** 流程現在的狀態文字；PR 開好之後看科長的報告：合併了就寫已合併，不要一直寫「交給科長」 */
export function stageText(f: Pick<Flow, 'stage' | 'dev'>, reports: Pick<ChiefReport, 'url' | 'state'>[] = []) {
  if (f.stage !== 'pr' || !f.dev?.pr) return STAGE_TEXT[f.stage]
  const r = reports.find(x => x.url === f.dev!.pr)
  if (r?.state === 'merged') return 'PR 已合併，可以回報 bug 或加功能'
  if (r?.state === 'closed') return 'PR 已經不是開啟狀態（合併或關掉了），可以回報 bug 或加功能'
  return STAGE_TEXT[f.stage]
}

// ---------- 動畫時間軸：同一個 beat 不管畫面重蓋幾次，位置都只看「開始後過了幾秒」 ----------
export type Pt = [number, number]
/**
 * 一段行程。speed：這段的速度（預設 SPEED）；chair：椅子在哪——'move' 跟著身體（坐著連人帶椅滑）、
 * 'out' 停在拉開的位置（人站起來了），沒寫就在原位
 */
export interface Leg { path: Pt[]; wait: number; floor: 'home' | 'lobby'; talk?: boolean; speed?: number; chair?: 'move' | 'out'; face?: FlowRole /* 這一段在跟誰講話 */ }
export const SPEED = 1.6 // 每秒幾格
export const BEAT_MAX_AGE = 120e3 // 太舊的 beat（例如重新整理之前的）就不播

const len = (p: Pt[]) => p.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0)
/** 沿著折線走 d 格的位置和面向 */
export function along(p: Pt[], d: number): { x: number; z: number; rot: number } {
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i], L = Math.hypot(bx - ax, bz - az)
    if (d <= L || i === p.length - 1) {
      const t = L ? Math.min(1, Math.max(0, d / L)) : 1
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, rot: Math.atan2(bx - ax, bz - az) }
    }
    d -= L
  }
  return { x: p[0][0], z: p[0][1], rot: 0 }
}
/**
 * 一段行程：每一段先走完 path，再停 wait 秒；回傳現在在第幾段、位置、是不是在走路。
 * 全部走完回傳 null（角色回到座位）。
 */
export function legAt(legs: Leg[], sec: number) {
  let t = sec
  for (let i = 0; i < legs.length; i++) {
    const L = legs[i], v = L.speed || SPEED, walk = len(L.path) / v
    if (t < walk) return { i, leg: L, walking: true, ...along(L.path, t * v) }
    t -= walk
    if (t < L.wait) { const end = along(L.path, len(L.path)); return { i, leg: L, walking: false, ...end } }
    t -= L.wait
  }
  return null
}
export const legsTotal = (legs: Leg[]) => legs.reduce((n, L) => n + len(L.path) / (L.speed || SPEED) + L.wait, 0)
export const beatAge = (b: Beat, now = Date.now()) => now - Date.parse(b.at)

// ---------- 第 2 階段：任務牆、頭上圖示 ----------
export const DEV_STATUS: Record<DevStatus, string> = { todo: '待做', queued: '排隊', coding: '寫程式中', waiting: '等別人', checking: '自我檢查', done: '完成', failed: '卡住了' }
/** 頭上圖示：寫程式中（含自我檢查）⌨️、等別人串接 ⏳、排隊 💤 */
export const DEV_ICON: Partial<Record<DevStatus, string>> = { coding: '⌨️', checking: '⌨️', waiting: '⏳', queued: '💤' }
/** 這個角色現在手上的任務（正在做的優先，其次等待／排隊，再來待做） */
export function currentTask(flows: Flow[], dept: string, role: FlowRole): { flow: Flow; task: DevTask } | null {
  const order: DevStatus[] = ['coding', 'checking', 'waiting', 'queued', 'failed', 'todo']
  for (const st of order) for (const f of flows) {
    if (f.dept !== dept || !f.dev) continue
    const t = f.dev.tasks.find(x => x.role === role && x.status === st)
    if (t) return { flow: f, task: t }
  }
  return null
}
export const roleIcon = (flows: Flow[], dept: string, role: FlowRole) => { const c = currentTask(flows, dept, role); return c ? DEV_ICON[c.task.status] || '' : '' }
/** 任務牆：進行中專案的所有任務（做完的排後面） */
export function wallTasks(flows: Flow[], dept: string) {
  const rank = (s: DevStatus) => (s === 'done' ? 2 : s === 'todo' ? 1 : 0)
  return flows.filter(f => f.dept === dept && f.dev && f.stage !== 'pr').flatMap(f => f.dev!.tasks.map(t => ({ project: f.project, ...t })))
    .sort((a, b) => rank(a.status) - rank(b.status))
}

/** 設計稿 README.md 裡「## 待局長選」那一節的題目（每題一行、編號開頭）；沒有這一節就回空陣列（#14） */
export function designChoices(md: string): string[] {
  const m = md.match(/^##\s*待局長選[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m)
  if (!m) return []
  return m[1].split('\n').map(l => l.trim()).filter(l => /^\d+[.、)）]\s*\S/.test(l)).slice(0, 10).map(l => l.slice(0, 300))
}
