// 每幀的小動作：上下晃、跑步機、忙碌中打字、等太久舉手揮
import type * as THREE from 'three'
import { LATE } from '../domain/rules'
import type { Bunny } from './models'
import type { Obj, Walk } from './build'

export function animate(objs: Obj[], t: number, curVF: number) {
  for (const o of objs) {
    if (curVF !== 0 && o.f !== curVF) continue
    const b = o.b, ud = b.userData as Partial<Bunny['userData']>
    const y0 = ud.y0 ??= b.position.y
    if (o.walk) { wander(b, o.walk, t, o.phase); continue }
    if (o.tea || o.deco === 'bob') { b.position.y = y0 + Math.sin(t * 1.3 + o.phase) * .03; continue }
    if (o.deco === 'jog') { b.position.y = y0 + Math.abs(Math.sin(t * 7)) * .16; b.rotation.z = Math.sin(t * 7) * .06; continue }
    if (!o.a) continue
    if (o.a.status === 'running') { b.position.y = y0 + Math.abs(Math.sin(t * 8 + o.phase)) * .06; ud.head!.rotation.x = Math.sin(t * 8) * .05 }
    else { b.position.y = y0 + Math.sin(t * 1.5 + o.phase) * .04; b.rotation.z = Math.sin(t * 1.2 + o.phase) * .04 }
    if (ud.arm?.visible) { const sp = (o.h || 0) >= LATE ? 7 : 3.5; ud.arm.rotation.z = -.35 + Math.sin(t * sp + o.phase) * .35 }
  }
}

const SPEED = 1.1 // 每秒走幾格
/** 閒晃：停一下 → 挑一個相鄰的點走過去（盡量不走回頭路）→ 回到座位就坐久一點 */
function wander(b: THREE.Object3D, w: Walk, t: number, phase: number) {
  const dt = w.last < 0 ? 0 : Math.min(.1, t - w.last); w.last = t
  const p = b.position
  if (w.wait > 0) {
    w.wait -= dt
    const home = w.at === 0
    p.y += ((home ? w.homeY : 0) + Math.sin(t * 1.3 + phase) * .03 - p.y) * .15
    if (home) b.rotation.y = turn(b.rotation.y, w.homeRot, dt)
    if (w.wait <= 0) {
      const opts = w.nb[w.at].filter(n => n !== w.prev)
      const pick = (opts.length ? opts : w.nb[w.at])
      w.to = pick[Math.floor(Math.random() * pick.length)] ?? w.at
    }
    return
  }
  const [tx, tz] = w.pts[w.to], dx = tx - p.x, dz = tz - p.z, dist = Math.hypot(dx, dz)
  if (dist < .05) {
    w.prev = w.at; w.at = w.to
    w.wait = w.at === 0 ? 8 + Math.random() * 10 : 1.5 + Math.random() * 3.5
    return
  }
  const s = Math.min(dist, SPEED * dt)
  p.x += dx / dist * s; p.z += dz / dist * s
  p.y += (Math.abs(Math.sin(t * 9)) * .08 - p.y) * .5 // 走路一蹦一蹦
  b.rotation.y = turn(b.rotation.y, Math.atan2(dx, dz), dt)
  b.rotation.z = Math.sin(t * 9) * .05
}
/** 往目標角度轉，走最短的那一邊 */
function turn(cur: number, to: number, dt: number) {
  let d = to - cur
  d = ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI
  return cur + d * Math.min(1, dt * 8)
}
