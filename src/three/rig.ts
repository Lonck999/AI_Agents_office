// 渲染器、燈光、正交鏡頭與鏡頭運動（平滑追目標、縮放、旋轉、平移）
import * as THREE from 'three'
import { BD, BW, FH } from './kit'
import type { Build } from './build'

const ISO = new THREE.Vector3(14, 14, 14)
const RAD = ISO.length() * 2
export const PITCH0 = Math.asin(ISO.y / ISO.length())
const UP = new THREE.Vector3(0, 1, 0)
const SPAN = Math.hypot(BW + 8, BD + 8) * .6
export const clampPitch = (p: number) => Math.min(1.45, Math.max(.18, p))

export class Rig {
  readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  readonly scene = new THREE.Scene()
  readonly cam = new THREE.OrthographicCamera(-10, 10, 10, -10, -200, 300)
  readonly world = new THREE.Group()
  private readonly sun = new THREE.DirectionalLight(0xfff1de, .55)
  private readonly off = new THREE.Vector3()

  target = new THREE.Vector3(); targetT = new THREE.Vector3()
  zoom = 1; zoomT = 1; yaw = 0; yawT = 0; pitch = PITCH0
  private snapped = false
  /** 目前顯示的樓層（0 = 整棟）和這次蓋好的牆，fit 時決定哪些牆要藏 */
  curVF = 0
  build: Build | null = null

  constructor(stage: HTMLElement) {
    const { renderer, scene, sun } = this
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap
    stage.appendChild(renderer.domElement)
    scene.add(new THREE.HemisphereLight(0xfffaf2, 0xb9ab96, .62))
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048)
    Object.assign(sun.shadow.camera, { near: 1, far: 90 })
    scene.add(sun)
    const fill = new THREE.DirectionalLight(0xffe9d2, .22); fill.position.set(16, 10, -14); scene.add(fill)
    scene.add(this.world)
  }

  /** 樓越高，太陽和陰影範圍跟著放大 */
  fitSun(top: number) {
    const sp = new THREE.Vector3(-14, 30, 12).multiplyScalar(1 + top * FH / 60)
    this.sun.position.copy(sp)
    const ext = 34 + top * FH * .6, c = this.sun.shadow.camera
    Object.assign(c, { left: -ext, right: ext, top: ext, bottom: -ext, far: sp.length() + 70 })
    c.updateProjectionMatrix()
  }

  /** 決定鏡頭要飛去哪：整棟、某層或某個房間。snap 只有第一次會直接跳過去 */
  focus(room: string, snap = false) {
    const b = this.build!, top = b.top
    if (room === 'all') { this.targetT.set(0, FH * ((top - 1) / 2 + .35), 0); this.zoomT = Math.min(.9, 4 / top) }
    else {
      const z = b.zones[room]
      this.targetT.set(z.c.x, z.c.y + 1.2, z.c.z)
      this.zoomT = SPAN / (Math.max(z.w, z.d) * 1.2)
    }
    if (innerWidth < innerHeight) this.zoomT *= room === 'all' ? 1.12 : /^f\d+$/.test(room) ? 1.45 : 1.3 // 直式手機
    const fm = /^f(\d+)$/.exec(room)
    if (fm && b.plan.floors[+fm[1] - 1]?.t === 'dept') this.zoomT *= 1.7 // 科室樓層桌子多，拉近一點
    this.zoomT = Math.min(4.5, this.zoomT)
    if (snap && !this.snapped) { this.target.copy(this.targetT); this.zoom = this.zoomT; this.snapped = true }
    this.fit()
  }

  fit() {
    const { cam, off } = this, w = innerWidth, h = innerHeight
    this.renderer.setSize(w, h)
    const span = SPAN / this.zoom, asp = w / h
    const halfH = asp < 1 ? span / asp * .62 : span * .62
    const sh = halfH * (Math.min(.3, 130 / h) - 90 / h) // 讓出上方標題列的空間
    cam.left = -halfH * asp; cam.right = halfH * asp; cam.top = halfH + sh; cam.bottom = -halfH + sh
    cam.updateProjectionMatrix()
    const hz = Math.cos(this.pitch) * RAD / Math.SQRT2
    off.set(hz, Math.sin(this.pitch) * RAD, hz).applyAxisAngle(UP, this.yaw)
    cam.position.copy(this.target).add(off); cam.lookAt(this.target)
    // 進到某層時，擋住視線的那幾面牆藏起來
    this.build?.walls.forEach(wl => { wl.g.visible = this.curVF === 0 || wl.f !== this.curVF || wl.n.dot(off) < 0 })
  }

  /** 每幀往目標靠近一點；有動才重算鏡頭 */
  step(instant: boolean) {
    const k = instant ? 1 : .12
    let moved = false
    if (Math.abs(this.yawT - this.yaw) > .0005) { this.yaw += (this.yawT - this.yaw) * (instant ? 1 : .18); moved = true }
    if (this.target.distanceTo(this.targetT) > .01) { this.target.lerp(this.targetT, k); moved = true }
    if (Math.abs(this.zoomT - this.zoom) > .002) { this.zoom += (this.zoomT - this.zoom) * k; moved = true }
    if (moved) this.fit()
  }

  /** 螢幕上拖 dx,dy 像素 → 在地面上平移 */
  panBy(dx: number, dy: number, from: THREE.Vector3) {
    const s = (this.cam.right - this.cam.left) / innerWidth
    const right = new THREE.Vector3(1, 0, -1).normalize().applyAxisAngle(UP, this.yaw)
    const fwd = new THREE.Vector3(1, 0, 1).normalize().applyAxisAngle(UP, this.yaw)
    this.target.copy(from).addScaledVector(right, -dx * s).addScaledVector(fwd, -dy * s / Math.max(.35, Math.sin(this.pitch)))
    this.targetT.copy(this.target)
    this.fit()
  }
  setZoom(z: number) { this.zoomT = this.zoom = Math.min(5, Math.max(.25, z)); this.fit() }
  render() { this.renderer.render(this.scene, this.cam) }
  dispose() { this.renderer.dispose(); this.renderer.domElement.remove() }
}
