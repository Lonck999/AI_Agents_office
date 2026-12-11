// 科室樓層：每個科室自己一整層，承辦人依等待時間排進 4 人一座的玻璃隔間
import * as THREE from 'three'
import { SOFT, animalOf, waitH } from '../../domain/rules'
import { chiefCounts } from '../../domain/chief'
import { isLocal } from '../../composables/useLocal'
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
  if (isLocal.value) chief(b, g, f, r.name)
  b.signAt(g, -2, 3.7, -11.4, {
    f, go: id, text: r.name, n: r.items.length, extra: Math.max(0, r.items.length - n),
    oldest: Math.max(0, ...r.items.map(waitH)), color: r.color,
  })
}

/** 科長（本機版）：坐在白板前的長桌（兩張桌子長），面向整個科室，負責 Code Review 和合併 PR */
function chief(b: Build, g: THREE.Group, f: number, dept: string) {
  const { S, nav } = b
  const repos = S.chiefRepos[dept] || [], c = chiefCounts(S.chiefReports, dept)
  const X = -15.2 // 桌子中心；白板在 x = -17.4，科長坐白板前、面向整個科室
  const dg = new THREE.Group(); dg.position.set(X, 0, 0); dg.rotation.y = -Math.PI / 2; g.add(dg) // 桌子的「前方」朝白板
  put(dg, rbox(4.8, .1, 1.3, mat(C.WALNUT_LIGHT, .7)), 0, 1, 0) // 兩張桌子長的桌面
  ;[-2.25, 2.25].forEach(x => put(dg, rbox(.1, .95, 1.1, mat(C.WALNUT_MID, .7)), x, .48, 0))
  ;[-.62, .62].forEach(x => { // 兩台螢幕
    put(dg, rbox(1.0, .6, .05, mat(0x3a3632, .5)), x, 1.48, -.42)
    put(dg, rbox(.92, .5, .01, emi(0xbcd3dc, .28), false), x, 1.48, -.39)
    put(dg, rbox(.08, .34, .08, mat(0x3a3632, .5)), x, 1.18, -.45)
  })
  put(dg, rbox(.7, .03, .24, mat(0xf4f0e8, .6)), 0, 1.07, .05) // 鍵盤
  put(dg, cyl(.1, .08, .16, 12, mat(0x7d8a7a, .9)), 1.7, 1.13, .1) // 杯子
  put(dg, rbox(.9, .1, .9, mat(C.LINEN, .95)), 0, .62, 1.05) // 椅子
  put(dg, rbox(.9, .8, .1, mat(C.LINEN, .95)), 0, 1.05, 1.47)
  ;[-.38, .38].forEach(x => put(dg, rbox(.06, .6, .06, mat(C.WALNUT_MID)), x, .3, 1.05))
  const bn = makeBunny('chat', 7, { fur: 0xf3ead8, tie: true }); bn.position.set(0, -.1, 1.05); bn.rotation.y = Math.PI; dg.add(bn)
  bn.userData.arm.visible = c.request > 0 // 有請求合併就舉手
  const act = () => nav.openChief(dept)
  b.deco(bn, 'bob', f, 1.1, act)
  const sub = !repos.length ? '還沒綁 repo' : c.request ? `${c.request} 件請求合併` : c.issues ? `${c.issues} 份報告` : '沒有新的 PR'
  b.signAt(g, X - .6, 3.3, 0, { f, text: `${dept}科長`, sub, act })
}
