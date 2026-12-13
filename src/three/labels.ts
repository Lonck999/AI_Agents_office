// 浮動標籤：引擎決定「哪些標籤、跟著哪個 3D 物件」，Vue（LabelLayer）負責畫，
// 位置每幀由引擎直接寫 transform（不經過 Vue 的響應式，才不會卡）
import * as THREE from 'three'
import { markRaw } from 'vue'
import type { LabelVM, Wait } from '../bridge'
import { LATE, SOFT, waitLabel } from '../domain/rules'
import type { DoorState } from '../domain/types'
import type { Build, Obj } from './build'
import { hex } from './kit'

export interface Placed { vm: LabelVM; anchor: THREE.Object3D; dy: number }

export interface LabelActions {
  go(room: string): void
  openItem(o: Obj): void
  openLounge(): void
  openGate(): void
  lockNow(): void
}

const KIND_TAG: Record<string, string> = { chat: '對話', code: '</>', codex: 'CX', chatgpt: 'AI' }
const DOOR_TEXT: Record<DoorState, string> = { loading: '門禁載入中⋯', unset: '未設密碼・點這裡設定', open: '門開著・點這裡鎖門', locked: '已上鎖・刷卡進入' }
const DOOR_ARIA: Record<DoorState, string> = { loading: '門禁載入中', unset: '還沒設門禁密碼，點這裡設定', open: '門開著，點這裡鎖上局長室', locked: '已上鎖，輸入密碼進入局長室' }
const waitVM = (h: number, prefix: string): Wait | null => h >= SOFT ? { text: prefix + waitLabel(h), soft: h < LATE } : null

/** 只產生目前這層看得到的標籤 */
export function buildLabels(b: Build, room: string, vf: number, act: LabelActions): Placed[] {
  const { S } = b, out: Placed[] = []
  const add = (vm: LabelVM, anchor: THREE.Object3D, dy: number) => out.push({ vm: markRaw(vm), anchor, dy })

  // 承辦人：別人的案件或沒開門時只顯示小圖示，不露標題
  b.objs.forEach(o => {
    if (!o.a || !o.m || o.f !== vf || (room !== o.room && room !== 'f' + o.f)) return
    const a = o.a, canSee = !!(o.m.key === S.myKey && S.isUnlocked && a.title)
    const here = room === o.room || room === 'f' + o.f, full = here && canSee
    add({
      key: 'o:' + a.id, type: 'desk', act: () => act.openItem(o),
      aria: S.memberName(o.m) + '的承辦人' + (canSee ? '：' + a.title : ''), mini: !full,
      ic: a.kind === 'chatgpt' ? 'codex' : a.kind, icText: KIND_TAG[a.kind] || '對話', status: a.status || 'pending',
      wait: waitVM(o.h || 0, full ? '等 ' : ''), lock: !canSee && here, title: full ? a.title! : null,
    }, o.b, 3.3)
  })

  b.signs.forEach((s, i) => {
    if (s.f !== vf || !s.o) return
    add({
      key: 's:' + i + ':' + (s.go || s.text), type: 'sign', cls: s.cls || '', floor: !!s.floor,
      act: () => { if (s.act) { s.act(); return } act.go(s.go!); if (s.tea) act.openLounge() },
      aria: s.floor ? '前往 ' + s.text + '：' + s.sub : '前往' + s.text, text: s.text, sub: s.sub || '',
      color: s.color != null ? hex(s.color) : null,
      count: s.n != null ? (s.team ? '團隊 ' + s.team + ' 位・' : '') + s.n + ' 件案子' + (s.extra ? '（另 ' + s.extra + ' 件）' : '') : null,
      wait: s.floor ? null : waitVM(s.oldest || 0, '最久 '),
    }, s.o, .2)
  })

  // 對話泡泡：每個人（本人 / 他的 AI）只顯示最新一則，最多 8 個
  const latest: Record<string, (typeof S.visibleMsgs)[number]> = {}
  S.visibleMsgs.forEach(x => { const k = x.from + ':' + (x.as || 'me'); if (!latest[k] || latest[k].at < x.at) latest[k] = x })
  Object.values(latest).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8).forEach(x => {
    const isAi = x.as === 'ai', seat = (isAi ? b.aiSeats : b.teaSeats)[x.from || '']
    if (!seat || (isAi ? b.top : 1) !== vf) return
    const t = x.text || ''
    add({ key: 'b:' + x.from + ':' + (x.as || 'me'), type: 'bubble', ai: isAi, act: () => act.openLounge(), text: t.slice(0, 44) + (t.length > 44 ? '⋯' : '') }, seat, 2.6)
  })

  // 角色名牌（分類、PM、SA）；圖示由 actors.ts 每幀換
  b.roles.forEach(r => {
    if (r.f !== vf) return
    const vm: LabelVM = { key: r.key, type: 'role', act: r.act || (() => {}), aria: r.aria, text: r.text, icon: r.icon }
    add(vm, r.o, 2.5); bindEl(r.tag, vm)
  })
  b.boards.forEach(t => {
    if (t.f !== vf) return
    add({ key: t.key, type: 'board', act: () => {}, aria: t.title, title: t.title, rows: t.rows, more: t.more }, t.o, 0)
  })
  b.talks.forEach(t => {
    if (t.f !== vf) return
    const vm: LabelVM = { key: t.key, type: 'talk', act: () => {} }
    add(vm, t.o, 0); bindEl(t.tag, vm)
  })

  b.doors.forEach((d, i) => {
    if (d.f !== vf) return
    const st = S.doorState
    add({ key: 'd:' + i, type: 'door', state: st, act: () => st === 'open' ? act.lockNow() : act.openGate(), text: DOOR_TEXT[st], aria: DOOR_ARIA[st] }, d.o, .4)
  })
  return out
}

const v = new THREE.Vector3()
const SVG = 'http://www.w3.org/2000/svg'
const GAP = 6 // 展開後招牌之間的間距
const SIDE = 28 // 招牌離大樓的距離
const TOP_MIN = 110 // 讓出上方標題列
const BOTTOM_PAD = 90 // 讓出底部按鈕
const PAD = 4 // 一般標籤之間至少留的空隙

interface Pt { el: HTMLElement; key: string; ax: number; ay: number; w: number; h: number; rank: number }
interface Rect { l: number; t: number; r: number; b: number }
/** 虛線：pts 依序連起來，第一個點畫圓點（指著的那個東西） */
type Line = number[]

// 標籤擋到別人時可以挪去的位置（以標籤寬高為單位），越前面越優先：原位 → 往上 → 左右 → 斜上 → 更遠
const MOVES: [number, number][] = (() => {
  const out: [number, number][] = []
  for (const dy of [0, -1, -2, -3, 1]) for (const dx of [0, -.6, .6, -1.2, 1.2]) out.push([dx, dy])
  return out.sort((a, b) => Math.abs(a[0]) * 1.4 + Math.abs(a[1]) - (Math.abs(b[0]) * 1.4 + Math.abs(b[1])))
})()
// 招牌、門禁先擺（固定在原位附近），再來承辦人，最後才是對話泡泡
const RANK: Record<string, number> = { door: 0, board: 0, sign: 1, role: 2, desk: 2, talk: 3, bubble: 3 }

/** 讓 actors.ts 拿到畫面回填的 DOM（vm 每次重蓋都換新） */
function bindEl(tag: { el?: HTMLElement | null }, vm: LabelVM) { Object.defineProperty(tag, 'el', { configurable: true, get: () => vm.el }) }

/** 物件和它的上層都看得到（下樓的角色在原樓層的身體會藏起來） */
function shown(o: THREE.Object3D | null) { for (; o; o = o.parent) if (!o.visible) return false; return true }

const hit = (a: Rect, b: Rect) => a.l < b.r + PAD && b.l < a.r + PAD && a.t < b.b + PAD && b.t < a.b + PAD

/**
 * 每幀把標籤擺到 3D 物件的螢幕位置，並避免互相蓋住：
 * - 樓層招牌（整棟視角）拉遠疊在一起時，在大樓旁排成一欄，用虛線指回各自的樓層
 * - 其他標籤（承辦人、科室招牌、泡泡、門禁）擋到別人就挪到最近的空位，用虛線指回原本的人
 */
export class LabelPlacer {
  private spread = false
  private sizes = new WeakMap<HTMLElement, { w: number; h: number; text: string }>()
  private last = new Map<string, number>() // 上一幀用哪個位置，優先沿用，避免跳來跳去

  place(list: Placed[], cam: THREE.Camera, svg: SVGSVGElement | null) {
    const floors: Pt[] = [], rest: Pt[] = []
    for (const { vm, anchor, dy } of list) {
      const el = vm.el
      if (!el) continue
      if (!shown(anchor)) { if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden'; continue }
      if (el.style.visibility) el.style.visibility = ''
      if (el.style.display === 'none') continue
      anchor.getWorldPosition(v); v.y += dy; v.project(cam)
      const pt = { el, key: vm.key, ax: (v.x * .5 + .5) * innerWidth, ay: (-v.y * .5 + .5) * innerHeight, rank: RANK[vm.type] ?? 2, ...this.size(el) }
      if (vm.type === 'sign' && vm.floor) floors.push(pt); else rest.push(pt)
    }
    const lines: Line[] = []
    this.placeFloors(floors, lines)
    this.declutter(rest, lines)
    drawLines(svg, lines)
  }

  /** 標籤大小只在文字變了才重量（量 offsetWidth 會觸發排版，不能每幀做） */
  private size(el: HTMLElement) {
    const text = el.textContent || ''
    let s = this.sizes.get(el)
    if (!s || s.text !== text || !s.h) this.sizes.set(el, (s = { w: el.offsetWidth, h: el.offsetHeight, text }))
    return { w: s.w, h: s.h }
  }

  /** 一般標籤：照優先順序（同級的話越靠鏡頭越先）一個一個放，原位被佔就找最近的空位 */
  private declutter(pts: Pt[], lines: Line[]) {
    pts.sort((a, b) => a.rank - b.rank || b.ay - a.ay)
    const taken: Rect[] = []
    const seen = new Set<string>()
    for (const p of pts) {
      seen.add(p.key)
      const rectAt = (i: number): Rect => {
        const [mx, my] = MOVES[i], cx = p.ax + mx * p.w, by = p.ay + my * (p.h + PAD)
        return { l: cx - p.w / 2, r: cx + p.w / 2, t: by - p.h, b: by }
      }
      const ok = (r: Rect) => r.t >= TOP_MIN - 10 && r.l >= 4 && r.r <= innerWidth - 4 && !taken.some(t => hit(r, t))
      let pick = -1
      if (ok(rectAt(0))) pick = 0
      else {
        const prev = this.last.get(p.key)
        if (prev != null && prev > 0 && ok(rectAt(prev))) pick = prev
        else for (let i = 1; i < MOVES.length; i++) if (ok(rectAt(i))) { pick = i; break }
      }
      if (pick < 0) pick = 0 // 真的沒地方了就疊在原位
      this.last.set(p.key, pick)
      const r = rectAt(pick)
      taken.push(r)
      p.el.style.transform = `translate(${(r.l + p.w / 2).toFixed(1)}px,${r.b.toFixed(1)}px) translate(-50%,-100%)`
      if (pick) {
        // 從人頭上的點拉到標籤最近的一邊
        const tx = Math.min(Math.max(p.ax, r.l + 10), r.r - 10), ty = p.ay < r.t ? r.t : r.b
        lines.push([p.ax, p.ay, tx, ty])
      }
    }
    for (const k of this.last.keys()) if (!seen.has(k)) this.last.delete(k)
  }

  /** 樓層招牌：疊到才排成一欄（進出條件差 8px，避免在臨界點閃爍） */
  private placeFloors(fs: Pt[], lines: Line[]) {
    fs.sort((a, b) => a.ay - b.ay) // 上面的樓層在前
    let tight = Infinity
    for (let i = 1; i < fs.length; i++) tight = Math.min(tight, fs[i].ay - fs[i - 1].ay - fs[i].h)
    this.spread = fs.length > 1 && (this.spread ? tight < 8 : tight < 0)

    if (!this.spread) {
      for (const f of fs) f.el.style.transform = `translate(${f.ax}px,${f.ay}px) translate(-50%,-100%)`
      return
    }
    // 垂直：從錨點高度往下推開，再整組移回中心，最後夾在畫面安全範圍內
    const ys = fs.map(f => f.ay)
    for (let i = 1; i < fs.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + (fs[i - 1].h + fs[i].h) / 2 + GAP)
    let off = -ys.reduce((s, y, i) => s + y - fs[i].ay, 0) / fs.length
    const bottom = ys[ys.length - 1] + off + fs[fs.length - 1].h / 2
    if (bottom > innerHeight - BOTTOM_PAD) off -= bottom - (innerHeight - BOTTOM_PAD)
    const top = ys[0] + off - fs[0].h / 2 // 上緣優先：真的放不下寧可超出底部
    if (top < TOP_MIN) off += TOP_MIN - top

    // 水平：優先放大樓左邊；左邊放不下就放右邊；兩邊都不夠就貼齊畫面左緣
    const maxW = Math.max(...fs.map(f => f.w)), minX = Math.min(...fs.map(f => f.ax)), maxX = Math.max(...fs.map(f => f.ax))
    let left = true, edge = minX - SIDE
    if (edge - maxW < 8) {
      if (maxX + SIDE + maxW <= innerWidth - 8) { left = false; edge = maxX + SIDE }
      else edge = maxW + 8
    }
    fs.forEach((f, i) => {
      const y = ys[i] + off
      f.el.style.transform = `translate(${edge}px,${y}px) translate(${left ? '-100%' : '0'},-50%)`
      lines.push([f.ax, f.ay, edge + (left ? 12 : -12), y, edge, y]) // 接近招牌時轉成水平
    })
  }
}

function drawLines(svg: SVGSVGElement | null, lines: Line[]) {
  if (!svg) return
  svg.style.display = lines.length ? 'block' : 'none'
  if (!lines.length) return
  while (svg.childElementCount < lines.length * 2) {
    svg.appendChild(document.createElementNS(SVG, 'path'))
    svg.appendChild(document.createElementNS(SVG, 'circle'))
  }
  const kids = svg.children
  for (let i = 0; i < kids.length / 2; i++) {
    const path = kids[i * 2] as SVGPathElement, dot = kids[i * 2 + 1] as SVGCircleElement, l = lines[i]
    path.style.display = dot.style.display = l ? '' : 'none'
    if (!l) continue
    let d = ''
    for (let j = 0; j < l.length; j += 2) d += (j ? 'L' : 'M') + l[j].toFixed(1) + ' ' + l[j + 1].toFixed(1)
    path.setAttribute('d', d)
    dot.setAttribute('cx', l[0].toFixed(1)); dot.setAttribute('cy', l[1].toFixed(1)); dot.setAttribute('r', '3')
  }
}
