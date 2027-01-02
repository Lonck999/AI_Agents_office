// 廚師的動作：站在料理檯後面寫食譜，時不時轉身到爐台攪湯、嚐一口，再回來寫
//   只看現在幾點決定做到哪裡，所以畫面重蓋、重新整理都接得上
import type * as THREE from 'three'
import { legAt, legsTotal, type Leg, type Pt } from '../domain/flow'

export const ROUND = 30 // 每幾秒回爐台一次
/** 位置都相對於廚房中心 [x, z]：料理檯、站的地方、爐台前、爐子在哪 */
export const BOOK_Z = 4.3, STAND_Z = 3.0, STOVE_Z = 1.5, STOVE_X = 1
const STIR = 5, TASTE = 2.2 // 攪幾秒、嚐幾秒
const stand: Pt = [0, STAND_Z], stove: Pt = [STOVE_X, STOVE_Z]
export const COOK_LEGS: Leg[] = [
  { path: [stand, stove], wait: STIR + TASTE, floor: 'home', speed: 1.5 },
  { path: [stove, stand], wait: 0, floor: 'home', speed: 1.5 },
]
const TOTAL = legsTotal(COOK_LEGS)
export interface CookCast { body: THREE.Object3D; ladle: THREE.Object3D; x: number; z: number }

/** 第幾秒在做什麼；k 是這個動作做到幾成 */
export function cookAt(sec: number): { act: 'write' | 'walk' | 'stir' | 'taste'; x: number; z: number; rot: number; k: number } {
  const t = sec - (ROUND - TOTAL), p = t < 0 ? null : legAt(COOK_LEGS, t) // 先寫食譜，一輪的最後才去爐台
  if (!p) return { act: 'write', x: 0, z: STAND_Z, rot: 0, k: Math.max(0, sec / (ROUND - TOTAL)) }
  if (p.walking) return { act: 'walk', x: p.x, z: p.z, rot: p.rot, k: 0 }
  const s = t - (legsTotal(COOK_LEGS.slice(0, 1)) - (STIR + TASTE))
  return { act: s < STIR ? 'stir' : 'taste', x: p.x, z: p.z, rot: Math.PI, k: s < STIR ? s / STIR : (s - STIR) / TASTE }
}

/** 往目標角度轉，走最短的那一邊 */
const turnTo = (cur: number, to: number, k: number) => cur + Math.atan2(Math.sin(to - cur), Math.cos(to - cur)) * k

export function stepCook(c: CookCast, now: number, t: number) {
  const p = cookAt((now / 1000) % ROUND), b = c.body, head = b.userData.head as THREE.Object3D | undefined, paws = b.userData.paws as THREE.Object3D | undefined
  const walk = p.act === 'walk', stir = p.act === 'stir'
  b.position.set(c.x + p.x, walk ? Math.abs(Math.sin(t * 9)) * .08 : 0, c.z + p.z)
  b.rotation.y = turnTo(b.rotation.y, p.rot, .2); b.rotation.z = walk ? Math.sin(t * 9) * .05 : 0
  c.ladle.rotation.y = stir ? p.k * Math.PI * 2 * 4 : 0 // 攪 4 圈，停下來剛好轉回原位
  if (paws) { paws.visible = !walk; paws.rotation.y = stir ? Math.sin(p.k * Math.PI * 8) * .14 : 0; paws.position.y = p.act === 'write' ? Math.sin(t * 7) * .02 : p.act === 'taste' ? Math.sin(p.k * Math.PI) * .3 : 0 }
  if (!head) return
  // 寫字低頭、攪湯看鍋子、嚐味道先抬頭再點兩下
  const tilt = p.act === 'write' ? .22 + Math.sin(t * 1.3) * .04 : stir ? .25 : p.act === 'taste' ? (p.k < .5 ? -.25 : .12 + Math.sin(p.k * Math.PI * 8) * .15) : 0
  head.rotation.x += (tilt - head.rotation.x) * .15
}
