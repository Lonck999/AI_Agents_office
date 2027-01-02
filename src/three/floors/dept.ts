// 科室樓層：每個科室自己一整層，承辦人依等待時間排進 4 人一座的玻璃隔間
import * as THREE from 'three'
import { SOFT, animalOf, waitH } from '../../domain/rules'
import { chiefCounts } from '../../domain/chief'
import { activeProjects, DEV_STATUS, hasTeam, roleIcon, roleName, teamSize, wallTasks } from '../../domain/flow'
import { dutyOf, floorOf } from '../../domain/floors'
import { cookLine } from '../../domain/cook'
import { stockLine, stockState } from '../../domain/stock'
import type { FlowRole } from '../../domain/types'
import type { Actor } from '../actors'
import { BOOK_Z, STAND_Z, STOVE_X } from '../cook'
import { COUNTER_Z, SEAT_Z } from '../keeper'
import { DESK_OFF, DEV_POD, POD_D, POD_OF, POD_W, SEAT, SEAT_SLOT, STAFF_ROW_Z, TEAM_POD } from '../team'
import { hasOffice } from '../../composables/useLocal'
import type { Build } from '../build'
import { BD, BW, C, CLEAR, FROST, blend, cyl, emi, mat, put, rbox } from '../kit'
import { makeBunny, makeChair, makeDesk, plant, rug } from '../models'
import type { DeptRoom } from '../plan'
import { taskScreen } from '../screen'

const MAX = 24 // 一層最多 6 座隔間（有團隊的科室前排給團隊，承辦人最多 3 座）

export function floorDept(b: Build, g: THREE.Group, f: number, r: DeptRoom, i: number) {
  const host = b.S.hostM, id = 'd' + i
  b.zone(id, f, -2, 0, 31, 23, r.name, r.color)
  rug(g, 0, 0, BW - .4, BD - .4, blend(r.color, 0xf1ede6, .85), -.025)
  rug(g, -2, 0, 30.4, 22.4, blend(r.color, 0xf1ede6, .7), .005)
  // 每 4 位一座玻璃隔間（2×2，跟原版一樣）；門鎖著是霧面，開門後變透明
  const withTeam = hasOffice.value && hasTeam(r.name), duty = hasOffice.value && !withTeam && dutyOf(r.name).length > 0, staffed = withTeam || duty
  const shown = r.items.slice().sort((a, b) => waitH(b) - waitH(a)).slice(0, staffed ? 12 : MAX)
  const n = shown.length, pods = Math.ceil(n / 4)
  const cols = staffed ? Math.min(3, pods) : pods === 4 ? 2 : Math.min(3, pods), rows = Math.ceil(pods / Math.max(1, cols))
  const glass = host.key === b.S.myKey && b.S.isUnlocked ? CLEAR : FROST
  for (let p = 0; p < pods; p++) {
    const px = -2 + (p % cols - (cols - 1) / 2) * 9.4, pz = withTeam ? STAFF_ROW_Z : duty ? TEAM_POD[1] : -.6 + (Math.floor(p / cols) - (rows - 1) / 2) * 8.8
    rug(g, px, pz, POD_W - .2, POD_D - .2, blend(r.color, 0xf1ede6, .55), .01)
    b.glassRoom(g, f, px, pz, POD_W, POD_D, 2.7, glass, 1.6, 's')
    shown.slice(p * 4, p * 4 + 4).forEach((a, j) => {
      const k = p * 4 + j
      const dg = new THREE.Group(); dg.position.set(px + (j % 2 ? 1.9 : -1.9), 0, pz + (j < 2 ? -1.7 : 1.5)); g.add(dg); dg.add(makeDesk())
      const bn = makeBunny(a.kind === 'chatgpt' ? 'codex' : a.kind, k, animalOf(a.id)); bn.position.set(0, -.1, 1.05); bn.rotation.y = Math.PI; dg.add(bn)
      const h = waitH(a); bn.userData.arm.visible = h >= SOFT
      if (bn.userData.tail) bn.userData.tail.visible = false // 一直坐著：尾巴藏起來，免得穿過椅背
      b.objs.push({ a, m: host, b: bn, f, room: id, h, phase: (k * 1.37 + i) % 6 })
    })
  }
  if (duty) { keeper(b, g, f, r.name); cook(b, g, f, r.name) }
  if (!n && !staffed) { plant(g, -2, 0, 1.3); plant(g, -8, -4, 1); plant(g, 4, 4, 1) } // 空樓層才擺；除了科長還有別人就不擺
  // 科室門面：色牌牆、白板、茶水間
  if (withTeam) taskWall(b, g, r.name)
  else put(g, rbox(6, 2.2, .12, mat(blend(r.color, 0xffffff, .15), .6)), -2, 2.2, -11.5)
  put(g, rbox(.1, 1.8, 3.6, mat(C.CHAR, .4)), -17.4, 2, 0); put(g, rbox(.02, 1.6, 3.4, emi(0xbcd3dc, .25), false), -17.34, 2, 0)
  put(g, rbox(1, 1, 6, mat(C.WHITE, .4)), 17.3, .5, 3.5); put(g, rbox(1.1, .08, 6.1, mat(C.MARBLE, .3)), 17.3, 1.03, 3.5)
  put(g, cyl(.25, .25, .6, 12, mat(0x9ec7d6, .2)), 17.3, 1.37, 1.6)
  plant(g, -17, 10.6, 1); plant(g, 13.4, 10.6, 1); plant(g, -17, -10.6, .9)
  if (hasOffice.value) chief(b, g, f, r.name)
  if (withTeam) team(b, g, f, r.name, glass, r.color)
  b.signAt(g, -2, withTeam ? 4.2 : 3.7, -11.4, { // 有任務牆時招牌掛高一點，別擋到螢幕
    f, go: id, text: r.name, ...(withTeam ? { act: () => b.nav.openTasks(r.name), aria: r.name + '科任務牆：點開看所有案子和現況' } : {}), n: r.items.length, team: hasOffice.value ? teamSize(r.name) : 0, proj: hasOffice.value && host.key === b.S.myKey ? activeProjects(b.S.flows, b.S.projects, r.name) : undefined, extra: Math.max(0, r.items.length - n),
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
  put(dg, makeChair(), 0, 0, 1.05) // 椅子
  const bn = makeBunny('chat', 7, { animal: 'bear', fur: 0x8a5a3a, tie: true }); bn.position.set(0, -.1, 1.05); bn.rotation.y = Math.PI; dg.add(bn)
  bn.userData.arm.visible = c.request > 0 // 有請求合併就舉手
  const act = () => nav.openChief(dept)
  b.deco(bn, 'bob', f, 1.1, act)
  const sub = !repos.length ? '還沒綁 repo' : c.request ? `${c.request} 件請求合併` : c.issues ? `${c.issues} 份報告` : '沒有新的 PR'
  b.signAt(g, X - .6, 3.3, 0, { f, text: `${dept}科長`, sub, act })
}

/** 倉管：後牆的貨架一格一個存放位置，有東西才有箱子，快到期黃燈、過期紅燈；倉管坐在貨架前的櫃台，時不時起身巡貨架（keeper.ts） */
const LAMP = { bad: 0xd9443a, soon: 0xe3a93a }
function keeper(b: Build, g: THREE.Group, f: number, dept: string) {
  const role = dutyOf(dept).find(x => x.id === 'keeper'); if (!role) return
  const { S, nav } = b, stock = S.stock, act = () => nav.openStock()
  const X = 7.4, Z = -10.8, COLS = 4, W = 8.2, places = stock?.places || [], rows = Math.max(3, Math.ceil(places.length / COLS)), H = 1.05
  const rack = new THREE.Group(); rack.position.set(X, 0, Z); g.add(rack)
  // 黑色角鋼架兩座並排（一座兩欄）：四支方柱露在層板外面、層板前後有折邊、背面鏤空
  const steel = mat(0x26282b, .45), board = mat(0x3a3d41, .55), U = W / 2, top = rows * H + .12
  for (const cx of [-U / 2, U / 2]) {
    ;[-1, 1].forEach(sx => [-.5, .5].forEach(z => put(rack, rbox(.17, top + .22, .17, steel), cx + sx * (U / 2 - .1), (top + .22) / 2, z)))
    for (let r = 0; r <= rows; r++) {
      put(rack, rbox(U - .3, .05, 1, board), cx, .135 + r * H, 0)
      ;[-.48, .48].forEach(z => put(rack, rbox(U - .34, .15, .06, steel), cx, .08 + r * H, z))
      ;[-1, 1].forEach(sx => put(rack, rbox(.06, .13, .86, steel), cx + sx * (U / 2 - .1), .08 + r * H, 0))
    }
  }
  places.forEach((p, k) => {
    const inside = stock!.items.filter(x => x.place === p); if (!inside.length) return
    const x = (k % COLS - (COLS - 1) / 2) * (W / COLS), y = .16 + (rows - 1 - Math.floor(k / COLS)) * H // 第一個位置在左上角
    put(rack, rbox(1.5, .62, .8, mat(0xd8c7a4, .8)), x, y + .31, 0); put(rack, rbox(1.56, .1, .86, mat(0xb99c6b, .8)), x, y + .66, 0)
    const st = inside.some(i => stockState(i) === 'bad') ? 'bad' : inside.some(i => stockState(i) === 'soon') ? 'soon' : null
    if (st) put(rack, rbox(.34, .2, .04, emi(LAMP[st], .7), false), x, y + .34, .42)
  })
  // 櫃台：跟 1F 服務大廳同一款，倉管坐在櫃台和貨架中間
  put(g, rbox(3.4, 1.15, 1.1, mat(C.WHITE, .4)), X, .58, Z + COUNTER_Z); put(g, rbox(3.6, .08, 1.3, mat(C.OAK, .5)), X, 1.19, Z + COUNTER_Z)
  put(g, rbox(.7, .06, .5, mat(0x5b6f8a, .7)), X + .9, 1.26, Z + COUNTER_Z); put(g, rbox(.62, .02, .44, mat(0xf7f3ea)), X + .9, 1.3, Z + COUNTER_Z) // 帳本
  const chair = put(g, makeChair(), X, 0, Z + SEAT_Z)
  const bn = makeBunny('chat', 0, { animal: role.animal, fur: role.fur, scarf: role.scarf, prop: 'proposal' }); bn.position.set(X, -.1, Z + SEAT_Z); g.add(bn)
  chair.rotation.y = Math.PI // 面向整個科室
  if (bn.userData.tail) bn.userData.tail.visible = false
  bn.userData.arm.visible = !!stock?.items.some(i => stockState(i) === 'bad') // 有過期的就舉手
  b.objs.push({ b: bn, f, phase: 0, act }) // 可以點（動作交給 keeper.ts）
  b.keepers.push({ body: bn, chair, x: X, z: Z, cols: COLS, rows, width: W })
  b.roles.push({ key: `r:${dept}:keeper`, o: bn, f, text: role.name, icon: '', aria: `${dept}科 ${role.name}`, act, tag: {} })
  b.signAt(g, X, rows * H + 1.2, Z, { f, text: '貨架', sub: stockLine(stock), act })
}

/** 廚師：後牆的廚房（冰箱、水槽、爐台），前面一張料理檯放食譜本；廚師站在檯子後面寫食譜，時不時回爐台攪湯、試味道（cook.ts） */
function cook(b: Build, g: THREE.Group, f: number, dept: string) {
  const role = dutyOf(dept).find(x => x.id === 'cook'); if (!role) return
  const { S, nav } = b, act = () => nav.openCook(), X = -9.4, Z = -10.8
  const k = new THREE.Group(); k.position.set(X, 0, Z); g.add(k)
  const wood = mat(0xe9dcc4, .7), steel = mat(0xb9c0c2, .35), dark = mat(0x26282b, .45), top = mat(C.MARBLE, .3)
  // 下櫃、檯面、磁磚牆、吊櫃
  put(k, rbox(4.5, .92, 1.1, wood), .75, .48, 0); put(k, rbox(4.6, .1, 1.2, top), .75, .99, .02)
  ;[-.75, .75, 2.25].forEach(x => { put(k, rbox(1.38, .7, .04, mat(0xf3e9d6, .7)), x, .48, .57); put(k, rbox(.5, .05, .05, dark), x, .74, .61) })
  put(k, rbox(4.5, 1.1, .08, mat(0xcfe0dc, .4)), .75, 1.6, -.5)
  ;[-.9, 2.4].forEach(x => { put(k, rbox(1.3, .8, .6, wood), x, 2.6, -.25); put(k, rbox(.05, .26, .05, dark), x + .45, 2.4, .08) })
  // 冰箱
  put(k, rbox(1.3, 2.7, 1.1, steel), -2.25, 1.35, 0); put(k, rbox(1.32, .04, 1.12, dark), -2.25, 1.75, 0)
  ;[1.25, 2.1].forEach(y => put(k, rbox(.06, .5, .08, dark), -1.78, y, .6))
  // 水槽、爐台、抽油煙機、湯鍋
  put(k, rbox(.9, .03, .6, steel), -.9, 1.05, .05); put(k, cyl(.035, .035, .5, 8, steel), -.9, 1.3, -.3); put(k, rbox(.05, .05, .3, steel), -.9, 1.54, -.17)
  put(k, rbox(1.4, .04, .8, dark), STOVE_X, 1.06, .05); put(k, cyl(.26, .26, .04, 14, emi(0xe8703a, .7)), STOVE_X, 1.09, .1)
  put(k, rbox(1.3, .22, .8, steel), STOVE_X, 2.5, -.15); put(k, rbox(.5, .8, .4, steel), STOVE_X, 3.0, -.3)
  put(k, cyl(.34, .31, .4, 16, mat(0xc8442f, .4)), STOVE_X, 1.31, .1); put(k, cyl(.3, .3, .02, 16, mat(0xe9b45c, .6)), STOVE_X, 1.515, .1)
  ;[-1, 1].forEach(s => put(k, rbox(.14, .06, .16, dark), STOVE_X + s * .39, 1.38, .1))
  const ladle = new THREE.Group(); ladle.position.set(STOVE_X, 1.5, .1); k.add(ladle)
  put(ladle, cyl(.025, .025, .8, 6, mat(0xa9774d, .8)), .1, .32, .06).rotation.z = -.22
  // 料理檯：砧板、胡蘿蔔、攤開的食譜本
  put(g, rbox(3.4, 1.0, 1.1, wood), X, .5, Z + BOOK_Z); put(g, rbox(3.6, .1, 1.3, top), X, 1.05, Z + BOOK_Z)
  put(g, rbox(.9, .05, .6, mat(0xb98a5e, .8)), X - 1, 1.13, Z + BOOK_Z); ;[-.16, .02, .2].forEach(x => put(g, cyl(.09, .09, .06, 10, mat(0xe8833a, .7)), X - 1 + x, 1.19, Z + BOOK_Z))
  put(g, rbox(.86, .05, .58, mat(0xc8442f, .7)), X + .2, 1.13, Z + BOOK_Z); ;[-1, 1].forEach(s => put(g, rbox(.38, .03, .5, mat(0xfbf7ec, .9)), X + .2 + s * .2, 1.17, Z + BOOK_Z))
  const bn = makeBunny('chat', 0, { animal: role.animal, fur: role.fur, scarf: role.scarf, chef: role.chef }); bn.position.set(X, 0, Z + STAND_Z); g.add(bn)
  b.objs.push({ b: bn, f, phase: 0, act }) // 可以點（動作交給 cook.ts）
  b.cooks.push({ body: bn, ladle, x: X, z: Z })
  b.roles.push({ key: `r:${dept}:cook`, o: bn, f, text: role.name, icon: '', aria: `${dept}科 ${role.name}`, act, tag: {}, h: 3.5 })
  b.signAt(g, X - 2.2, 4.3, Z, { f, text: '廚房', sub: cookLine(S.cook), act })
}

/**
 * 科室團隊：誰、長什麼樣子看樓層範本（domain/floors.ts）；座位照角色代號固定，沒有的角色就是空桌
 * 走路、下樓、頭上圖示由 actors.ts 每幀處理
 */
const DEV_ROLES = new Set<FlowRole>(['design', 'db', 'be', 'fe', 'qa'])
function team(b: Build, g: THREE.Group, f: number, dept: string, glass: THREE.Material, color: number) {
  const { S, nav } = b, TEAM = floorOf(dept).team
  for (const pod of [TEAM_POD, DEV_POD]) {
    const [px, pz] = pod
    rug(g, px, pz, POD_W - .2, POD_D - .2, blend(color, 0xf1ede6, .55), .01)
    b.glassRoom(g, f, px, pz, POD_W, POD_D, 2.7, glass, 1.6, 's')
    // 有角色的位子：椅子另外放（起身時會拉開）；空位：桌椅一組
    const taken = new Set(TEAM.filter(t => POD_OF[t.role] === pod).map(t => SEAT_SLOT[t.role]))
    DESK_OFF.forEach(([dx, dz], k) => { const dg = new THREE.Group(); dg.position.set(px + dx, 0, pz + dz); g.add(dg); dg.add(makeDesk(!taken.has(k))) })
  }
  const flows = S.flows.filter(x => x.dept === dept)
  const waiting = flows.some(x => x.cards.some(c => c.status === 'open'))
  for (const t of TEAM) {
    const mk = () => { const o = makeBunny(t.kind || 'chat', 0, { animal: t.animal, fur: t.fur, beret: t.beret, scarf: t.scarf, prop: t.prop }); o.rotation.y = Math.PI; o.position.y = -.1; return o }
    const home = mk(); g.add(home)
    const [sx, sz] = SEAT[t.role], chair = put(g, makeChair(), sx, 0, sz)
    const lobby = b.floors[1], visitor = lobby ? mk() : null
    if (visitor) { visitor.visible = false; lobby.add(visitor) }
    const act = DEV_ROLES.has(t.role) ? () => nav.openRole(dept, t.role) : () => nav.openLounge()
    const talk = b.anchorAt(g, 0, 2.7, 0)
    const a: Actor = {
      role: t.role, dept, home, visitor, homeRot: Math.PI, homeY: -.1, chair,
      beats: flows.flatMap(x => x.beats.filter(y => y.actor === t.role)).sort((p, q) => p.at.localeCompare(q.at)),
      tags: [], alert: t.role === 'pm' && waiting, idle: roleIcon(S.flows, dept, t.role), talk, talkTag: {},
    }
    const name = `${dept}科 ${roleName(dept, t.role)}`
    const homeTag = { key: `r:${dept}:${t.role}`, o: home, f, text: roleName(dept, t.role), icon: '', aria: name, act, tag: {} }
    b.roles.push(homeTag); a.tags.push(homeTag.tag)
    if (visitor) { const vt = { key: `r1:${dept}:${t.role}`, o: visitor, f: 1, text: name, icon: '', aria: name + '在交流區', act, tag: {} }; b.roles.push(vt); a.tags.push(vt.tag) }
    b.talks.push({ key: `t:${dept}:${t.role}`, o: talk, f, tag: a.talkTag })
    b.objs.push({ b: home, f, phase: 0, act }) // 可以點（動作交給 actors）
    if (visitor) b.objs.push({ b: visitor, f: 1, phase: 0, act })
    b.actors.push(a)
  }
}

/** 色牌牆變成電視牆：黑框＋螢幕，上面列出 SA 拆的任務（誰、什麼、狀態） */
const WALL_ROWS = 6
function taskWall(b: Build, g: THREE.Group, dept: string) {
  put(g, rbox(6.2, 2.4, .14, mat(0x1d1f22, .4)), -2, 2.2, -11.5)
  const list = wallTasks(b.S.flows, dept)
  const rows = list.slice(0, WALL_ROWS).map(t => ({ who: roleName(dept, t.role), title: t.title, status: DEV_STATUS[t.status], st: t.status }))
  const title = rows.length ? `任務牆・${list.filter(t => t.status === 'done').length}/${list.length} 完成` : '任務牆・還沒有任務'
  put(g, taskScreen(5.9, 2.1, title, rows, Math.max(0, list.length - WALL_ROWS)), -2, 2.2, -11.42)
}
