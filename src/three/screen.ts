// 任務牆：把任務清單直接畫在電視螢幕上（CanvasTexture），跟電視是同一塊，不再浮一張標籤
import * as THREE from 'three'

export interface ScreenRow { who: string; title: string; status: string; st: string }
const ST_BG: Record<string, string> = { coding: '#2f6f8f', checking: '#2f6f8f', waiting: '#8a6d2a', done: '#2f6b47', failed: '#8f2b25' }
const PX = 200 // 每 1 單位幾個像素

function fit(c: CanvasRenderingContext2D, s: string, w: number) {
  if (c.measureText(s).width <= w) return s
  while (s && c.measureText(s + '…').width > w) s = s.slice(0, -1)
  return s + '…'
}

/** 畫一塊 w×h 的螢幕；沒有 canvas（測試環境）就回傳單色螢幕 */
export function taskScreen(w: number, h: number, title: string, rows: ScreenRow[], more: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, h)
  const cv = typeof document !== 'undefined' ? document.createElement('canvas') : null
  const c = cv?.getContext('2d')
  if (!cv || !c) return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x24313a }))
  const W = (cv.width = Math.round(w * PX)), H = (cv.height = Math.round(h * PX))
  const F = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif'
  c.fillStyle = '#1b2830'; c.fillRect(0, 0, W, H)
  const pad = 36
  c.textBaseline = 'middle'
  c.fillStyle = '#9fd3e6'; c.font = `700 52px ${F}`; c.fillText(fit(c, title, W - pad * 2), pad, 52)
  c.fillStyle = '#3a4a54'; c.fillRect(pad, 92, W - pad * 2, 3)
  const top = 104, lh = Math.min(62, (H - top - (more ? 46 : 16)) / Math.max(rows.length, 1))
  if (!rows.length) { c.fillStyle = '#7f9aa5'; c.font = `32px ${F}`; c.fillText('SA 分好工作後，任務會列在這裡', pad, top + 60) }
  rows.forEach((r, i) => {
    const y = top + lh * (i + .5)
    c.globalAlpha = r.st === 'done' ? .55 : 1
    c.fillStyle = '#e8f1f4'; c.font = `700 38px ${F}`; c.fillText(r.who, pad, y)
    c.font = `600 30px ${F}`
    const sw = c.measureText(r.status).width + 28, sx = W - pad - sw
    c.fillStyle = ST_BG[r.st] || '#3a4a54'; c.beginPath(); c.roundRect(sx, y - 22, sw, 44, 22); c.fill()
    c.fillStyle = '#e8f1f4'; c.fillText(r.status, sx + 14, y + 1)
    c.font = `36px ${F}`; c.fillText(fit(c, r.title, sx - pad - 160 - 20), pad + 160, y)
    c.globalAlpha = 1
  })
  if (more) { c.fillStyle = '#9fb3bb'; c.font = `26px ${F}`; c.fillText(`還有 ${more} 件`, pad, H - 26) }
  const tex = new THREE.CanvasTexture(cv)
  tex.anisotropy = 4
  const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
  m.userData.own = true // 不是快取共用的材質：清場時要丟
  return new THREE.Mesh(geo, m)
}
