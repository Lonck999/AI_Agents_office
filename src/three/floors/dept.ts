// 科室樓層：每個科室自己一整層，承辦人依等待時間排進 4 人一座的玻璃隔間
import * as THREE from 'three'
import { SOFT, animalOf, waitH } from '../../domain/rules'
import { chiefCounts } from '../../domain/chief'
import { activeProjects, DEV_STATUS, hasTeam, ROLE_NAME, roleIcon, teamSize, wallTasks } from '../../domain/flow'
import type { FlowRole } from '../../domain/types'
import type { Actor } from '../actors'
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
  const withTeam = hasOffice.value && hasTeam(r.name)
  const shown = r.items.slice().sort((a, b) => waitH(b) - waitH(a)).slice(0, withTeam ? 12 : MAX)
  const n = shown.length, pods = Math.ceil(n / 4)
  const cols = withTeam ? Math.min(3, pods) : pods === 4 ? 2 : Math.min(3, pods), rows = Math.ceil(pods / Math.max(1, cols))
  const glass = host.key === b.S.myKey && b.S.isUnlocked ? CLEAR : FROST
  for (let p = 0; p < pods; p++) {
    const px = -2 + (p % cols - (cols - 1) / 2) * 9.4, pz = withTeam ? STAFF_ROW_Z : -.6 + (Math.floor(p / cols) - (rows - 1) / 2) * 8.8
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
  if (!n && !withTeam) { plant(g, -2, 0, 1.3); plant(g, -8, -4, 1); plant(g, 4, 4, 1) } // 空樓層才擺；有團隊就不擺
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

/**
 * 科室團隊（目前只有工作科）：前排兩座 4 人玻璃隔間——
 *   企劃座：PM（柴犬）、SA（貓咪）、設計（狐狸，貝雷帽）、測試（戴眼鏡的熊）
 *   開發座：資料庫、後端、前端（兔子，用毛色和配件區分）
 * 走路、下樓、頭上圖示由 actors.ts 每幀處理
 */
const TEAM: { role: FlowRole; animal: string; kind?: string; fur?: number; beret?: number; scarf?: number }[] = [
  { role: 'pm', animal: 'shiba' }, { role: 'sa', animal: 'cat' }, { role: 'design', animal: 'fox', beret: 0x8f2b3a },
  { role: 'db', animal: 'bunny', fur: 0xb9b2a6, scarf: 0x3f6fb5 }, { role: 'be', animal: 'bunny', kind: 'codex', fur: 0xf3c48f },
  { role: 'fe', animal: 'bunny', kind: 'code', fur: 0xf7efe4 },
  { role: 'qa', animal: 'bear', kind: 'codex', fur: 0xd8c3a5 },
]
const DEV_ROLES = new Set<FlowRole>(['design', 'db', 'be', 'fe', 'qa'])
function team(b: Build, g: THREE.Group, f: number, dept: string, glass: THREE.Material, color: number) {
  const { S, nav } = b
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
    const mk = () => { const o = makeBunny(t.kind || 'chat', 0, { animal: t.animal, fur: t.fur, beret: t.beret, scarf: t.scarf }); o.rotation.y = Math.PI; o.position.y = -.1; return o }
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
    const name = `${dept}科 ${ROLE_NAME[t.role]}`
    const homeTag = { key: `r:${dept}:${t.role}`, o: home, f, text: ROLE_NAME[t.role], icon: '', aria: name, act, tag: {} }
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
  const rows = list.slice(0, WALL_ROWS).map(t => ({ who: ROLE_NAME[t.role], title: t.title, status: DEV_STATUS[t.status], st: t.status }))
  const title = rows.length ? `任務牆・${list.filter(t => t.status === 'done').length}/${list.length} 完成` : '任務牆・還沒有任務'
  put(g, taskScreen(5.9, 2.1, title, rows, Math.max(0, list.length - WALL_ROWS)), -2, 2.2, -11.42)
}
