// 團隊角色的位置和走路路線（純資料＋純函式）：團隊坐在科室前排的 4 人玻璃隔間（跟承辦人的隔間一樣），
//   走去找人、下樓到 1F 交流區都從隔間門（南面中間）進出
import { type Leg, type Pt } from '../domain/flow'
import type { Beat, FlowRole } from '../domain/types'

export const POD_W = 7.8, POD_D = 6.6 // 一座隔間的大小（跟承辦人的一樣）
/** 有團隊的科室：前排是團隊隔間——企劃座（PM、SA、設計，之後的 QA）和開發座（資料庫、後端、前端）；承辦人只排後排 */
export const TEAM_POD: Pt = [-2, 3.8]
export const DEV_POD: Pt = [7.4, 3.8]
export const STAFF_ROW_Z = -5.0 // 有團隊時，承辦人隔間的中心 z（後排）
/** 隔間裡 4 個座位的桌子相對位置（跟承辦人一樣：後排兩張、前排兩張），角色坐在桌子 +z 1.05 */
export const DESK_OFF: Pt[] = [[-1.9, -1.7], [1.9, -1.7], [-1.9, 1.5], [1.9, 1.5]]
export const SEAT_SLOT: Record<FlowRole, number> = { pm: 0, sa: 1, design: 2, qa: 3, db: 0, be: 1, fe: 2 }
export const POD_OF: Record<FlowRole, Pt> = { pm: TEAM_POD, sa: TEAM_POD, design: TEAM_POD, qa: TEAM_POD, db: DEV_POD, be: DEV_POD, fe: DEV_POD }
const seatAt = (pod: Pt, k: number): Pt => [pod[0] + DESK_OFF[k][0], pod[1] + DESK_OFF[k][1] + 1.05]
/** 角色坐的位置（面向 -z） */
export const SEAT = Object.fromEntries((Object.keys(SEAT_SLOT) as FlowRole[]).map(r => [r, seatAt(POD_OF[r], SEAT_SLOT[r])])) as Record<FlowRole, Pt>

const AISLE = TEAM_POD[1] + POD_D / 2 + 1.1 // 隔間門外的走道
export const ELEV: Pt = [15, -5.6] // 每層的電梯口
/**
 * 1F：電梯口 → 交流區，在桌子後面站成一排。
 *   預設視角下，x 每 +1 畫面往右 33px、往下 14px；z 每 -1 往右 26px、往上 33px。
 *   z 跟著 x 少 0.43，大家在畫面上就是同一條橫線；x 每人差 1.5（畫面上差 65px，比身體寬），才不會疊在一起
 */
const ROW: FlowRole[] = ['pm', 'sa', 'design', 'db', 'be', 'fe', 'qa']
export const LOBBY_SPOT = Object.fromEntries(ROW.map((r, i) => { const x = -2.3 + i * 1.5; return [r, [x, +(-5.8 - .43 * i * 1.5).toFixed(2)]] })) as Record<FlowRole, Pt>
/** 站在桌子右邊的人要先繞到桌子後面，不然會穿過桌子 */
const TABLE_BACK: Pt = [-1.1, -6.2]
const lobbyPath = (r: FlowRole): Pt[] => [ELEV, [13, -1.3], [-1.2, -1.3], ...(LOBBY_SPOT[r][0] > -.6 ? [TABLE_BACK] : []), LOBBY_SPOT[r]]
/** 1F 佈告欄旁的分類角色（企鵝） */
export const SORTER: Pt = [-2.9, -3.7] // 站在佈告欄左邊（畫面上），右邊會被佈告欄的招牌擋住

/** 起身時椅子往後拉多遠；人站在椅子前面（原本的座位）再走 */
export const CHAIR_BACK = .6
export const chairOut = (r: FlowRole): Pt => [SEAT[r][0], SEAT[r][1] + CHAIR_BACK]
const SLIDE = .5 // 坐著連人帶椅滑動的速度（慢慢退）
/** 起身：連人帶椅往後滑 → 站到椅子前面 */
const getUp = (r: FlowRole): Leg[] => [
  { path: [SEAT[r], chairOut(r)], wait: .2, floor: 'home', speed: SLIDE, chair: 'move' },
  { path: [SEAT[r]], wait: .3, floor: 'home', chair: 'out' },
]
/** 坐下：坐回拉開的椅子 → 連人帶椅往前滑回桌前 */
const sitDown = (r: FlowRole): Leg[] => [
  { path: [chairOut(r)], wait: .3, floor: 'home', chair: 'out' },
  { path: [chairOut(r), SEAT[r]], wait: 0, floor: 'home', speed: SLIDE, chair: 'move' },
]

/** 從座位（椅子前面）橫走到兩張桌子中間的空隙，再走到隔間中間（不穿過桌子、也不撞到拉開的椅子） */
function out(r: FlowRole): Pt[] {
  const s = SEAT[r], pod = POD_OF[r]
  return [s, [pod[0], s[1]], [pod[0], pod[1] + .3]]
}
/** 走到別人座位旁邊（去程的最後一點就是站著講話的地方） */
function route(from: FlowRole, to: FlowRole): Pt[] {
  const a = out(from), pa = POD_OF[from], pb = POD_OF[to]
  // 站在對方桌子旁邊、兩張桌子中間的走道（從隔間中間直直走進去）
  const b: Pt[] = [[pb[0], pb[1] + .3], [pb[0], pb[1] + DESK_OFF[SEAT_SLOT[to]][1] + .3]]
  if (pa === pb && DESK_OFF[SEAT_SLOT[from]][1] === DESK_OFF[SEAT_SLOT[to]][1]) {
    // 同一座同一排：中間沒東西擋，直接斜走到對方桌子旁邊（停在桌子後緣一點，不擦到自己的桌角）
    return [a[0], [b[1][0], b[1][1] + .2]]
  }
  if (pa === pb) return [a[0], a[1], b[1]] // 同一座不同排：橫走到兩張桌子中間的空隙再過去
  return [a[0], a[1], [pa[0], AISLE], [pb[0], AISLE], b[1]] // 跨隔間：走到中線，沿中線出去、走道、沿中線進來（不繞回隔間中間）
}
/** 站在 a 旁邊講完，走去 b 旁邊（從兩排桌子中間的走道走，不穿過桌子） */
function hop(from: Pt, a: FlowRole, b: FlowRole): Pt[] {
  const pa = POD_OF[a], pb = POD_OF[b]
  const sb: Pt = [pb[0], pb[1] + DESK_OFF[SEAT_SLOT[b]][1] + .3]
  if (pa === pb) return [from, sb] // 同一座：沿著中間走道直走
  return [from, [pa[0], AISLE], [pb[0], AISLE], sb] // 站的位置都在隔間中線上：沿中線出去、走道、沿中線進來
}
const toElev = (r: FlowRole): Pt[] => [...out(r), [POD_OF[r][0], AISLE], [14, AISLE], ELEV]

/** 這個 beat 的行程 */
export function legsFor(b: Beat): Leg[] {
  const home = SEAT[b.actor]
  const ts = b.targets?.length ? b.targets : b.target ? [b.target] : []
  if (b.kind === 'visit' && ts.length) {
    // 一趟依序找每一位：起身 → 第一位 → 第二位 → … → 最後一位 → 走回座位坐下
    const legs: Leg[] = [
      ...(b.ask ? [{ path: [home], wait: 1.8, floor: 'home' as const }] : []), // 坐著先冒 ❓ 想一下
      ...getUp(b.actor),
    ]
    let at: Pt | null = null
    ts.forEach((t, i) => {
      const path: Pt[] = at ? hop(at, ts[i - 1], t) : route(b.actor, t)
      legs.push({ path, wait: 4, floor: 'home', talk: true, chair: 'out', face: t })
      at = path[path.length - 1]
    })
    const back = route(b.actor, ts[ts.length - 1]).slice().reverse()
    legs.push({ path: back, wait: 0, floor: 'home', chair: 'out' }, ...sitDown(b.actor))
    return legs
  }
  const p = toElev(b.actor)
  return [
    ...getUp(b.actor),
    { path: p, wait: .4, floor: 'home', chair: 'out' },
    { path: lobbyPath(b.actor), wait: 6, floor: 'lobby', chair: 'out' },
    { path: lobbyPath(b.actor).slice().reverse(), wait: .4, floor: 'lobby', chair: 'out' },
    { path: p.slice().reverse(), wait: 0, floor: 'home', chair: 'out' },
    ...sitDown(b.actor),
  ]
}
