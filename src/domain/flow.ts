// 工作流程的共用規則（純函式）：角色名稱、要局長處理的卡片、動畫的時間軸
import type { Beat, Flow, FlowCard, FlowRole } from './types'

export const ROLE_NAME: Record<FlowRole | 'sorter' | 'chief', string> = { sorter: '分類', pm: 'PM', sa: 'SA', chief: '科長' }
/** 目前只有工作科有 PM、SA（其他科室的團隊之後再定） */
export const TEAM_DEPTS = ['工作']
export const hasTeam = (dept: string | undefined) => !!dept && TEAM_DEPTS.includes(dept)
/** 科室固定的團隊角色（不含科長） */
export const TEAM_ROLES = ['pm', 'sa'] as const
/** 本機版每層固定的 AI 角色數：科長＋團隊 */
export const teamSize = (dept: string) => 1 + (hasTeam(dept) ? TEAM_ROLES.length : 0)

/** 交流區最上面的卡片：還沒回的在前面（舊的先） */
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
  'sa-ask': 'SA 有疑問，PM 在問你', review: '架構等你確認', approved: '架構已同意（等第 2 階段）', 'no-team': '這個科室還沒有團隊',
}

// ---------- 動畫時間軸：同一個 beat 不管畫面重蓋幾次，位置都只看「開始後過了幾秒」 ----------
export type Pt = [number, number]
/**
 * 一段行程。speed：這段的速度（預設 SPEED）；chair：椅子在哪——'move' 跟著身體（坐著連人帶椅滑）、
 * 'out' 停在拉開的位置（人站起來了），沒寫就在原位
 */
export interface Leg { path: Pt[]; wait: number; floor: 'home' | 'lobby'; talk?: boolean; speed?: number; chair?: 'move' | 'out' }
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
