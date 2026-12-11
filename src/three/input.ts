// 指標操作：拖曳旋轉、右鍵/Shift 平移、雙指縮放旋轉、滾輪縮放、雙擊回正、點擊
import * as THREE from 'three'
import { PITCH0, clampPitch, type Rig } from './rig'

interface Drag { x: number; y: number; moved: number; tx: THREE.Vector3; pan: boolean; y0: number; p0: number }
interface Pinch { d: number; z: number; ang: number; y0: number; mx: number; my: number; tx: THREE.Vector3 }

/** onTap 拿到點擊位置的標準化座標（-1~1）；回傳解除綁定的函式 */
export function bindInput(stage: HTMLElement, rig: Rig, onTap: (ndc: THREE.Vector2) => void, onReset: () => void) {
  let drag: Drag | null = null, pinch: Pinch | null = null
  const pts = new Map<number, { x: number; y: number }>()

  const down = (e: PointerEvent) => {
    stage.setPointerCapture(e.pointerId)
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, moved: 0, tx: rig.target.clone(), pan: e.button === 2 || e.shiftKey, y0: rig.yawT, p0: rig.pitch }
    if (pts.size === 2) {
      const [a, b] = [...pts.values()]
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: rig.zoom, ang: Math.atan2(b.y - a.y, b.x - a.x), y0: rig.yawT, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, tx: rig.target.clone() }
    }
  }
  const move = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()]
      rig.setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)
      rig.yawT = rig.yaw = pinch.y0 - (Math.atan2(b.y - a.y, b.x - a.x) - pinch.ang)
      rig.panBy((a.x + b.x) / 2 - pinch.mx, (a.y + b.y) / 2 - pinch.my, pinch.tx)
      if (drag) drag.moved = 99
      return
    }
    if (!drag) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    drag.moved = Math.max(drag.moved, Math.hypot(dx, dy))
    if (drag.moved < 4) return
    document.body.classList.add('dragging')
    if (drag.pan) { rig.panBy(dx, dy, drag.tx); return }
    rig.yawT = rig.yaw = drag.y0 - dx * .008
    rig.pitch = clampPitch(drag.p0 + dy * .006)
    rig.fit()
  }
  const up = (e: PointerEvent) => {
    pts.delete(e.pointerId)
    if (!pts.size) document.body.classList.remove('dragging')
    if (pts.size < 2) pinch = null
    if (drag && drag.moved < 6 && pts.size === 0) onTap(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1))
    if (pts.size === 0) drag = null
  }
  const menu = (e: Event) => e.preventDefault()
  const dbl = () => { rig.yawT = Math.round(rig.yaw / (Math.PI / 2)) * (Math.PI / 2); rig.pitch = PITCH0; onReset() }
  const wheel = (e: WheelEvent) => { e.preventDefault(); rig.setZoom(rig.zoom * (e.deltaY < 0 ? 1.1 : .9)) }

  stage.addEventListener('pointerdown', down)
  stage.addEventListener('pointermove', move)
  stage.addEventListener('pointerup', up)
  stage.addEventListener('contextmenu', menu)
  stage.addEventListener('dblclick', dbl)
  stage.addEventListener('wheel', wheel, { passive: false })
  return () => {
    stage.removeEventListener('pointerdown', down)
    stage.removeEventListener('pointermove', move)
    stage.removeEventListener('pointerup', up)
    stage.removeEventListener('contextmenu', menu)
    stage.removeEventListener('dblclick', dbl)
    stage.removeEventListener('wheel', wheel)
  }
}
