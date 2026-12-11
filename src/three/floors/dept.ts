// 科室樓層：每個科室自己一整層，承辦人依等待時間排進 4 人一座的玻璃隔間
import * as THREE from 'three'
import { SOFT, animalOf, waitH } from '../../domain/rules'
import type { Build } from '../build'
import { BD, BW, C, CLEAR, FROST, blend, cyl, emi, mat, put, rbox } from '../kit'
import { makeBunny, makeDesk, plant, rug } from '../models'
import type { DeptRoom } from '../plan'

const POD_W = 7.8, POD_D = 6.6 // 一座隔間的大小（原版科室玻璃屋）
const MAX = 24 // 一層最多 6 座隔間

export function floorDept(b: Build, g: THREE.Group, f: number, r: DeptRoom, i: number) {
  const host = b.S.hostM, id = 'd' + i
  b.zone(id, f, -2, 0, 31, 23, r.name, r.color)
  rug(g, 0, 0, BW - .4, BD - .4, blend(r.color, 0xf1ede6, .85), -.025)
  rug(g, -2, 0, 30.4, 22.4, blend(r.color, 0xf1ede6, .7), .005)
  // 每 4 位一座玻璃隔間（2×2，跟原版一樣）；門鎖著是霧面，開門後變透明
  const shown = r.items.slice().sort((a, b) => waitH(b) - waitH(a)).slice(0, MAX)
  const n = shown.length, pods = Math.ceil(n / 4)
  const cols = pods === 4 ? 2 : Math.min(3, pods), rows = Math.ceil(pods / Math.max(1, cols))
  const glass = host.key === b.S.myKey && b.S.isUnlocked ? CLEAR : FROST
  for (let p = 0; p < pods; p++) {
    const px = -2 + (p % cols - (cols - 1) / 2) * 9.4, pz = -.6 + (Math.floor(p / cols) - (rows - 1) / 2) * 8.8
    rug(g, px, pz, POD_W - .2, POD_D - .2, blend(r.color, 0xf1ede6, .55), .01)
    b.glassRoom(g, f, px, pz, POD_W, POD_D, 2.7, glass, 1.6, 's')
    shown.slice(p * 4, p * 4 + 4).forEach((a, j) => {
      const k = p * 4 + j
      const dg = new THREE.Group(); dg.position.set(px + (j % 2 ? 1.9 : -1.9), 0, pz + (j < 2 ? -1.7 : 1.5)); g.add(dg); dg.add(makeDesk())
      const bn = makeBunny(a.kind === 'chatgpt' ? 'codex' : a.kind, k, animalOf(a.id)); bn.position.set(0, -.1, 1.05); bn.rotation.y = Math.PI; dg.add(bn)
      const h = waitH(a); bn.userData.arm.visible = h >= SOFT
      b.objs.push({ a, m: host, b: bn, f, room: id, h, phase: (k * 1.37 + i) % 6 })
    })
  }
  if (!n) { plant(g, -2, 0, 1.3); plant(g, -8, -4, 1); plant(g, 4, 4, 1) }
  // 科室門面：色牌牆、白板、茶水間
  put(g, rbox(6, 2.2, .12, mat(blend(r.color, 0xffffff, .15), .6)), -2, 2.2, -11.5)
  put(g, rbox(.1, 1.8, 3.6, mat(C.CHAR, .4)), -17.4, 2, 0); put(g, rbox(.02, 1.6, 3.4, emi(0xbcd3dc, .25), false), -17.34, 2, 0)
  put(g, rbox(1, 1, 6, mat(C.WHITE, .4)), 17.3, .5, 3.5); put(g, rbox(1.1, .08, 6.1, mat(C.MARBLE, .3)), 17.3, 1.03, 3.5)
  put(g, cyl(.25, .25, .6, 12, mat(0x9ec7d6, .2)), 17.3, 1.37, 1.6)
  plant(g, -17, 10.6, 1); plant(g, 13.4, 10.6, 1); plant(g, -17, -10.6, .9)
  b.signAt(g, -2, 3.7, -11.4, {
    f, go: id, text: r.name, n: r.items.length, extra: Math.max(0, r.items.length - n),
    oldest: Math.max(0, ...r.items.map(waitH)), color: r.color,
  })
}
