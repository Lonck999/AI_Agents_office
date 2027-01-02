// 一次「蓋大樓」的上下文：樓層表、房間（zone）、會動的物件、招牌、玻璃牆。
// 每次資料變動都會 new 一個新的 Build，舊的整個丟掉，不需要手動清狀態。
import * as THREE from 'three'
import type { Actor } from './actors'
import type { CookCast } from './cook'
import type { KeeperCast } from './keeper'
import type { CoupCast } from './coup'
import type { Item, Member } from '../domain/types'
import type { useOfficeStore } from '../stores/office'
import { BD, BW, C, CLEAR, FH, FROST, GLASS, emi, mat, put, rbox, setSeed } from './kit'
import { rug, tree } from './models'
import type { Plan } from './plan'

export type Store = ReturnType<typeof useOfficeStore>

/** 場景裡可點的東西要用到的導覽動作（由 engine 提供） */
export interface Nav {
  go(room: string): void
  openLounge(): void
  openBoard(): void
  openMine(): void
  openSend(): void
  openWall(focusKey?: string): void
  openGate(): void
  openArchive(): void
  openChief(dept: string): void
  openMeeting(): void
  openSort(): void
  openRole(dept: string, role: string): void
  openTasks(dept: string): void
  openStock(): void
  openCook(): void
  lockNow(): void
  openCoup(): void
  toast(msg: string): void
}

export interface Zone { id: string; c: THREE.Vector3; w: number; d: number; f: number; label: string; color?: number }
/** 會動、可點的物件：承辦人（有 a/m）、交流區座位（tea）、裝飾（deco） */
export interface Obj {
  b: THREE.Object3D; f: number; phase: number
  a?: Item; m?: Member; room?: string; h?: number
  tea?: boolean; deco?: 'bob' | 'jog'; act?: () => void
  /** 這個時間（ms）之前在忙：伸手敲鍵盤（副局長剛代局長處理事情） */
  busyUntil?: number
  walk?: Walk
}
/** 會自己走來走去的 NPC：在幾個定點之間沿著連線走（連線都避開家具），pts[0] 是它的座位 */
export interface Walk {
  pts: [number, number][]; nb: number[][]
  homeY: number; homeRot: number
  at: number; to: number; prev: number; wait: number; last: number
}

/** 角色頭上的名牌（分類、PM、SA）和兩人中間的 💬；vm 由 buildLabels 填 */
export interface RoleTag { key: string; o: THREE.Object3D; f: number; text: string; icon: string; aria: string; act?: () => void; tag: { el?: HTMLElement | null }; /** 名牌離地多高（戴高帽的要高一點） */ h?: number }
export interface TalkTag { key: string; o: THREE.Object3D; f: number; tag: { el?: HTMLElement | null } }
/** 科室色牌牆上的任務清單 */

export interface Sign {
  o?: THREE.Object3D; f: number; text: string; sub?: string; go?: string; act?: () => void; aria?: string
  n?: number; proj?: number; team?: number; extra?: number; oldest?: number; cls?: string; color?: number; floor?: boolean; tea?: boolean
}
interface WallSet { g: THREE.Group; n: THREE.Vector3; f: number }

export class Build {
  zones: Record<string, Zone> = {}
  objs: Obj[] = []
  signs: Sign[] = []
  walls: WallSet[] = []
  floors: Record<number, THREE.Group> = {}
  floorRooms: Record<number, string[]> = {}
  teaSeats: Record<string, THREE.Object3D> = {}
  aiSeats: Record<string, THREE.Object3D> = {}
  doors: { o: THREE.Object3D; f: number }[] = []
  actors: Actor[] = []
  keepers: KeeperCast[] = []
  cooks: CookCast[] = []
  roles: RoleTag[] = []
  talks: TalkTag[] = []
  /** 局長室的門：pivot 是門軸，target 是要轉到的角度（引擎每幀慢慢轉過去） */
  door: { pivot: THREE.Object3D; target: number } | null = null
  /** 2F 副局長小劇場的演員（coup.ts） */
  coup: CoupCast | null = null

  readonly S: Store
  readonly nav: Nav
  readonly plan: Plan
  constructor(S: Store, nav: Nav, plan: Plan) {
    this.S = S; this.nav = nav; this.plan = plan
    plan.floors.forEach((_, i) => { this.floorRooms[i + 1] = [] })
  }
  get top() { return this.plan.floors.length }

  zone(id: string, f: number, x: number, z: number, w: number, d: number, label: string, color?: number) {
    this.zones[id] = { id, c: new THREE.Vector3(x, (f - 1) * FH, z), w, d, f, label, color }
    if (!/^f\d+$/.test(id)) this.floorRooms[f].push(id)
  }
  floorOf(room: string) { return room === 'all' || !this.zones[room] ? 0 : this.zones[room].f }
  signAt(parent: THREE.Object3D, x: number, y: number, z: number, data: Sign) {
    const a = put(parent, new THREE.Object3D(), x, y, z)
    data.o = a
    this.signs.push(data)
    return a
  }
  anchorAt(parent: THREE.Object3D, x: number, y: number, z: number) { return put(parent, new THREE.Object3D(), x, y, z) }
  deco(b: THREE.Object3D, kind: 'bob' | 'jog', f: number, phase = 0, act?: () => void, busyUntil?: number) { this.objs.push({ deco: kind, b, f, phase, act, busyUntil }) }
  /** 讓 NPC 在 pts 之間閒晃；edges 是可以直走、不會穿過家具的兩點 */
  wander(b: THREE.Object3D, f: number, pts: [number, number][], edges: [number, number][], act?: () => void) {
    const nb = pts.map(() => [] as number[])
    for (const [i, j] of edges) { nb[i].push(j); nb[j].push(i) }
    b.position.set(pts[0][0], b.position.y, pts[0][1])
    const walk: Walk = { pts, nb, homeY: b.position.y, homeRot: b.rotation.y, at: 0, to: 0, prev: -1, wait: 2 + Math.random() * 6, last: -1 }
    this.objs.push({ b, f, phase: Math.random() * 6, act, walk })
  }

  /** 一面可隱藏的牆：鏡頭從這面看進去時會自動隱藏 */
  wallSet(parent: THREE.Object3D, f: number, nx: number, nz: number) {
    const g = new THREE.Group(); parent.add(g)
    this.walls.push({ g, n: new THREE.Vector3(nx, 0, nz), f })
    return g
  }
  /** 玻璃房間，side 那一面留門；回傳刷卡機位置 */
  glassRoom(parent: THREE.Object3D, f: number, x: number, z: number, w: number, d: number, h: number, m: THREE.Material, door = 1.6, side = '') {
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2
    let dp = { x, z }
    const sides: Record<string, number[]> = { n: [0, -1, x0, z0, x1, z0], s: [0, 1, x0, z1, x1, z1], w: [-1, 0, x0, z0, x0, z1], e: [1, 0, x1, z0, x1, z1] }
    Object.entries(sides).forEach(([k, [nx, nz, ax, az, bx, bz]]) => {
      const s = this.wallSet(parent, f, nx, nz)
      if (k !== side) { pane(s, ax, az, bx, bz, h, m); return }
      if (nz) {
        pane(s, ax, az, x - door / 2, az, h, m); pane(s, x + door / 2, az, bx, az, h, m)
        put(s, rbox(door, .08, .09, mat(C.ALU, .4), false), x, h, az)
        dp = { x: x + door / 2 + .35, z: az + nz * .1 }
      } else {
        pane(s, ax, az, ax, z - door / 2, h, m); pane(s, ax, z + door / 2, ax, bz, h, m)
        put(s, rbox(.09, .08, door, mat(C.ALU, .4), false), ax, h, z)
        dp = { x: ax + nx * .1, z: z + door / 2 + .35 }
      }
    })
    return dp
  }

  /** 每層的樓板、外牆玻璃、電梯 */
  shell(g: THREE.Object3D, f: number) {
    put(g, rbox(BW, .3, BD, mat(C.WHITE, .55)), 0, -.15, 0)
    const h = f < this.top ? FH - .3 : 1.15
    ;[[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(([nx, nz]) => {
      const s = this.wallSet(g, f, nx, nz)
      if (nz) pane(s, -BW / 2, nz * BD / 2, BW / 2, nz * BD / 2, h, GLASS, 0, 3)
      else pane(s, nx * BW / 2, -BD / 2, nx * BW / 2, BD / 2, h, GLASS, 0, 3)
    })
    const hc = FH - .3
    rug(g, 15, -9, 5.6, 5.6, 0xd6d2ca)
    pane(this.wallSet(g, f, -1, 0), 12.2, -11.8, 12.2, -6.2, hc, FROST, 0, 1.4)
    pane(this.wallSet(g, f, 0, 1), 12.2, -6.2, 17.8, -6.2, hc, FROST, 0, 1.4)
    ;[13.7, 16.3].forEach(x => {
      put(g, rbox(1.9, 2.7, 1.9, CLEAR, false), x, 1.45, -9.6)
      put(g, rbox(2, .12, 2, mat(C.ALU, .4)), x, 2.86, -9.6); put(g, rbox(2, .1, 2, mat(C.ALU, .4)), x, .05, -9.6)
    })
    put(g, rbox(.7, .32, .05, emi(0xffffff, .5), false), 15, 3.4, -6.15)
    if (f === this.top) put(g, rbox(6.1, .25, 6.1, mat(C.WHITE, .5)), 15, FH - .18, -9)
  }
}

/** 一片帶鋁框的玻璃（沿 x 或沿 z） */
export function pane(g: THREE.Object3D, x1: number, z1: number, x2: number, z2: number, h: number, m: THREE.Material, y0 = 0, mull = 2.4) {
  const along = Math.abs(z1 - z2) < 1e-6, L = along ? Math.abs(x2 - x1) : Math.abs(z2 - z1), cx = (x1 + x2) / 2, cz = (z1 + z2) / 2
  if (L <= .01) return
  put(g, rbox(along ? L : .05, h, along ? .05 : L, m, false), cx, y0 + h / 2, cz)
  const n = Math.max(1, Math.round(L / mull))
  for (let i = 0; i <= n; i++) { const t = -L / 2 + i * L / n; put(g, rbox(.07, h, .07, mat(C.ALU, .4), false), along ? cx + t : cx, y0 + h / 2, along ? cz : cz + t) }
  put(g, rbox(along ? L + .07 : .09, .08, along ? .09 : L + .07, mat(C.ALU, .4), false), cx, y0 + h, cz)
  put(g, rbox(along ? L + .07 : .09, .06, along ? .09 : L + .07, mat(C.ALU, .4), false), cx, y0 + .03, cz)
}

/** 大樓外的地面、草地、行道樹 */
export function ground(world: THREE.Object3D) {
  put(world, rbox(BW + 34, .3, BD + 30, mat(0xe4e0d7, .95)), 0, -.46, 0)
  put(world, rbox(BW + 1.4, .3, BD + 1.4, mat(0xd3cdc2, .9)), 0, -.3, 0)
  ;[-1, 1].forEach(sx => put(world, rbox(6, .06, BD + 20, mat(C.GRASS, .95), false), sx * (BW / 2 + 8), -.29, 0))
  setSeed(41)
  for (let i = 0; i < 5; i++) { tree(world, -BW / 2 - 8, -14 + i * 7, 1.1, -.28); tree(world, BW / 2 + 8, -14 + i * 7, 1.1, -.28) }
  put(world, rbox(7, .05, 12, mat(0xd2cbbf, .9), false), -11, -.3, BD / 2 + 6.5)
}
