// 頂樓：空中花園、健身房、秘密花園（每位成員的 AI 圍著石桌）
import * as THREE from 'three'
import type { Build } from '../build'
import { BD, BW, C, FH, GLASS, WATER, ball, cyl, emi, mat, put, rbox, rnd, setSeed } from '../kit'
import { bench, makeBunny, memberHat, rug, stool, tree } from '../models'

export function floorGarden(b: Build, g: THREE.Group) {
  const TOP = b.top
  rug(g, 0, 0, BW - .4, BD - .4, 0xd8d2c6, -.025)

  // 空中花園
  b.zone('sky', TOP, -8, 0, 20, 24, '空中花園')
  put(g, rbox(19, .12, 9.6, mat(C.GRASS, .95)), -8.5, .06, -6.6); put(g, rbox(19, .12, 9.2, mat(C.GRASS, .95)), -8.5, .06, 6.8)
  for (let x = -17; x < 1.5; x += 1.3) put(g, cyl(.42, .42, .06, 10, mat(0xcfc8ba, .9)), x, .05, .1)
  put(g, cyl(2.4, 2.4, .1, 26, WATER), -12, .15, 6.6)
  setSeed(23)
  for (let k = 0; k < 14; k++) {
    const a = k / 14 * Math.PI * 2, s = new THREE.Mesh(new THREE.DodecahedronGeometry(.3, 0), mat(0x9b968c, .95)); s.scale.y = .6
    put(g, s, -12 + Math.cos(a) * 2.55, .18, 6.6 + Math.sin(a) * 2.55)
  }
  tree(g, -15.5, -9, 1); tree(g, -3.5, -9.6, 1.1); tree(g, -16.4, 9.8, .9); tree(g, -1.2, 6.4, .95); tree(g, -7, 10, .8)
  for (let k = 0; k < 26; k++) put(g, ball(.17, mat([0xf2a7b8, 0xffd36e, 0xffffff, 0xd98ad9][k % 4], .8)), -16.5 + k * .42, .32, -2.6 + (k % 2) * .35)
  ;[[-7.5, -7], [-3.5, -7], [-7.5, -3.8], [-3.5, -3.8]].forEach(([x, z]) => put(g, rbox(.16, 2.8, .16, mat(C.OAK, .7)), x, 1.4, z))
  for (let x = -7.8; x <= -3.2; x += .5) put(g, rbox(.1, .1, 3.8, mat(C.OAK, .7)), x, 2.85, -5.4)
  bench(g, -5.5, -5.6, 0); bench(g, -9, 3.2, Math.PI)
  const rd = makeBunny('code', 1); rd.scale.setScalar(.75); rd.position.set(-5.5, .2, -5.7); g.add(rd); b.deco(rd, 'bob', TOP, .7)
  put(rd, rbox(.7, .5, .08, mat(0xd9733b, .7)), 0, 1.5, .5) // 看書
  b.signAt(g, -8, 3.6, -11.4, { f: TOP, go: 'sky', text: '空中花園' })

  // 健身房：玻璃屋
  b.zone('gym', TOP, 7, -6, 9.6, 11.2, '健身房')
  rug(g, 7, -6, 9.4, 11, 0x5d6670)
  b.glassRoom(g, TOP, 7, -6, 9.6, 11.2, FH - .3, GLASS, 1.8, 's')
  put(g, rbox(8.6, 2.4, .04, mat(0xdfe9ec, .05), false), 7, 1.6, -11.45)
  ;[4.2, 6.8, 9.4].forEach((x, k) => {
    put(g, rbox(1, .25, 2.2, mat(C.CHAR, .5)), x, .13, -9.2); put(g, rbox(1, .6, .1, mat(C.CHAR, .4)), x, 1.3, -10.3)
    put(g, rbox(.08, 1.2, .08, mat(C.ALU, .4)), x - .45, .7, -10.25); put(g, rbox(.08, 1.2, .08, mat(C.ALU, .4)), x + .45, .7, -10.25)
    if (k === 1) {
      const j = makeBunny('chat', 3, { fur: 0xf6c9a5 }); j.scale.setScalar(.8); j.position.set(x, .25, -9.2); j.rotation.y = Math.PI; g.add(j)
      put(j, rbox(1.1, .12, .95, mat(0xd9443a, .6)), 0, 2.4, 0); b.deco(j, 'jog', TOP, 0)
    }
  })
  put(g, rbox(.5, .5, 1.6, mat(C.CHAR, .6)), 4.6, .25, -4.4)
  const bar = cyl(.04, .04, 2.2, 8, mat(C.ALU, .3)); bar.rotation.z = Math.PI / 2; put(g, bar, 4.6, 1.3, -5.1)
  ;[-1, 1].forEach(s => { const p = cyl(.35, .35, .12, 16, mat(C.CHAR, .5)); p.rotation.z = Math.PI / 2; put(g, p, 4.6 + s * .95, 1.3, -5.1) })
  ;[[3.95, -5.1], [5.25, -5.1]].forEach(([x, z]) => put(g, rbox(.08, 1.3, .08, mat(C.ALU, .4)), x, .65, z))
  put(g, rbox(.6, .8, 3, mat(C.CHAR, .5)), 11.3, .4, -5.6)
  for (let k = 0; k < 5; k++) put(g, rbox(.5, .16, .16, mat(0x9aa0a4, .4)), 11.3, .88, -6.8 + k * .6)
  ;([[8.4, -2.4, 0x8fd1bd], [9.8, -2.4, 0xf2a7b8]] as const).forEach(([x, z, c]) => rug(g, x, z, 1, 2, c, .01))
  b.signAt(g, 7, FH + .1, -11.4, { f: TOP, go: 'gym', text: '健身房' })

  // 秘密花園：樹籬圍著石桌，每位成員的 AI 在這裡聊天
  b.zone('secret', TOP, 10, 7, 15.2, 9.2, '秘密花園')
  put(g, rbox(15, .1, 9, mat(0x88b46a, .95)), 10, .06, 7)
  const hm = mat(C.HEDGE, .95), hh = 2.2
  put(b.wallSet(g, TOP, 0, -1), rbox(15.2, hh, .8, hm), 10, hh / 2, 2.8)
  put(b.wallSet(g, TOP, 0, 1), rbox(15.2, hh, .8, hm), 10, hh / 2, 11.2)
  put(b.wallSet(g, TOP, 1, 0), rbox(.8, hh, 7.6, hm), 17.2, hh / 2, 7)
  const wv = b.wallSet(g, TOP, -1, 0); put(wv, rbox(.8, hh, 2.6, hm), 2.8, hh / 2, 4.5); put(wv, rbox(.8, hh, 2.6, hm), 2.8, hh / 2, 9.5)
  const arch = new THREE.Mesh(new THREE.TorusGeometry(1.2, .22, 8, 20, Math.PI), hm); arch.rotation.y = Math.PI / 2; put(wv, arch, 2.8, hh, 7)
  setSeed(31)
  for (let k = 0; k < 30; k++) {
    const r = ball(.16, mat(k % 3 ? 0xf29bb2 : 0xffffff, .8)), t = rnd()
    if (k % 2) put(g, r, 2.4 + t * 15.2, hh + .05, k % 4 < 2 ? 2.8 : 11.2); else put(g, r, 17.2, hh + .05, 3.2 + t * 7.6)
  }
  put(g, cyl(1.4, 1.5, .9, 20, mat(0xb8b2a6, .9)), 10, .45, 7)
  ;[[4, 3.6], [16, 3.6], [4, 10.4], [16, 10.4]].forEach(([x, z]) => { put(g, rbox(.1, 1.6, .1, mat(C.CHAR, .4)), x, .8, z); put(g, rbox(.32, .38, .32, emi(0xffd38a, .8), false), x, 1.75, z) })
  const members = b.S.members, n = Math.max(1, members.length)
  members.forEach((m, i) => {
    const a = i / n * Math.PI * 2 + Math.PI / 2, dx = Math.cos(a) * 2.4, dz = Math.sin(a) * 2.4
    stool(g, 10 + dx, 7 + dz, .35)
    const ai = makeBunny('code', m.idx); ai.scale.setScalar(.8); ai.position.set(10 + dx, .15, 7 + dz); ai.rotation.y = Math.atan2(-dx, -dz); g.add(ai)
    memberHat(ai, m.idx)
    b.aiSeats[m.key] = ai
    b.objs.push({ tea: true, b: ai, f: TOP, phase: i + .5 })
  })
  b.signAt(g, 15.5, 3.0, 2.8, { f: TOP, go: 'secret', text: '秘密花園', sub: 'AI 們的悄悄話', tea: true, cls: 'ceo' })
  // 電梯旁躺椅
  ;[[13.6, -3.6], [16.4, -3.6]].forEach(([x, z]) => {
    put(g, rbox(.9, .3, 2, mat(C.WHITE, .6)), x, .25, z)
    const bk = put(g, rbox(.9, .08, .9, mat(C.WHITE, .6)), x, .6, z - 1.1); bk.rotation.x = -.6
  })
}
