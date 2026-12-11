// 團隊角色的位置和走路路線（純資料＋純函式）：PM、SA 坐在科室前排，走去找人、下樓到 1F 交流區
import { type Leg, type Pt } from '../domain/flow'
import type { Beat, FlowRole } from '../domain/types'

/** 科室樓層：座位（角色坐的位置，面向 -z）和桌子位置 */
export const SEAT: Record<FlowRole, Pt> = { pm: [-10, 10.25], sa: [-4, 10.25] }
export const DESK_Z = 9.2
const AISLE = 8.2 // 座位前面的走道
export const ELEV: Pt = [15, -5.6] // 每層的電梯口
/** 1F：電梯口 → 交流區佈告欄前（PM、SA 站的位置錯開） */
export const LOBBY_SPOT: Record<FlowRole, Pt> = { pm: [-2.2, -5.0], sa: [-2.2, -7.3] }
const lobbyPath = (r: FlowRole): Pt[] => [ELEV, [13, -1.3], [-1.2, -1.3], LOBBY_SPOT[r]]
/** 1F 佈告欄旁的分類角色（企鵝） */
export const SORTER: Pt = [-2.5, -9.4]

const SIDE = 1.6 // 從座位旁邊繞出來（不穿過桌子）
const side = (p: Pt): Pt => [p[0] + SIDE, p[1]]

/** 這個 beat 的行程 */
export function legsFor(b: Beat): Leg[] {
  const home = SEAT[b.actor], out = side(home)
  if (b.kind === 'visit' && b.target) {
    const t = SEAT[b.target], stand: Pt = [t[0] + (home[0] < t[0] ? -SIDE : SIDE), t[1]]
    const path: Pt[] = [home, out, [out[0], AISLE], [stand[0], AISLE], stand]
    return [
      ...(b.ask ? [{ path: [home], wait: 1.8, floor: 'home' as const }] : []), // 先冒 ❓ 想一下
      { path, wait: 4, floor: 'home', talk: true },
      { path: path.slice().reverse(), wait: 0, floor: 'home' },
    ]
  }
  const toElev: Pt[] = [home, out, [out[0], AISLE], [14, AISLE], ELEV]
  return [
    { path: toElev, wait: .4, floor: 'home' },
    { path: lobbyPath(b.actor), wait: 6, floor: 'lobby' },
    { path: lobbyPath(b.actor).slice().reverse(), wait: .4, floor: 'lobby' },
    { path: toElev.slice().reverse(), wait: 0, floor: 'home' },
  ]
}
