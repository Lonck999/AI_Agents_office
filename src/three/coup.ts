// 副局長「暫代局長職務」的小劇場：拿球棍進局長室 → 敲暈局長（蚊香眼＋頭上轉星星）→ 拖到床上蓋被子睡覺 → 坐上局長的位子。
// 整段照時間軸算位置（不記中間狀態），資料變動整棟重蓋時，新蓋的局長、副局長會接著演下去。
import * as THREE from 'three'
import type { Bunny } from './models'
import { mat, put, rbox, cyl } from './kit'
import { typing } from './animate'

type XZ = [number, number]
/** idle：還沒開始；run：演到一半；acting：局長睡著、副局長坐在局長位子上 */
const st = { phase: 'idle' as 'idle' | 'run' | 'acting', t0: 0, bonked: false, reset: false }
export const coupPhase = () => st.phase
export function startCoup() { if (st.phase === 'idle') { st.phase = 'run'; st.t0 = performance.now(); st.bonked = false } }
export function endCoup() { if (st.phase !== 'idle') { st.phase = 'idle'; st.reset = true } }
/** 打開畫面時已經在代理：不重演，直接是局長睡著、副局長坐在局長位子上 */
export function actCoup() { if (st.phase === 'idle') st.phase = 'acting' }

/** 這次蓋好的演員和道具（座標都是 2F 樓層 group 裡的） */
export interface CoupCast {
  g: THREE.Group; ceo: Bunny; dep: Bunny
  ceoSeat: XZ; ceoY: number; depSeat: XZ; depY: number; depRot: number
  bat: THREE.Object3D; blanket: THREE.Object3D
  dizzy: THREE.Object3D; sleepy: THREE.Object3D; stars: THREE.Group; zzz: THREE.Sprite
  /** 局長躺在床上時，腳的位置（頭朝 -x）和高度 */
  bedFeet: XZ; bedY: number
}

const SPEED = 2.2
// 路線：副局長座位 → 繞過自己的桌子 → 局長室門口 → 進門 → 局長座位旁
const GO: XZ[] = [[-3.6, -10.45], [-5.3, -10.4], [-5.3, -6], [-7.4, -6], [-9.3, -7], [-9.3, -10.3], [-10.6, -10.2]]
// 拖人：從局長座位往東出來、往南繞過辦公桌、往西到床尾（局長跟在副局長後面）
const DRAG: XZ[] = [[-12, -10.1], [-9.3, -10.25], [-9.3, -6.6], [-15.2, -6.6]]
const TOW = 2.7 // 局長（腳）落後副局長多遠
// 回局長位子坐下
const BACK: XZ[] = [[-15.2, -6.6], [-9.3, -6.6], [-9.3, -10.3], [-12, -10.3]]

const len = (p: XZ[]) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0)
function at(p: XZ[], d: number): { x: number; z: number; h: number } {
  d = Math.max(0, d)
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i], L = Math.hypot(bx - ax, bz - az)
    if (d <= L || i === p.length - 1) { const k = L ? Math.min(1, d / L) : 0; return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, h: Math.atan2(bx - ax, bz - az) } }
    d -= L
  }
  return { x: p[0][0], z: p[0][1], h: 0 }
}

// 時間軸（秒）
const T_UP = .8, T_GO = len(GO) / SPEED, T_SWING = .9, T_DAZE = 2.2, T_GRAB = .6, T_DRAG = (len(DRAG) - TOW) / (SPEED * .7), T_TUCK = .8, T_BACK = len(BACK) / SPEED
const S1 = T_UP, S2 = S1 + T_GO, S3 = S2 + T_SWING, S4 = S3 + T_DAZE, S5 = S4 + T_GRAB, S6 = S5 + T_DRAG, S7 = S6 + T_TUCK, END = S7 + T_BACK
const HIT = S2 + .62 // 球棍敲下去的那一刻

const v = new THREE.Vector3()
/** 每幀：照時間擺好兩位演員。play 用來在敲下去時出音效 */
export function stepCoup(c: CoupCast | null, t: number, play: (s: string) => void) {
  if (!c) return
  const { ceo, dep } = c
  ceo.rotation.order = 'YXZ'
  const idle = st.phase === 'idle'
  const s = idle ? -1 : st.phase === 'acting' ? END + 1 : (performance.now() - st.t0) / 1000
  if (st.phase === 'run' && s >= END) st.phase = 'acting'
  if (!st.bonked && s >= HIT && s < S4) { st.bonked = true; play('big') }

  const sleeping = s >= S6, dazed = s >= HIT
  c.bat.visible = s >= 0 && s < S5
  c.blanket.visible = sleeping
  c.dizzy.visible = dazed && !sleeping
  c.sleepy.visible = sleeping
  c.stars.visible = dazed && !sleeping
  c.zzz.visible = sleeping
  if (dep.userData.tail) dep.userData.tail.visible = s >= 0 && s < END
  if (idle) {
    if (st.reset) { // 叫醒局長：兩位都回自己的位子
      st.reset = false
      dep.position.set(c.depSeat[0], c.depY, c.depSeat[1]); dep.rotation.set(0, c.depRot, 0); dep.userData.arm.visible = false
      ceo.position.set(c.ceoSeat[0], c.ceoY, c.ceoSeat[1]); ceo.rotation.set(0, 0, 0)
    }
    return
  }
  typing(dep, st.phase === 'acting', t, 1)

  // ---- 副局長 ----
  const arm = dep.userData.arm
  arm.visible = s < S5
  arm.rotation.set(0, 0, 0)
  const hop = (k: number) => Math.abs(Math.sin(k * 9)) * .08
  if (s < S1) { // 站起來、掏出球棍
    const k = s / T_UP
    dep.position.set(c.depSeat[0], c.depY + k * .1, c.depSeat[1]); dep.rotation.y = c.depRot
    arm.rotation.z = -k * .4
  } else if (s < S2) { // 走進局長室
    const p = at(GO, (s - S1) * SPEED)
    dep.position.set(p.x, hop(t), p.z); dep.rotation.y = p.h; arm.rotation.z = -.4
  } else if (s < S3) { // 舉高、敲下去
    const p = GO[GO.length - 1]; dep.position.set(p[0], 0, p[1]); dep.rotation.y = -Math.PI / 2
    const k = (s - S2) / T_SWING
    arm.rotation.x = k < .5 ? -k * 2 * .9 : -.9 + Math.min(1, (k - .5) / .19) * 2.25
  } else if (s < S5) { // 等局長暈一下，收起球棍，走到局長頭那邊準備拖
    const p = GO[GO.length - 1]; dep.position.set(p[0], 0, p[1]); dep.rotation.y = -Math.PI / 2
    arm.rotation.x = s < S4 ? 1.35 : 1.35 * (1 - (s - S4) / T_GRAB)
    if (s >= S4) { const k = (s - S4) / T_GRAB, q = at(DRAG, TOW); dep.position.set(p[0] + (q.x - p[0]) * k, 0, p[1] + (q.z - p[1]) * k); dep.rotation.y = -Math.PI / 2 + k * Math.PI }
  } else if (s < S6) { // 拖著局長走
    const d = TOW + (s - S5) * SPEED * .7, p = at(DRAG, d)
    dep.position.set(p.x, hop(t * .7), p.z); dep.rotation.y = p.h + Math.PI // 倒退著拖
  } else if (s < S7) { // 幫局長蓋被子
    const p = DRAG[DRAG.length - 1]; dep.position.set(p[0], 0, p[1]); dep.rotation.y = Math.PI
  } else if (s < END) { // 坐上局長的位子
    const p = at(BACK, (s - S7) * SPEED); dep.position.set(p.x, hop(t), p.z); dep.rotation.y = p.h
  } else {
    dep.position.set(c.ceoSeat[0], c.ceoY, c.ceoSeat[1]); dep.rotation.y = 0
  }

  // ---- 局長 ----
  ceo.rotation.set(0, 0, 0)
  if (s < HIT) {
    ceo.position.set(c.ceoSeat[0], c.ceoY, c.ceoSeat[1])
  } else if (s < S5) { // 暈頭轉向地晃
    ceo.position.set(c.ceoSeat[0], c.ceoY, c.ceoSeat[1])
    const k = Math.min(1, (s - HIT) / .3)
    ceo.rotation.z = Math.sin(t * 5) * .18 * k; ceo.rotation.x = -.1 * k
    if (s >= S4) { const g = (s - S4) / T_GRAB; ceo.position.y = c.ceoY + g * .3; ceo.rotation.x = -.1 - g * (Math.PI / 2 - .1) }
  } else if (s < S6) { // 仰躺著被拖，頭朝副局長
    const d = (s - S5) * SPEED * .7, p = at(DRAG, d), q = dep.position
    ceo.position.set(p.x, .45, p.z)
    ceo.rotation.y = Math.atan2(q.x - p.x, q.z - p.z) + Math.PI; ceo.rotation.x = -Math.PI / 2
    ceo.rotation.z = Math.sin(t * 6) * .05
  } else { // 躺在床上
    ceo.position.set(c.bedFeet[0], c.bedY, c.bedFeet[1])
    ceo.rotation.y = 0; ceo.rotation.x = -Math.PI / 2 // 頭朝北牆
  }

  // 頭上的星星、Zzz 跟著頭
  ceo.userData.head.getWorldPosition(v); c.g.worldToLocal(v)
  if (c.stars.visible) { c.stars.position.set(v.x, v.y + .75, v.z); c.stars.rotation.y = t * 3 }
  if (c.zzz.visible) { const k = (t * .6) % 1; c.zzz.position.set(v.x + .3 + k * .4, v.y + .9 + k * .9, v.z); c.zzz.material.opacity = 1 - k }
}

// ---------- 道具 ----------
function canvasMat(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  draw(cv.getContext('2d')!)
  const tex = new THREE.CanvasTexture(cv);
  return tex
}
let cache: { spiral: THREE.Material; mouth: THREE.Material; closed: THREE.Material; star: THREE.SpriteMaterial; z: THREE.SpriteMaterial } | null = null
function mats(fur: string) {
  if (cache) return cache
  const flat = (tex: THREE.Texture) => new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  const spiral = flat(canvasMat(128, 128, x => {
    x.fillStyle = fur; x.beginPath(); x.arc(64, 64, 62, 0, Math.PI * 2); x.fill()
    x.strokeStyle = '#2f2a24'; x.lineWidth = 9; x.lineCap = 'round'; x.beginPath()
    for (let a = 0; a < Math.PI * 6; a += .1) { const r = 4 + a * 2.9; x.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r) }
    x.stroke()
  }))
  const mouth = flat(canvasMat(128, 48, x => {
    x.strokeStyle = '#2f2a24'; x.lineWidth = 7; x.lineCap = 'round'; x.beginPath()
    for (let i = 0; i <= 40; i++) { const px = 10 + i * 2.7; x.lineTo(px, 24 + Math.sin(i / 40 * Math.PI * 4) * 9) }
    x.stroke()
  }))
  const closed = flat(canvasMat(128, 64, x => {
    x.fillStyle = fur; x.fillRect(0, 0, 128, 64)
    x.strokeStyle = '#2f2a24'; x.lineWidth = 9; x.lineCap = 'round'; x.beginPath(); x.arc(64, 14, 40, Math.PI * .2, Math.PI * .8); x.stroke()
  }))
  const star = new THREE.SpriteMaterial({ map: canvasMat(64, 64, x => { x.fillStyle = '#f5c518'; x.font = 'bold 56px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('★', 32, 34) }), depthWrite: false })
  const z = new THREE.SpriteMaterial({ map: canvasMat(64, 64, x => { x.fillStyle = '#5b6b8a'; x.font = 'bold 52px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('Z', 32, 34) }), transparent: true, depthWrite: false })
  return (cache = { spiral, mouth, closed, star, z })
}

/** 床：頭靠北牆（-z）。回傳被子和局長躺上去的位置（腳的位置，頭朝 -z） */
export function makeBed(g: THREE.Group, x: number, z: number) {
  const L = 3.2, W = 2.2, bg = new THREE.Group()
  bg.position.set(x, 0, z); bg.rotation.y = -Math.PI / 2; g.add(bg) // 床的本地 -x（床頭）轉成 -z
  put(bg, rbox(L, .5, W, mat(0x7a5a43, .6)), 0, .3, 0) // 床架
  put(bg, rbox(L - .1, .3, W - .1, mat(0xf4f0e8, .8)), 0, .7, 0) // 床墊
  put(bg, rbox(.2, 1.6, W + .1, mat(0x6b4e36, .6)), -L / 2 - .05, .8, 0) // 床頭板
  put(bg, rbox(.9, .22, 1.3, mat(0xffffff, .8)), -L / 2 + .65, .95, 0) // 枕頭
  const blanket = put(bg, rbox(1.9, .9, W - .05, mat(0x9ec0dd, .85)), .4, 1.3, 0)
  blanket.visible = false
  return { blanket, feet: [x, z + L / 2 - .25] as XZ, y: 1.33 }
}

/** 掛上球棍、蚊香眼、睡臉、星星、Zzz */
export function dressCast(g: THREE.Group, ceo: Bunny, dep: Bunny, fur = '#fbf8f2') {
  const m = mats(fur)
  const bat = new THREE.Group()
  put(bat, cyl(.07, .05, .4, 8, mat(0x2f2a24, .5)), 0, .75, 0) // 握把
  put(bat, cyl(.15, .08, 1.1, 10, mat(0xc89a5b, .5)), 0, 1.45, 0)
  bat.visible = false; dep.userData.arm.add(bat)

  const dizzy = new THREE.Group()
  ;[-.24, .24].forEach(x => put(dizzy, new THREE.Mesh(new THREE.PlaneGeometry(.3, .3), m.spiral), x, 2.17, .5))
  put(dizzy, new THREE.Mesh(new THREE.PlaneGeometry(.32, .12), m.mouth), 0, 1.84, .545)
  dizzy.visible = false; ceo.add(dizzy)
  const sleepy = new THREE.Group()
  ;[-.24, .24].forEach(x => put(sleepy, new THREE.Mesh(new THREE.PlaneGeometry(.26, .13), m.closed), x, 2.17, .5))
  sleepy.visible = false; ceo.add(sleepy)

  const stars = new THREE.Group()
  for (let i = 0; i < 4; i++) { const sp = new THREE.Sprite(m.star); const a = i / 4 * Math.PI * 2; sp.position.set(Math.cos(a) * .55, Math.sin(a * 2) * .06, Math.sin(a) * .55); sp.scale.setScalar(.34); stars.add(sp) }
  stars.visible = false; g.add(stars)
  const zzz = new THREE.Sprite(m.z); zzz.scale.setScalar(.5); zzz.visible = false; g.add(zzz)
  return { bat, dizzy, sleepy, stars, zzz }
}
