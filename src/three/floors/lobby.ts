// 1F：服務大廳（任務牆、訪客座位）、交流區（每位成員一個座位、禮物、佈告欄）、咖啡廳
import * as THREE from 'three'
import { HOUR, byGrade, projectTasks, gradeOf, openReqItems } from '../../domain/rules'
import type { Msg } from '../../domain/types'
import { sorterAlert } from '../../domain/flow'
import { SORTER } from '../team'
import type { Build } from '../build'
import { C, CLEAR, ball, cyl, emi, mat, put, rbox, setSeed } from '../kit'
import { hasOffice, isLocal, openSetup, setup } from '../../composables/useLocal'
import { makeBunny, makeGift, memberHat, plant, roundTable, rug, seat, shelf, sofa, tree, lamp } from '../models'

export function floorLobby(b: Build, g: THREE.Group) {
  lobby(b, g)
  teaRoom(b, g)
  cafe(b, g)
}

function lobby(b: Build, g: THREE.Group) {
  b.zone('lobby', 1, -11, 0, 14, 24, '服務大廳')
  rug(g, -11, 0, 13.6, 23.6, C.MARBLE)
  rug(g, -11, 4, 9, 6, 0xd9d2c4, .01)
  put(g, rbox(10, 3.8, .4, mat(C.OAK, .6)), -11, 1.9, -11.5)
  const disc = cyl(1.0, 1.0, .1, 28, emi(0xffffff, .35)); disc.rotation.x = Math.PI / 2; put(g, disc, -11, 2.0, -11.25)
  ;[-.8, .8].forEach(dx => put(g, ball(.4, mat(0x8a5a3c, .6), 14, 10), -11 + dx, 2.85, -11.22))
  put(g, rbox(6.4, 1.15, 1.2, mat(C.WHITE, .4)), -11, .58, -7)
  put(g, rbox(6.6, .08, 1.4, mat(C.OAK, .5)), -11, 1.19, -7)
  const rec = makeBunny('chat', 1, { fur: 0xfbf7f0, tie: true }); rec.position.set(-11, -.1, -8.3); g.add(rec)
  // 本機版：服務大廳＝使用說明＋連接自己的 AI 和 GitHub（點招牌或櫃台人員都會打開）
  b.deco(rec, 'bob', 1, .3, isLocal.value ? () => openSetup() : undefined)
  sofa(g, -15.8, 3, 3.4, Math.PI / 2); sofa(g, -11, 8, 3.8, Math.PI)
  put(g, rbox(2.4, .4, 1.2, mat(C.WAL, .5)), -12.2, .22, 4.2)
  setSeed(11); tree(g, -17, -10.5, .85); tree(g, -5, -10.5, .85); plant(g, -5, 10.6, 1.2); plant(g, -17, 10.6, 1.2)
  put(g, new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 3, 20, 1, true), CLEAR), -11, 1.5, 12.4) // 旋轉門
  ;[0, Math.PI / 2].forEach(r => { const w = put(g, rbox(2.7, 2.9, .05, CLEAR, false), -11, 1.5, 12.4); w.rotation.y = r })
  put(g, rbox(7, .25, 3.6, mat(C.WHITE, .4)), -11, 3.7, 13.7)
  ;[-13.8, -8.2].forEach(x => put(g, rbox(.12, 3.6, .12, mat(C.ALU, .4)), x, 1.8, 15.3))
  b.signAt(g, -11, 4.2, -11.5, isLocal.value
    ? { f: 1, text: '服務大廳', sub: setup.state?.ready ? '使用說明・AI・GitHub 已連接' : '使用說明・連接 AI 與 GitHub', act: () => { b.nav.go('lobby'); openSetup() } }
    : { f: 1, go: 'lobby', text: '服務大廳' })
}

/** 交流區：每位成員坐長桌；最近的互動（禮物、來訪、佈告）也會出現在場景裡 */
function teaRoom(b: Build, g: THREE.Group) {
  const { S, nav } = b
  b.zone('tea', 1, 4, -5, 16, 14, '交流區')
  rug(g, 4, -5, 15.6, 13.6, 0xe9e1d2)
  rug(g, 4, -4.6, 10.5, 7.4, 0xc9b48f, .01)
  setSeed(5); shelf(g, 4, -11.5, 14, true)
  put(g, rbox(8.4, .12, 2.2, mat(C.OAK, .5)), 4, 1.0, -4.6)
  ;[[.2, -5.5], [7.8, -5.5], [.2, -3.7], [7.8, -3.7]].forEach(([x, z]) => put(g, rbox(.12, 1, .12, mat(C.CHAR, .4)), x, .5, z))
  const pot = ball(.24, mat(0x4a4540, .6), 12, 10); pot.scale.y = .8; put(g, pot, 4, 1.25, -4.6)
  ;[2, 3, 5, 6].forEach(x => put(g, cyl(.09, .07, .14, 10, mat(0xe9e2d4, .8)), x, 1.13, -4.6))

  const members = S.members, n = Math.max(1, members.length)
  members.forEach((m, i) => {
    const side = i % 2 ? 1 : -1, slot = Math.floor(i / 2), x = 4 + (slot - (Math.ceil(n / 2) - 1) / 2) * 2.6, z = -4.6 + side * 1.8
    seat(g, x, z, 0x3f4a5e, side > 0 ? Math.PI : 0)
    const hb = makeBunny('chat', m.idx, { fur: 0xf7f1e6 }); hb.scale.setScalar(.8); hb.position.set(x, .15, z); hb.rotation.y = side < 0 ? 0 : Math.PI; g.add(hb)
    memberHat(hb, m.idx)
    b.teaSeats[m.key] = hb
    b.objs.push({ tea: true, b: hb, f: 1, phase: i })
  })

  const evs: Msg[] = S.recentEvents(72)
  // 桌上的禮物：每人最多 3 個
  const giftsBy: Record<string, Msg[]> = {}
  evs.filter(x => x.type === 'gift').forEach(x => { (giftsBy[x.to] ||= []).push(x) })
  Object.entries(giftsBy).forEach(([k, list]) => {
    const st = b.teaSeats[k]; if (!st) return
    const gz = st.position.z < -4.6 ? -5.15 : -4.05
    list.slice(-3).forEach((x, j) => makeGift(g, x.gift, st.position.x - .6 + j * .6, gz))
  })
  // 一天內來打招呼的人站在座位旁（最多 3 位）
  const vis: Msg[] = [], seen = new Set<string>(), dayAgo = Date.now() - 24 * HOUR
  evs.slice().reverse().forEach(x => {
    const key = x.from + '>' + x.to
    if (Date.parse(x.at) < dayAgo || seen.has(key) || !b.teaSeats[x.to] || x.from === x.to) return
    seen.add(key); vis.push(x)
  })
  vis.slice(0, 3).forEach((x, j) => {
    const st = b.teaSeats[x.to], fm = members.find(m => m.key === x.from); if (!fm) return
    const vx = st.position.x + (j % 2 ? -1.3 : 1.3), vz = st.position.z + (st.position.z < -4.6 ? -1.1 : 1.1)
    const vb = makeBunny('chat', fm.idx, { fur: 0xf7f1e6 }); vb.scale.setScalar(.72); vb.position.set(vx, 0, vz)
    vb.rotation.y = Math.atan2(st.position.x - vx, st.position.z - vz); g.add(vb)
    memberHat(vb, fm.idx)
    if (x.type === 'cheer') { put(vb, rbox(.08, 1.2, .08, mat(C.OAK, .7)), .6, 2.2, 0); put(vb, rbox(.9, .55, .06, mat(0xffd36e, .5)), .6, 2.9, 0) }
    b.objs.push({ b: vb, f: 1, deco: 'bob', phase: j + 2, act: () => { nav.go('tea'); nav.openLounge() } })
  })
  // 佈告欄：一週內的互動便利貼
  const bbx = -3.5, bbz = -6.4
  put(g, rbox(.12, 2.5, 3.6, mat(C.WAL, .6)), bbx - .05, 1.95, bbz); put(g, rbox(.1, 2.3, 3.4, mat(0xc9a77a, .95)), bbx, 1.95, bbz)
  S.recentEvents(24 * 7).filter(x => x.type !== 'hello').slice(-9).forEach((x, i) => {
    const r = Math.floor(i / 3), c = i % 3, col = x.type === 'cheer' ? 0xffd36e : x.type === 'match' ? 0x9fc3e6 : 0xf6c7d4
    put(g, rbox(.03, .5, .85, mat(col, .8)), bbx + .07, 2.75 - r * .68, bbz - 1.1 + c * 1.1)
    put(g, ball(.05, mat(0xd9443a, .4)), bbx + .1, 2.95 - r * .68, bbz - 1.1 + c * 1.1)
  })
  b.signAt(g, bbx + .3, 3.5, bbz, { f: 1, act: () => { nav.go('tea'); nav.openBoard() }, text: '佈告欄', sub: '專案・進度・報告', cls: 'wall' })
  if (hasOffice.value) { // 分類（企鵝）：站在佈告欄旁，有新專案要分類時頭上冒 ❗
    const pg = makeBunny('chat', 0, { animal: 'penguin' }); pg.position.set(SORTER[0], 0, SORTER[1]); pg.rotation.y = Math.PI / 2; g.add(pg)
    const act = () => nav.openSort()
    b.deco(pg, 'bob', 1, .5, act)
    b.roles.push({ key: 'r:sorter', o: pg, f: 1, text: '分類', icon: sorterAlert(S.flows) ? '❗' : '', aria: sorterAlert(S.flows) ? '分類：有新專案要分類' : '分類', act, tag: {} })
  }
  sofa(g, -2.6, -1, 3.2, Math.PI / 2); plant(g, 11, -1, 1.1); plant(g, -3, -10.4, 1)
  b.signAt(g, 4, 3.9, -11.5, { f: 1, go: 'tea', text: '交流區', sub: '留言給大家', tea: true, cls: 'ceo' })
}

const CAFE_TABLES: [number, number][] = [[9.5, 5.6], [13.5, 5.6], [9.5, 9.6], [13.5, 9.6], [1, 9.6], [5, 9.6]]

function cafe(b: Build, g: THREE.Group) {
  b.zone('cafe', 1, 7, 7, 22, 10, '咖啡廳')
  rug(g, 7, 7, 21.6, 9.6, 0xd8c3a5)
  for (let x = -3.5; x < 18; x += .9) put(g, rbox(.02, .005, 9.6, mat(0xc4ad8c), false), x, .05, 7)
  put(g, rbox(9, 1.1, 1.1, mat(C.WAL, .5)), 2.5, .55, 3.6); put(g, rbox(9.2, .08, 1.3, mat(C.MARBLE, .3)), 2.5, 1.14, 3.6)
  put(g, rbox(1.3, .7, .6, mat(0xc9ccce, .25)), .2, 1.53, 3.5); put(g, rbox(.3, .22, .3, mat(C.CHAR, .4)), .2, 1.99, 3.5)
  put(g, rbox(2, .6, .7, CLEAR, false), 4.6, 1.5, 3.6)
  ;[4.1, 4.6, 5.1].forEach(x => put(g, ball(.13, mat(0xe0b27a, .8)), x, 1.32, 3.6))
  put(g, rbox(4.4, 1.2, .08, mat(C.CHAR, .8)), 2.5, 3.4, 2.8)
  ;[3.65, 3.35, 3.05].forEach(y => put(g, rbox(3.4, .05, .02, emi(0xf6e7c8, .5), false), 2.5, y, 2.85))
  const bar = makeBunny('chat', 2, { fur: 0xf3e2c7 }); bar.position.set(2.5, -.1, 2.6); g.add(bar)
  put(bar, rbox(.95, .7, .05, mat(0x2f3a33)), 0, 1.25, .42); b.deco(bar, 'bob', 1, 1.1)
  CAFE_TABLES.forEach(([x, z]) => { roundTable(g, x, z); seat(g, x - 1.1, z, C.LINEN, Math.PI / 2); seat(g, x + 1.1, z, C.LINEN, -Math.PI / 2); lamp(g, x, 3.1, z) })
  plant(g, 17, 11, 1); plant(g, -3.2, 11, 1)
  cafeGuests(b, g)
  taskWall(b, g)
  put(g, rbox(1.2, 2.2, .9, mat(0xd9733b, .5)), 16.8, 1.1, -2.2); put(g, rbox(.9, 1.2, .05, emi(0xfff3dc, .4), false), 16.8, 1.35, -1.73)
  plant(g, 13.6, .6, 1)
  b.signAt(g, 2.5, 4.2, 2.8, { f: 1, go: 'cafe', text: '咖啡廳' })
}

/** 有未結案任務的訪客坐在咖啡廳；成品好了桌上放禮物盒 */
function cafeGuests(b: Build, g: THREE.Group) {
  const { S, nav } = b
  const furs = [0xf7e3c4, 0xe9d3f0, 0xd5ead9, 0xf3d1cf, 0xd6e1f2, 0xf2e6b8]
  const open = (k?: string) => S.isHost ? nav.openWall(k) : nav.openSend()
  Object.entries(S.reqs).filter(([k, d]) => k !== 'host' && openReqItems(d).length).slice(0, 6).forEach(([k, d], i) => {
    const [x, z] = CAFE_TABLES[i], its = openReqItems(d), ready = its.some(x => x.status === 'done')
    const v = makeBunny('chat', i + 1, { fur: furs[i] }); v.scale.setScalar(.8); v.position.set(x - 1.1, .15, z); v.rotation.y = Math.PI / 2; g.add(v)
    put(g, cyl(.12, .1, .18, 10, mat(0xffffff, .6)), x - .25, 1.13, z)
    if (ready) {
      put(g, rbox(.5, .4, .5, mat(0xd9443a, .6)), x + .15, 1.25, z)
      put(g, rbox(.52, .08, .12, mat(0xffd36e, .5)), x + .15, 1.47, z); put(g, rbox(.12, .08, .52, mat(0xffd36e, .5)), x + .15, 1.47, z)
    }
    b.objs.push({ b: v, f: 1, deco: 'bob', phase: i * .7, act: () => open(k) })
    b.signAt(g, x - 1.1, 3.0, z, {
      f: 1, act: () => open(k), text: (d.nick || '訪客') + (k === S.reqKey ? '（你）' : ''),
      sub: ready ? '成品到了！' : '等 ' + its.filter(x => x.status !== 'done').length + ' 件', cls: ready ? 'ready' : '',
    })
  })
}

/** 大廳的任務牆（軟木板，卡片依等級上色）和櫃台上的金幣堆 */
function taskWall(b: Build, g: THREE.Group) {
  const { S, nav } = b
  const bx = -17.45, bz = 1.4
  put(g, rbox(.1, 2.7, 4.9, mat(C.WAL, .6)), bx - .05, 1.95, bz); put(g, rbox(.1, 2.5, 4.7, mat(0xc9a77a, .95)), bx, 1.95, bz)
  const wall = Object.values(S.reqs).flatMap(d => (d.items || []).filter(x => x.status !== 'closed')).sort(byGrade)
  // 自己看：卡片是專案還沒做完的步驟（越急顏色越深）；朋友看：照舊是他送來的委託
  const tasks = S.isHost ? projectTasks(S.projects) : []
  const cards = S.isHost ? tasks.map(t => ({ col: t.g.col, done: false })) : wall.map(x => ({ col: gradeOf(x).col, done: x.status === 'done' }))
  cards.slice(0, 12).forEach((x, i) => {
    const r = Math.floor(i / 4), c = i % 4, col = parseInt(x.col.slice(1), 16)
    put(g, rbox(.03, .46, .9, mat(x.done ? 0xf3efe6 : col, .8)), bx + .07, 2.8 - r * .66, bz - 1.65 + c * 1.1)
    put(g, ball(.05, mat(0xd9443a, .4)), bx + .1, 2.98 - r * .66, bz - 1.65 + c * 1.1)
  })
  const coins = S.coinsEarned, stacks = Math.min(12, Math.ceil(coins / 40))
  for (let i = 0; i < stacks; i++) put(g, cyl(.17, .17, .06, 16, mat(0xe8b84a, .35)), -8.8 + (i % 2) * .4, 1.27 + Math.floor(i / 2) * .065, -7)
  const todo = tasks.length + wall.filter(x => x.status !== 'done').length
  b.signAt(g, bx + .3, 3.55, bz, {
    f: 1, act: () => S.isHost ? nav.openWall() : nav.openSend(), text: '任務牆', cls: 'wall',
    sub: S.isHost ? '待辦 ' + todo + '・已賺 ' + coins + ' 金幣' : wall.length ? '你的任務 ' + wall.length + ' 件' : '發任務給' + S.memberName(S.hostM),
  })
}
