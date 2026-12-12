// 團隊角色的位置和走路路線（純資料＋純函式）：團隊坐在科室前排的 4 人玻璃隔間（跟承辦人的隔間一樣），
//   走去找人、下樓到 1F 交流區都從隔間門（南面中間）進出
import { type Leg, type Pt } from '../domain/flow'
import type { Beat, FlowRole } from '../domain/types'

export const POD_W = 7.8, POD_D = 6.6 // 一座隔間的大小（跟承辦人的一樣）
/** 有團隊的科室：前排是團隊隔間（企劃座：PM、SA，之後的設計、QA 也坐這），承辦人只排後排 */
export const TEAM_POD: Pt = [-2, 3.8]
export const STAFF_ROW_Z = -5.0 // 有團隊時，承辦人隔間的中心 z（後排）
/** 隔間裡 4 個座位的桌子相對位置（跟承辦人一樣：後排兩張、前排兩張），角色坐在桌子 +z 1.05 */
export const DESK_OFF: Pt[] = [[-1.9, -1.7], [1.9, -1.7], [-1.9, 1.5], [1.9, 1.5]]
export const SEAT_SLOT: Record<FlowRole, number> = { pm: 0, sa: 1 }
const seatAt = (pod: Pt, k: number): Pt => [pod[0] + DESK_OFF[k][0], pod[1] + DESK_OFF[k][1] + 1.05]
/** 角色坐的位置（面向 -z） */
export const SEAT: Record<FlowRole, Pt> = { pm: seatAt(TEAM_POD, SEAT_SLOT.pm), sa: seatAt(TEAM_POD, SEAT_SLOT.sa) }
const POD_OF: Record<FlowRole, Pt> = { pm: TEAM_POD, sa: TEAM_POD }

const AISLE = TEAM_POD[1] + POD_D / 2 + 1.1 // 隔間門外的走道
export const ELEV: Pt = [15, -5.6] // 每層的電梯口
/** 1F：電梯口 → 交流區佈告欄前（PM、SA 站的位置錯開） */
export const LOBBY_SPOT: Record<FlowRole, Pt> = { pm: [-2.2, -5.0], sa: [-2.2, -7.3] }
const lobbyPath = (r: FlowRole): Pt[] => [ELEV, [13, -1.3], [-1.2, -1.3], LOBBY_SPOT[r]]
/** 1F 佈告欄旁的分類角色（企鵝） */
export const SORTER: Pt = [-2.5, -9.4]

/** 從座位走到隔間中間的走道：後排先往後退到兩排中間再橫走，前排直接橫走到中間空隙（不穿過桌子） */
function out(r: FlowRole): Pt[] {
  const s = SEAT[r], pod = POD_OF[r], mid = pod[1] + .3, back = SEAT_SLOT[r] < 2
  return back ? [s, [s[0], mid], [pod[0], mid]] : [s, [pod[0], s[1]], [pod[0], mid]]
}
/** 走到別人座位旁邊（去程的最後一點就是站著講話的地方） */
function route(from: FlowRole, to: FlowRole): Pt[] {
  const a = out(from), b = out(to).slice(1).reverse(), pa = POD_OF[from], pb = POD_OF[to]
  if (SEAT_SLOT[to] < 2) { const [x, z] = b[b.length - 1]; b[b.length - 1] = [x + (pb[0] > x ? 1 : -1), z] } // 後排：站在椅子斜後方，不跟對方疊在一起
  return pa === pb ? [...a, ...b] : [...a, [pa[0], AISLE], [pb[0], AISLE], ...b]
}
const toElev = (r: FlowRole): Pt[] => [...out(r), [POD_OF[r][0], AISLE], [14, AISLE], ELEV]

/** 這個 beat 的行程 */
export function legsFor(b: Beat): Leg[] {
  const home = SEAT[b.actor]
  if (b.kind === 'visit' && b.target) {
    const path = route(b.actor, b.target)
    return [
      ...(b.ask ? [{ path: [home], wait: 1.8, floor: 'home' as const }] : []), // 先冒 ❓ 想一下
      { path, wait: 4, floor: 'home', talk: true },
      { path: path.slice().reverse(), wait: 0, floor: 'home' },
    ]
  }
  const p = toElev(b.actor)
  return [
    { path: p, wait: .4, floor: 'home' },
    { path: lobbyPath(b.actor), wait: 6, floor: 'lobby' },
    { path: lobbyPath(b.actor).slice().reverse(), wait: .4, floor: 'lobby' },
    { path: p.slice().reverse(), wait: 0, floor: 'home' },
  ]
}
