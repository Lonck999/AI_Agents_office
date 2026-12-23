// 團隊角色的每幀動作：照後端記的 beats（誰在什麼時候去找誰）決定位置、頭上的 ❓、兩人中間的 💬
//   位置只看「beat 開始後過了幾秒」，所以畫面重蓋、重新整理都接得上
import * as THREE from 'three'
import { BEAT_MAX_AGE, legAt, legsTotal, type Leg } from '../domain/flow'
import type { Beat, FlowRole } from '../domain/types'
import { typing } from './animate'
import { chairOut, legsFor, SEAT } from './team'

export interface Actor {
  role: FlowRole; dept: string
  home: THREE.Object3D // 在自己樓層的身體
  visitor: THREE.Object3D | null // 下樓到 1F 時的身體（同一隻，另一層）
  homeRot: number; homeY: number
  /** 自己的椅子（起身時拉開、坐下時推回） */
  chair: THREE.Object3D | null
  beats: Beat[]
  /** 頭上的名牌（家裡、1F 各一個；el 由畫面回填，用來換圖示） */
  tags: { el?: HTMLElement | null }[]; alert: boolean
  /** 坐在位子上時頭上的工作圖示（寫程式中 ⌨️、等別人 ⏳、排隊 💤） */
  idle?: string
  /** 兩人中間的 💬 */
  talk: THREE.Object3D; talkTag: { el?: HTMLElement | null }
}

const cache = new WeakMap<Beat, Leg[]>()
const legs = (b: Beat) => { let l = cache.get(b); if (!l) cache.set(b, (l = legsFor(b))); return l }

/** 現在正在播的 beat（最舊的、還沒播完的那個；同一個角色一次只做一件事，前一件做完下一件才開始） */
function current(a: Actor, now: number) {
  let start = -Infinity
  for (const b of a.beats) {
    const at = Math.max(Date.parse(b.at), start), age = now - at
    const total = legsTotal(legs(b)) * 1000
    if (now - Date.parse(b.at) > BEAT_MAX_AGE + total) continue
    if (age < 0) return null
    if (age < total) return { b, sec: age / 1000 }
    start = at + total
  }
  return null
}

const setTail = (o: THREE.Object3D, on: boolean) => { const t = o.userData.tail as THREE.Object3D | undefined; if (t) t.visible = on }
const show = (el: HTMLElement | null | undefined, on: boolean) => { if (el) el.style.display = on ? '' : 'none' }
function setIcon(a: Actor, ic: string) {
  const t = ic || (a.alert ? '❗' : a.idle || '')
  for (const tag of a.tags) {
    const el = tag.el?.querySelector('.ri') as HTMLElement | null
    if (el && el.textContent !== t) { el.textContent = t; el.style.display = t ? '' : 'none' }
  }
}

export function stepActors(list: Actor[], now: number, t: number) {
  for (const a of list) {
    const cur = current(a, now), h = a.home, v = a.visitor
    if (!cur) { // 坐在座位上
      h.visible = true; if (v) v.visible = false
      const [x, z] = SEAT[a.role]
      h.position.set(x, a.homeY + Math.sin(t * 1.5 + x) * .03, z); h.rotation.y = a.homeRot; h.rotation.z = 0
      a.chair?.position.set(x, 0, z)
      setTail(h, false)
      const busy = a.idle === '⌨️' // 寫程式、自我檢查中：伸手敲鍵盤
      typing(h, busy, t, x)
      ;(h.userData.head as THREE.Object3D | undefined)?.rotation.set(busy ? .12 : 0, 0, 0) // 低頭看螢幕
      setIcon(a, ''); show(a.talkTag.el, false); continue
    }
    const p = legAt(legs(cur.b), cur.sec)
    if (!p) continue
    const inLobby = p.leg.floor === 'lobby'
    h.visible = !inLobby; if (v) v.visible = inLobby
    const body = inLobby && v ? v : h
    typing(h, false, t); if (v) typing(v, false, t) // 起身走動時把手收起來
    // 椅子：坐著滑動時跟著身體、站起來後停在拉開的位置、其他時候在原位
    const [sx, sz] = SEAT[a.role], [ox, oz] = chairOut(a.role)
    if (p.leg.chair === 'move') a.chair?.position.set(p.x, 0, p.z)
    else if (p.leg.chair === 'out') a.chair?.position.set(ox, 0, oz)
    else a.chair?.position.set(sx, 0, sz)
    const sitting = p.leg.chair === 'move' || (p.leg.floor === 'home' && p.leg.path.length === 1) // 坐著滑、起身／坐下的那一下
    const walking = p.walking && !sitting
    // 坐在椅子上（滑動、想問題、坐回拉開的椅子）就藏尾巴；站起來在椅子前面或走路時才看得到
    const onChair = p.leg.chair === 'move' || (p.leg.path.length === 1 && p.leg.floor === 'home' && (!p.leg.chair || p.z !== sz))
    setTail(body, !onChair)
    body.position.set(p.x, a.homeY + (walking ? Math.abs(Math.sin(t * 9)) * .08 : 0), p.z)
    if (walking) { body.rotation.y = p.rot; body.rotation.z = Math.sin(t * 9) * .05 }
    else if (sitting) { body.rotation.y = a.homeRot; body.rotation.z = 0 }
    const face = p.leg.face || cur.b.target // 這一段在跟誰講話（一趟找好幾位時每段不同）
    if (!walking && !sitting) { body.rotation.z = 0; if (p.leg.talk && face) body.rotation.y = Math.atan2(SEAT[face][0] - p.x, SEAT[face][1] - p.z) }
    // 圖示：想問題時 ❓、到交流區 ❗、講話時兩人中間 💬
    const asking = cur.b.ask && p.i === 0 && !p.walking && p.leg.path.length === 1
    const talking = !!p.leg.talk && !p.walking
    setIcon(a, asking || (cur.b.ask && p.walking && p.leg.talk) ? '❓' : inLobby && !p.walking ? '❗' : '')
    show(a.talkTag.el, talking)
    if (talking && face) {
      const [tx, tz] = SEAT[face]
      a.talk.position.set((p.x + tx) / 2, 2.7, (p.z + tz) / 2)
    }
  }
}
