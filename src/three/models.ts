// 可重複使用的模型：員工（各種動物）、辦公桌、植物、家具
import * as THREE from 'three'
import { C, FH, ball, cyl, emi, mat, put, rbox, rnd } from './kit'

export const PALETTE = [0xd9733b, 0x3f6fb5, 0x2f8a74, 0x8a5cc2] // 成員代表色

export interface BunnyOpts { animal?: string; shade?: number; fur?: number; tie?: boolean; beret?: number; scarf?: number; /** 廚師帽＋白圍裙 */ chef?: boolean; prop?: 'proposal' | 'pencil' | 'headset' | 'gamepad' }
export interface BunnyData { head: THREE.Mesh; arm: THREE.Group; /** 打字用的兩隻手（平常藏起來） */ paws?: THREE.Group; y0?: number; /** 尾巴（坐在椅子上時藏起來，免得穿過椅背） */ tail?: THREE.Object3D }
export type Bunny = THREE.Group & { userData: BunnyData }

const KIND_FUR: Record<string, number[]> = {
  chat: [0xb98a5e, 0xc99d6f, 0xa9774d, 0xd4b08a], code: [0xe8e2d6, 0xd9d2c4, 0xefe9df], codex: [0x8d9099, 0x9da0a8, 0xadb0b8],
}
// 員工動物：依案件 id 雜湊決定（domain/rules animalOf），這裡只管長相
const ANIMAL_FUR: Record<string, number[]> = {
  bear: [0xb98a5e, 0xc99d6f, 0xe8e2d6], bunny: [0xf7efe4, 0xf3c48f, 0xe6d3bd], shiba: [0xd9894a, 0xc97a3c, 0xe3a066],
  cat: [0xf0a85a, 0x55514d, 0xd8d2c8], penguin: [0x33393d, 0x2b3135, 0x3b4247], fox: [0xe07a3a, 0xd46c2c],
}
function cone(r: number, h: number, m: THREE.Material) {
  const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 4), m)
  c.rotation.y = Math.PI / 4
  c.castShadow = true
  return c
}

/** 職務配件：身體前面拿著的東西，或戴在頭上的耳機 */
function makeProp(g: THREE.Object3D, kind: NonNullable<BunnyOpts['prop']>) {
  const dark = mat(0x2f3338, .5)
  if (kind === 'headset') { // 頭帶從頭頂跨過（兔子耳朵後面），兩邊耳罩、一支麥克風
    put(g, rbox(1.2, .09, .16, dark), 0, 2.52, -.16)
    ;[-1, 1].forEach(s => { put(g, rbox(.09, .42, .16, dark), s * .57, 2.33, -.16); put(g, rbox(.14, .36, .36, mat(0xd9733b, .6)), s * .59, 2.08, -.04) })
    put(g, rbox(.06, .06, .5, dark), -.6, 1.9, .3)
    return
  }
  const h = new THREE.Group(); g.add(h)
  if (kind === 'proposal') { // 企劃書：一疊紙，封面有標題線
    h.position.set(.3, 1.32, .52); h.rotation.set(-.25, -.2, .08)
    put(h, rbox(.5, .64, .06, mat(0x3f6fb5, .7)), 0, 0, 0); put(h, rbox(.42, .56, .02, mat(0xfbf7ec, .9)), 0, 0, .04)
    ;[.16, .04, -.08].forEach((y, i) => put(h, rbox(i ? .3 : .22, .035, .01, mat(i ? 0xb9b2a6 : 0xd9733b), false), 0, y, .056))
  } else if (kind === 'pencil') { // 大支色鉛筆，斜斜拿著
    h.position.set(.42, 1.4, .5); h.rotation.z = -.45
    put(h, cyl(.075, .075, .8, 6, mat(0xd9443a, .6)), 0, 0, 0)
    const wood = put(h, new THREE.Mesh(new THREE.ConeGeometry(.075, .16, 6), mat(0xe8cfa0, .8)), 0, .48, 0); wood.castShadow = true
    put(h, new THREE.Mesh(new THREE.ConeGeometry(.032, .07, 6), mat(0xd9443a, .6)), 0, .53, 0)
    put(h, cyl(.078, .078, .09, 6, mat(0xf2efe8, .6)), 0, -.42, 0)
  } else { // 遊戲手把：兩個握把、十字鍵、按鈕
    h.position.set(0, 1.3, .58); h.rotation.x = -.35
    put(h, rbox(.62, .28, .12, dark), 0, 0, 0)
    ;[-1, 1].forEach(s => { const k = put(h, rbox(.18, .34, .13, dark), s * .27, -.12, 0); k.rotation.z = s * .25 })
    put(h, rbox(.16, .05, .03, mat(0xf2efe8)), -.18, .03, .07); put(h, rbox(.05, .16, .03, mat(0xf2efe8)), -.18, .03, .07)
    put(h, rbox(.07, .07, .03, mat(0xd9443a)), .14, 0, .07); put(h, rbox(.07, .07, .03, mat(0x4f9a63)), .24, .07, .07)
  }
}

/** 一隻員工（名字沿用模板的 bunny，實際是各種動物）。kind 決定配件：code 綁頭帶、codex 戴眼鏡 */
export function makeBunny(kind: string, i: number, opt: BunnyOpts = {}): Bunny {
  const g = new THREE.Group() as Bunny
  const an = opt.animal || 'bear'
  const cols = opt.animal ? ANIMAL_FUR[an] : (KIND_FUR[kind] || KIND_FUR.chat)
  const fur = mat(opt.fur || cols[(opt.shade ?? i) % cols.length])
  const white = mat(0xf6f1e8), dark = mat(0x2f3a33)
  let tail: THREE.Object3D | undefined
  put(g, rbox(.9, .95, .8, fur), 0, 1.25, 0)
  const head = put(g, rbox(1.05, .85, .9, fur), 0, 2.05, 0)
  if (an === 'bear') {
    ;[-.36, .36].forEach(x => { put(g, rbox(.32, .3, .18, fur), x, 2.56, 0); put(g, rbox(.16, .15, .02, mat(0x6b4a35)), x, 2.54, .1) })
    put(g, rbox(.46, .3, .1, mat(0xf1e2cc)), 0, 1.92, .48); put(g, rbox(.17, .1, .04, mat(0x2f2a24)), 0, 2.02, .54)
  } else if (an === 'bunny') {
    ;[-.25, .25].forEach((x, k) => {
      const e = put(g, rbox(.2, .7, .14, fur), x, 2.75, .05); e.rotation.z = k ? -.15 : .15
      const inner = put(g, rbox(.1, .45, .02, mat(0xf7d6d0)), x, 2.72, .13); inner.rotation.z = e.rotation.z
    })
    put(g, rbox(.12, .08, .04, mat(0xe48a9a)), 0, 1.98, .47)
  } else if (an === 'shiba') {
    ;[-.33, .33].forEach((x, k) => { const e = put(g, cone(.2, .36, fur), x, 2.62, 0); e.rotation.z = k ? -.12 : .12; put(g, cone(.1, .2, white), x, 2.58, .1) })
    put(g, rbox(.62, .34, .12, white), 0, 1.86, .46); put(g, rbox(.16, .1, .04, dark), 0, 2.0, .53)
    put(g, rbox(.5, .55, .06, white), 0, 1.25, .41)
    tail = put(g, new THREE.Mesh(new THREE.TorusGeometry(.18, .08, 6, 10, Math.PI * 1.5), fur), 0, 1.55, -.45); tail.rotation.y = Math.PI / 2
  } else if (an === 'cat') {
    ;[-.34, .34].forEach((x, k) => { const e = put(g, cone(.17, .3, fur), x, 2.6, 0); e.rotation.z = k ? -.18 : .18; put(g, cone(.08, .16, mat(0xf7c9c0)), x, 2.57, .09) })
    put(g, rbox(.12, .08, .04, mat(0xe48a9a)), 0, 1.98, .47)
    ;[-1, 1].forEach(sd => [1.96, 1.9].forEach(y => { const w = put(g, rbox(.32, .02, .02, dark, false), sd * .4, y, .47); w.rotation.z = sd * (y > 1.93 ? .1 : -.1) }))
    tail = put(g, rbox(.1, .8, .1, fur), .3, 1.3, -.5); tail.rotation.z = -.5
  } else if (an === 'fox') {
    ;[-.33, .33].forEach((x, k) => { const e = put(g, cone(.2, .42, fur), x, 2.66, 0); e.rotation.z = k ? -.14 : .14; put(g, cone(.08, .16, dark), x, 2.84, 0) })
    put(g, rbox(.66, .32, .14, white), 0, 1.86, .46); put(g, rbox(.14, .1, .04, dark), 0, 1.98, .55)
    put(g, rbox(.5, .55, .06, white), 0, 1.25, .41)
    tail = new THREE.Group(); put(tail, rbox(.34, .34, .7, fur), 0, 0, 0); put(tail, rbox(.36, .36, .2, white), 0, 0, -.42)
    put(g, tail, .15, 1.0, -.6); tail.rotation.x = -.5
  } else if (an === 'penguin') {
    put(g, rbox(.62, .78, .06, white), 0, 1.22, .41); put(g, rbox(.8, .5, .06, white), 0, 2.0, .44)
    put(g, rbox(.22, .12, .2, mat(0xf2a93b)), 0, 1.92, .56)
    ;[-.22, .22].forEach(x => put(g, rbox(.24, .08, .32, mat(0xf2a93b)), x, .82, .12))
  }
  ;[-.24, .24].forEach(x => put(g, rbox(.1, .12, .02, dark), x, 2.16, .48))
  if (an !== 'penguin') [-.38, .38].forEach(x => put(g, rbox(.14, .07, .02, mat(0xf28f8f)), x, 1.97, .46))
  if (kind === 'code') put(g, rbox(1.12, .08, .1, dark), 0, 2.5, 0)
  if (kind === 'codex') put(g, rbox(.78, .12, .04, dark), 0, 2.12, .5)
  if (opt.beret != null) { const b = put(g, cyl(.5, .52, .14, 14, mat(opt.beret, .8)), -.08, 2.52, 0); b.rotation.z = .16; put(g, rbox(.06, .1, .06, mat(opt.beret, .8)), -.05, 2.63, 0) }
  if (opt.scarf != null) put(g, rbox(.96, .16, .86, mat(opt.scarf, .8)), 0, 1.68, 0)
  if (opt.chef) {
    const cloth = mat(0xfbfaf6, .9)
    put(head, cyl(.44, .42, .3, 16, cloth), 0, .55, 0) // 帽圍（跟著頭動）
    put(head, rbox(1.0, .34, .92, cloth), 0, .85, 0); put(head, rbox(.7, .2, .64, cloth), 0, 1.05, 0) // 蓬起來的帽頂
    put(g, rbox(.7, .72, .05, cloth), 0, 1.16, .45); put(g, rbox(.34, .2, .03, mat(0xe6e1d6, .9), false), 0, 1.05, .485) // 圍裙和口袋
  }
  if (opt.tie) { put(g, rbox(.16, .5, .04, mat(0x8f2b25)), 0, 1.38, .42); put(g, rbox(.3, .08, .04, mat(0xffffff)), 0, 1.66, .42) }
  if (opt.prop) makeProp(g, opt.prop)
  const arm = new THREE.Group(); put(arm, rbox(.2, .8, .2, fur), 0, .4, 0)
  arm.position.set(.55, 1.55, 0); arm.visible = false; g.add(arm) // 等太久會舉手
  // 打字的兩隻手：從肩膀往前（+z，臉朝的方向）伸到桌上的鍵盤，平常藏起來
  const paws = new THREE.Group()
  ;[-1, 1].forEach(s => { const p = new THREE.Group(); put(p, rbox(.18, .18, .62, fur), 0, 0, .31); put(p, rbox(.2, .14, .16, fur), 0, -.02, .64); p.position.set(s * .5, 1.42, .2); paws.add(p) })
  paws.visible = false; g.add(paws)
  g.userData = { head, arm, paws, tail }
  return g
}

/** 頭上的成員色帽子（交流區、秘密花園用） */
export const memberHat = (b: THREE.Object3D, idx: number) => put(b, rbox(1.0, .16, .85, mat(PALETTE[idx % PALETTE.length], .9)), 0, 1.7, 0)

/** 電腦椅（原點在椅墊正下方的地板，椅背在 +z）：黑色皮椅墊、微微後仰的高椅背、扶手、氣壓桿、五爪腳和輪子 */
export function makeChair() {
  const g = new THREE.Group(), leather = mat(0x2b2b2e, .45), base = mat(0x1d1d1f, .6)
  // 五爪腳＋輪子
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2, leg = new THREE.Group(); leg.rotation.y = a; leg.position.y = .12; g.add(leg)
    put(leg, rbox(.07, .06, .42, base), 0, 0, .21)
    put(leg, ball(.055, base), 0, -.07, .4)
  }
  put(g, cyl(.09, .09, .06, 10, base), 0, .14, 0)
  put(g, cyl(.04, .04, .36, 8, mat(0x6d6f73, .3)), 0, .33, 0) // 氣壓桿
  put(g, rbox(.92, .14, .82, leather), 0, .58, 0) // 椅墊
  const back = put(g, rbox(.88, 1.0, .14, leather), 0, 1.2, .5); back.rotation.x = .12 // 椅背
  put(g, rbox(.6, .2, .1, leather), 0, .7, .44) // 椅背和椅墊的接縫
  ;[-1, 1].forEach(s => { // 扶手
    put(g, rbox(.07, .26, .07, base), s * .53, .76, .1)
    put(g, rbox(.12, .07, .62, leather), s * .53, .92, .02)
  })
  return g
}
/** 桌子＋椅子（椅子在 +z 1.05）；chair=false 時只有桌子（椅子另外放，可以拉開） */
export function makeDesk(chair = true) {
  const g = new THREE.Group()
  put(g, rbox(2.4, .1, 1.3, mat(C.WALNUT_LIGHT, .7)), 0, 1, 0)
  ;[-1.05, 1.05].forEach(x => put(g, rbox(.1, .95, 1.1, mat(C.WALNUT_MID, .7)), x, .48, 0))
  put(g, rbox(1.0, .6, .05, mat(0x3a3632, .5)), 0, 1.48, -.42)
  put(g, rbox(.92, .5, .01, emi(0xbcd3dc, .28), false), 0, 1.48, -.39)
  put(g, rbox(.08, .34, .08, mat(0x3a3632, .5)), 0, 1.18, -.45)
  put(g, rbox(.7, .03, .24, mat(0xf4f0e8, .6)), 0, 1.07, .05)
  put(g, cyl(.1, .08, .16, 12, mat(0x7d8a7a, .9)), .85, 1.13, .1)
  if (chair) put(g, makeChair(), 0, 0, 1.05)
  return g
}

/** 檔案室裡的結案卷宗堆，高度依數量 */
export function makeStack(color: number, n: number, maxN: number) {
  const g = new THREE.Group(), m = mat(color), paper = mat(0xf7f3ea)
  const k = Math.max(1, Math.min(10, Math.round(n / Math.max(maxN, 1) * 10) || 1))
  for (let i = 0; i < k; i++) {
    const f = put(g, rbox(.9, .07, .64, i % 2 ? paper : m), ((i * 13) % 5 - 2) * .012, i * .075 + .035, ((i * 7) % 5 - 2) * .012)
    f.rotation.y = ((i * 17) % 7 - 3) * .02
  }
  put(g, rbox(.3, .08, .06, m), -.25, k * .075 + .02, -.32)
  return g
}

/** 交流區桌上的禮物 */
export function makeGift(g: THREE.Object3D, kind: string | undefined, x: number, z: number) {
  const y = 1.06
  if (kind === 'cake') { put(g, cyl(.2, .2, .18, 14, mat(0xf3c9d6, .7)), x, y + .09, z); put(g, ball(.06, mat(0xd9443a, .5)), x, y + .22, z) }
  else if (kind === 'flower') { put(g, rbox(.04, .4, .04, mat(C.HEDGE)), x, y + .2, z); [[0, 0], [.1, .05], [-.08, .06]].forEach(([dx, dz]) => put(g, ball(.09, mat(0xf29bb2, .7)), x + dx, y + .42, z + dz)) }
  else if (kind === 'carrot') { const c = new THREE.Mesh(new THREE.ConeGeometry(.08, .36, 8), mat(0xe8873a, .7)); c.rotation.z = Math.PI / 2; put(g, c, x, y + .08, z); put(g, rbox(.1, .06, .12, mat(C.LEAF)), x + .2, y + .08, z) }
  else if (kind === 'cookie') put(g, cyl(.16, .16, .05, 12, mat(0xd9b46a, .8)), x, y + .03, z)
  else { put(g, cyl(.11, .09, .2, 12, mat(0xffffff, .6)), x, y + .1, z); put(g, cyl(.095, .095, .02, 12, mat(kind === 'tea' ? 0x7fa36b : 0x8a5a3c, .5)), x, y + .2, z) }
}

// ---------- 家具與植物 ----------
export function plant(p: THREE.Object3D, x: number, z: number, s = 1) {
  put(p, rbox(.8 * s, .35 * s, .8 * s, mat(C.STONE, .95)), x, .18 * s, z)
  const tr = cyl(.07 * s, .11 * s, 1.1 * s, 7, mat(0x6b4e36)); tr.castShadow = true; put(p, tr, x, .85 * s, z); tr.rotation.z = .18
  ;([[0, 1.45, 0, .42], [.28, 1.25, .12, .32], [-.22, 1.15, -.1, .3]] as const).forEach(([dx, y, dz, r]) => {
    const f = ball(r * s, mat(0x5e7a4c, .95)); f.scale.y = .6; f.castShadow = true; put(p, f, x + dx * s, y * s, z + dz * s)
  })
}
export function tree(p: THREE.Object3D, x: number, z: number, s = 1, y = 0) {
  const tr = cyl(.12 * s, .18 * s, 2 * s, 7, mat(0x6b4e36)); tr.castShadow = true; put(p, tr, x, y + s, z)
  ;([[0, 2.3, 0, 1.1], [.5, 1.9, .3, .75], [-.5, 2, -.2, .8]] as const).forEach(([dx, yy, dz, r]) => {
    const f = ball(r * s, mat(rnd() < .5 ? C.LEAF : 0x86ad66, .95), 10, 8); f.castShadow = true; put(p, f, x + dx * s, y + yy * s, z + dz * s)
  })
}
export function sofa(p: THREE.Object3D, x: number, z: number, w: number, rot = 0) {
  const g = new THREE.Group(), m = mat(C.LINEN, .9)
  put(g, rbox(w, .45, 1.1, m), 0, .32, 0); put(g, rbox(w, .7, .3, m), 0, .7, -.42)
  put(g, rbox(.25, .55, 1.1, m), -w / 2 + .12, .5, 0); put(g, rbox(.25, .55, 1.1, m), w / 2 - .12, .5, 0)
  g.rotation.y = rot
  return put(p, g, x, 0, z)
}
export function rug(g: THREE.Object3D, x: number, z: number, w: number, d: number, c: number, y = 0) {
  put(g, rbox(w, .03, d, mat(c, .98), false), x, y + .03, z)
}
export function seat(g: THREE.Object3D, x: number, z: number, c: number = C.LINEN, rot = 0) {
  const s = new THREE.Group()
  put(s, rbox(.9, .45, .9, mat(c, .9)), 0, .25, 0); put(s, rbox(.9, .6, .18, mat(c, .9)), 0, .75, -.38)
  s.rotation.y = rot
  return put(g, s, x, 0, z)
}
export function stool(g: THREE.Object3D, x: number, z: number, h = .5) {
  put(g, cyl(.32, .32, .1, 12, mat(C.OAK, .7)), x, h, z); put(g, cyl(.06, .06, h, 6, mat(C.CHAR, .4)), x, h / 2, z)
}
export function roundTable(g: THREE.Object3D, x: number, z: number, r = .6, c: number = C.WHITE) {
  put(g, cyl(r, r, .07, 18, mat(c, .5)), x, 1.0, z); put(g, cyl(.07, .09, 1, 8, mat(C.CHAR, .4)), x, .5, z)
}
const GLOW = new THREE.MeshBasicMaterial({ color: 0xffc14d, transparent: true, opacity: .22, depthWrite: false })
/** 吊燈：暖黃色燈泡（自發光太強會曝成白色，所以顏色壓深一點、亮度調低）+ 一圈淡淡的黃色光暈 */
export function lamp(g: THREE.Object3D, x: number, y: number, z: number, c = 0xffa62b) {
  put(g, ball(.22, emi(c, .55), 10, 8), x, y, z)
  const glow = new THREE.Mesh(new THREE.SphereGeometry(.42, 12, 10), GLOW)
  glow.position.set(x, y, z); g.add(glow)
  const L = FH - .3 - y
  put(g, rbox(.02, L, .02, mat(C.CHAR), false), x, y + L / 2, z)
}
export function bench(g: THREE.Object3D, x: number, z: number, rot = 0) {
  const b = new THREE.Group()
  put(b, rbox(2.2, .1, .6, mat(C.OAK, .7)), 0, .55, 0); put(b, rbox(2.2, .5, .08, mat(C.OAK, .7)), 0, .85, -.28)
  ;[-.9, .9].forEach(dx => put(b, rbox(.1, .55, .5, mat(C.CHAR, .4)), dx, .27, 0))
  b.rotation.y = rot
  return put(g, b, x, 0, z)
}
export function shelf(g: THREE.Object3D, x: number, z: number, w: number, alongX: boolean) {
  put(g, rbox(alongX ? w : .6, 3.4, alongX ? .6 : w, mat(C.OAK, .7)), x, 1.7, z)
  for (let i = 0; i < Math.round(w * 2.6); i++) {
    const t = -w / 2 + .3 + rnd() * (w - .6), y = [.75, 1.5, 2.25, 3.0][i % 4] + .28
    const c = [0xd9733b, 0x3f6fb5, 0x2f8a74, 0xe0c38a, 0x8a5cc2, 0xf2efe8][i % 6]
    put(g, rbox(alongX ? .14 : .42, .5 + rnd() * .15, alongX ? .42 : .14, mat(c, .8), false),
      alongX ? x + t : x + (z > 0 ? -.05 : .05), y, alongX ? z + (z < 0 ? .08 : -.08) : z + t)
  }
}
