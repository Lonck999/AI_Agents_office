// 倉管的動作：坐在貨架前的櫃台，時不時起身到貨架前隨機看幾格，再回來坐下
//   只看現在幾點決定做到哪裡，所以畫面重蓋、重新整理都接得上
import type * as THREE from 'three'
import { legAt, legsTotal, type Leg, type Pt } from '../domain/flow'

export const PATROL = 36 // 每幾秒巡一次
const TURN = .5 // 椅子轉向側邊／轉回正面
const SPEED = 1.5
/** 位置都相對於貨架中心 [x, z]：櫃台、椅子、貨架前的走道 */
export const COUNTER_Z = 4.5, SEAT_Z = 3.2, AISLE_Z = 1.5, GATE_X = 1.5

/** 一格貨架：第幾欄、第幾排（0 是最上面） */
export interface Stop { col: number; row: number }
export interface KeeperCast {
  body: THREE.Object3D; chair: THREE.Object3D
  x: number; z: number; cols: number; rows: number; width: number
}
type Size = Pick<KeeperCast, 'cols' | 'rows' | 'width'>

/** 同一輪永遠抽到同樣的數字（0～1） */
const rand = (round: number, k: number) => { const s = Math.sin(round % 100000 * 12.9898 + k * 78.233) * 43758.5453; return s - Math.floor(s) }

/** 這一輪要看哪幾格：1～3 格，欄位不重複 */
export function stopsFor(round: number, { cols, rows }: Size): Stop[] {
  const left = Array.from({ length: cols }, (_, i) => i), n = Math.min(cols, 1 + Math.floor(rand(round, 0) * 3))
  return Array.from({ length: n }, (_, i) => ({ col: left.splice(Math.floor(rand(round, i * 3 + 1) * left.length), 1)[0], row: Math.floor(rand(round, i * 3 + 2) * rows) }))
}
const colX = (col: number, s: Size) => (col - (s.cols - 1) / 2) * (s.width / s.cols)

/** 這一輪的行程：從椅子側邊出去 → 一格一格看 → 從最近的那一側回來（不穿過椅子） */
export function patrolLegs(round: number, s: Size): Leg[] {
  const side = (x: number) => x < 0 ? -GATE_X : GATE_X, seat: Pt = [0, SEAT_Z]
  const xs = stopsFor(round, s).map(p => colX(p.col, s)), first = side(xs[0]), last = side(xs[xs.length - 1])
  return [
    { path: [seat], wait: TURN, floor: 'home' },
    ...xs.map((x, i): Leg => ({
      path: i ? [[xs[i - 1], AISLE_Z], [x, AISLE_Z]] : [seat, [first, SEAT_Z], [first, AISLE_Z], [x, AISLE_Z]],
      wait: 2.5 + rand(round, i + 20) * 1.5, floor: 'home', speed: SPEED,
    })),
    { path: [[xs[xs.length - 1], AISLE_Z], [last, AISLE_Z], [last, SEAT_Z], seat], wait: TURN, floor: 'home', speed: SPEED },
  ]
}

const ease = (k: number) => k * k * (3 - 2 * k)
/** 往目標角度轉，走最短的那一邊 */
function turnTo(cur: number, to: number, k: number) {
  const d = Math.atan2(Math.sin(to - cur), Math.cos(to - cur))
  return cur + d * k
}

export function stepKeeper(c: KeeperCast, now: number, t: number) {
  const round = Math.floor(now / 1000 / PATROL), sec = now / 1000 - round * PATROL
  const legs = patrolLegs(round, c), total = legsTotal(legs), p = legAt(legs, sec - (PATROL - total)) // 先坐著，一輪的最後才去巡
  const b = c.body, head = b.userData.head as THREE.Object3D | undefined, tail = b.userData.tail as THREE.Object3D | undefined
  const out = Math.sign(legs[1].path[1][0]) * Math.PI / 2, back = Math.sign(legs[legs.length - 1].path[1][0]) * Math.PI / 2
  const sit = (rot: number, chairRot: number) => {
    b.position.set(c.x, -.1 + Math.sin(t * 1.3) * .03, c.z + SEAT_Z); b.rotation.y = rot; b.rotation.z = 0
    c.chair.rotation.y = chairRot + Math.PI; if (tail) tail.visible = false // 坐著：尾巴藏起來，免得穿過椅背
    head?.rotation.set(0, 0, 0)
  }
  if (sec < PATROL - total || !p) return sit(0, 0)
  const lastLeg = p.i === legs.length - 1
  if (p.i === 0) { const k = ease(Math.min(1, (sec - (PATROL - total)) / TURN)); return sit(out * k, out * k) }
  if (lastLeg && !p.walking) { const k = ease(Math.min(1, 1 - (PATROL - sec) / TURN)); return sit(-back * (1 - k), back * (1 - k)) }
  // 站起來以後
  c.chair.rotation.y = (lastLeg ? back : out) + Math.PI
  if (tail) tail.visible = true
  b.position.set(c.x + p.x, p.walking ? Math.abs(Math.sin(t * 9)) * .08 : 0, c.z + p.z)
  if (p.walking) { b.rotation.y = turnTo(b.rotation.y, p.rot, .2); b.rotation.z = Math.sin(t * 9) * .05; head?.rotation.set(0, 0, 0); return }
  // 面向貨架：先看那一格（高的抬頭、低的低頭，左右掃一下），再低頭記到手上的紙
  const begin = PATROL - total + legsTotal(legs.slice(0, p.i + 1)) - p.leg.wait, k = (sec - begin) / p.leg.wait
  const { row } = stopsFor(round, c)[p.i - 1], tilt = -.35 + .75 * (c.rows > 1 ? row / (c.rows - 1) : .5)
  b.rotation.y = turnTo(b.rotation.y, Math.PI, .2); b.rotation.z = 0
  if (!head) return
  const look = k < .65
  head.rotation.x += ((look ? tilt : .4 + Math.sin(t * 9) * .04) - head.rotation.x) * .15
  head.rotation.y += ((look ? Math.sin(k * 14) * .3 : 0) - head.rotation.y) * .15
}
