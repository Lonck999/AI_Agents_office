// 2F：局長室（門禁）、檔案室（結案卷宗依科室疊）、會議室、茶水間
import * as THREE from 'three'
import { activeItems, archivedSteps, deptColor, deptOf, waitH } from '../../domain/rules'
import type { Build } from '../build'
import { BD, BW, C, FH, FROST, blend, cyl, emi, mat, put, rbox, setSeed } from '../kit'
import { makeBunny, makeDesk, makeStack, plant, rug, seat, shelf, sofa } from '../models'
import { coupPhase, dressCast, endCoup, makeBed } from '../coup'

export function floorBoss(b: Build, g: THREE.Group) {
  const { S, nav } = b
  rug(g, 0, 0, BW - .4, BD - .4, 0xe7e3db, -.025)
  const host = S.hostM, hostMine = host.key === S.myKey
  const items = activeItems(host)

  // 局長室：全封閉的實牆房間 + 一扇門。門開著＝沒上鎖（沒設密碼或已刷卡），門關著＝上鎖
  b.zone('ceo', 2, -12, -6, 11.2, 11.2, '局長室')
  rug(g, -12, -6, 11, 11, 0xcfc2ad)
  rug(g, -12.4, -7.6, 6, 4.6, 0x9a7f68, .01)
  const dp = bossRoom(b, g, hostMine && (S.doorState === 'open' || S.doorState === 'unset'), () => {
    if (!hostMine) return
    if (S.doorState === 'open') nav.lockNow(); else nav.openGate()
  })
  put(g, rbox(4.2, 1.08, 1.6, mat(C.WAL, .55)), -12, .55, -8.4); put(g, rbox(4.4, .12, 1.8, mat(C.WAL, .4)), -12, 1.14, -8.4)
  put(g, rbox(1.5, .85, .06, mat(C.CHAR, .4)), -12.7, 1.68, -8.95); put(g, rbox(1.4, .75, .01, emi(0xbcd3dc, .3), false), -12.7, 1.68, -8.91)
  put(g, rbox(1.3, .26, .1, mat(0xd9b46a, .3)), -12, 1.33, -7.55)
  seat(g, -12, -10, 0x2f2a24, 0)
  const ceo = makeBunny('chat', 0, { fur: 0xfbf8f2, tie: true }); ceo.position.set(-12, .15, -9.9); g.add(ceo)
  b.deco(ceo, 'bob', 2, .2, () => {
    const ph = coupPhase()
    if (ph === 'acting') { endCoup(); void S.setDeputy(false); nav.toast('局長醒來了，副局長乖乖回座位，不再代理') } // 睡著的局長點一下就叫醒
    else if (ph === 'idle' && hostMine) nav.openMine()
  })
  // 副局長：坐在局長室門外、檔案室旁的小桌子，例行卡片（卡住要不要繼續、再修一輪、push 開 PR、出錯重試）由它代局長同意；
  //   剛代處理完一件，會敲一分鐘鍵盤。點它會問要不要暫代局長職務（見 coup.ts）
  const log = (hostMine ? S.flows : []).flatMap(f => f.deputyLog || [])
  const last = Math.max(0, ...log.map(x => Date.parse(x.at))), day = new Date().setHours(0, 0, 0, 0)
  const done = log.filter(x => Date.parse(x.at) >= day).length
  const dd = new THREE.Group(); dd.position.set(-3.6, 0, -9.4); dd.rotation.y = Math.PI; g.add(dd); dd.add(makeDesk()) // 桌子轉過來，副局長面朝鏡頭
  const dep = makeBunny('chat', 5, { animal: 'fox', tie: true }); dep.position.set(-3.6, -.1, -10.45); g.add(dep); if (dep.userData.tail) dep.userData.tail.visible = false // 坐著：尾巴藏起來，免得穿過椅背
  const tapDep = () => {
    const ph = coupPhase()
    if (ph === 'idle') nav.openCoup()
    else nav.toast(ph === 'run' ? '副局長正在忙⋯' : '副局長正在暫代局長職務')
  }
  b.deco(dep, 'bob', 2, 1.1, tapDep, last + 60000)
  // 名牌也能點（比狐狸本身好點，整層看的時候狐狸很小）
  b.signAt(g, -3.6, 3.4, -9.4, { f: 2, text: '副局長', sub: done ? `今天代你處理 ${done} 件` : '例行的事交給我', cls: 'ceo', act: tapDep, aria: '副局長：點了問要不要暫代局長職務' })
  // 北牆邊、局長辦公桌左邊的床：局長被「請」去休息的地方
  const bed = makeBed(g, -16.2, -9.7)
  b.coup = { g, ceo, dep, ceoSeat: [-12, -9.9], ceoY: .15, depSeat: [-3.6, -10.45], depY: -.1, depRot: 0, blanket: bed.blanket, bedFeet: bed.feet, bedY: bed.y, ...dressCast(g, ceo, dep) }
  sofa(g, -16, -2.4, 3, Math.PI / 2); put(g, rbox(1.2, .4, 2, mat(C.OAK, .5)), -14.2, .22, -2.4)
  plant(g, -7.2, -11, 1.1); plant(g, -7.2, -1.4, .9)
  if (hostMine) b.doors.push({ o: b.anchorAt(g, dp.x, 1.7, dp.z), f: 2 })
  b.signAt(g, -12, 4.1, -11.4, {
    f: 2, go: 'ceo', text: '局長室', sub: S.memberName(host) + (hostMine ? '（你）' : ''),
    n: items.length, oldest: Math.max(0, ...items.map(waitH)), cls: 'ceo',
  })

  // 檔案室：已結案的案件依科室疊成卷宗
  b.zone('archive', 2, 3, 0, 17, 23, '檔案室')
  rug(g, 3, 0, 16.6, 22.6, 0xe2dccf, .004)
  setSeed(19); shelf(g, 3, -11.4, 15, true)
  const closed = (host.items || []).filter(a => a.status === 'confirmed')
  const depts = S.deptList, step = Math.min(1.2, 8.4 / depts.length) // 科室多了就排密一點，桌子放得下
  const cnt = depts.map(d => closed.filter(a => deptOf(a.dept, depts) === d).length), mx = Math.max(1, ...cnt)
  put(g, rbox(9, .12, 2.2, mat(C.OAK, .5)), 3, 1.0, -5)
  ;[[-1.3, -5.9], [7.3, -5.9], [-1.3, -4.1], [7.3, -4.1]].forEach(([x, z]) => put(g, rbox(.12, 1, .12, mat(C.CHAR, .4)), x, .5, z))
  depts.forEach((d, i) => {
    const x = 3 + (i - (depts.length - 1) / 2) * step
    put(g, rbox(step * .8, .02, .7, mat(blend(deptColor(d), 0xf1ede6, .4)), false), x, 1.07, -5)
    if (!cnt[i]) return
    const st = makeStack(deptColor(d), cnt[i], mx); st.scale.x = Math.min(1, step / 1.2); st.position.set(x, 1.06, -5); g.add(st)
  })
  const clerk = makeBunny('chat', 3, { fur: 0xc99d6f }); clerk.position.set(3, -.1, -2.9); g.add(clerk)
  // 檔案管理員繞著卷宗桌、書櫃前、沙發區走
  b.wander(clerk, 2, [[3, -2.9], [-3, -3], [-1.6, -9.3], [3, -9.3], [9.2, -9.3], [9.6, -3], [6.5, 2.4], [-.4, 2.4]],
    [[0, 1], [0, 5], [0, 6], [0, 7], [6, 7], [1, 2], [2, 3], [3, 4], [4, 5], [1, 7], [5, 6]])
  rug(g, 3, 5.5, 9, 6, 0xcfc2ad, .01); sofa(g, 3, 8.3, 4.2, Math.PI); sofa(g, -.8, 5.5, 3, Math.PI / 2)
  put(g, rbox(2.4, .4, 1.2, mat(C.WAL, .5)), 3, .22, 5.2); plant(g, 10.4, 10.4, 1); plant(g, -4.6, 10.4, 1)
  const filed = hostMine ? archivedSteps(S.projects).length : 0 // 專案做完的任務，隔天收進檔案室
  b.signAt(g, 3, 3.6, -11.4, {
    f: 2, go: 'archive', text: '檔案室', cls: 'ceo',
    sub: '已結案 ' + closed.length + ' 件' + (hostMine ? '・任務 ' + filed + ' 份' : ''),
    ...(hostMine && { act: () => { nav.go('archive'); nav.openArchive() } }),
  })

  // 會議室
  b.zone('partners', 2, -12, 6, 11.2, 11.2, '會議室')
  rug(g, -12, 6, 11, 11, 0xd9d4cb)
  b.glassRoom(g, 2, -12, 6, 11.2, 11.2, 2.7, FROST, 1.6, 'e')
  put(g, rbox(6, .12, 2.4, mat(C.WHITE, .4)), -12, 1.0, 6)
  ;[[-14.6, 5], [-9.4, 5], [-14.6, 7], [-9.4, 7]].forEach(([x, z]) => put(g, rbox(.1, 1, .1, mat(C.CHAR, .4)), x, .5, z))
  ;[-14, -12, -10].forEach(x => { seat(g, x, 4.2, 0x3f4a5e, 0); seat(g, x, 7.8, 0x3f4a5e, Math.PI) })
  put(g, rbox(.1, 1.8, 3.4, mat(C.CHAR, .4)), -17.3, 2, 6); put(g, rbox(.02, 1.6, 3.2, emi(0xbcd3dc, .25), false), -17.24, 2, 6)
  b.signAt(g, -12, 3.0, .7, { f: 2, text: '會議室', sub: '局務會議紀錄', act: () => nav.openMeeting() })

  // 電梯旁茶水間
  put(g, rbox(1, 1, 6, mat(C.WHITE, .4)), 17.3, .5, 3.5); put(g, rbox(1.1, .08, 6.1, mat(C.MARBLE, .3)), 17.3, 1.03, 3.5)
  put(g, rbox(1, 2.3, 1, mat(0xc9ccce, .3)), 17.3, 1.15, 8.4); put(g, cyl(.25, .25, .6, 12, mat(0x9ec7d6, .2)), 17.3, 1.37, 1.6)
  put(g, rbox(1.4, 1, 1, mat(C.CHAR, .5)), 14.2, .5, -4.4); plant(g, 13.4, 11, 1)
}

const DOOR_OPEN = 1.75 // 門往房間裡開的角度（約 100°）
/**
 * 局長室：四面整面實牆，不管鏡頭從哪個方向看都不切；東牆（朝檔案室那面）一扇門。
 * 回傳門禁標籤的位置。
 */
function bossRoom(b: Build, g: THREE.Group, open: boolean, act: () => void) {
  const cx = -12, cz = -6, w = 11.2, d = 11.2, h = FH - .3, T = .18
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2
  const DW = 1.8, DH = 2.7, wall = mat(0xe9e3d8, .85), trim = mat(C.WAL, .5)

  put(g, rbox(w, h, T, wall), cx, h / 2, z0)
  put(g, rbox(w, h, T, wall), cx, h / 2, z1)
  put(g, rbox(T, h, d, wall), x0, h / 2, cz)
  // 東牆：門洞前後兩段 + 門楣
  const fd = cz - DW / 2 - z0, bd = z1 - (cz + DW / 2)
  put(g, rbox(T, h, fd, wall), x1, h / 2, z0 + fd / 2)
  put(g, rbox(T, h, bd, wall), x1, h / 2, z1 - bd / 2)
  put(g, rbox(T, h - DH, DW, wall), x1, DH + (h - DH) / 2, cz)

  // 門框
  put(g, rbox(.28, DH, .12, trim), x1, DH / 2, cz - DW / 2)
  put(g, rbox(.28, DH, .12, trim), x1, DH / 2, cz + DW / 2)
  put(g, rbox(.28, .12, DW + .24, trim), x1, DH, cz)
  // 門板：門軸在北側，往房間裡（-x）轉開
  const pivot = new THREE.Group(); pivot.position.set(x1, 0, cz - DW / 2 + .06); g.add(pivot)
  const LW = DW - .12, LH = DH - .06
  put(pivot, rbox(.08, LH, LW, mat(0x7a5a43, .55)), 0, LH / 2, LW / 2)
  for (const side of [1, -1]) for (const y of [.75, 1.85]) put(pivot, rbox(.02, .8, LW - .45, mat(0x5f4535, .6), false), side * .05, y, LW / 2)
  for (const side of [1, -1]) put(pivot, rbox(.16, .07, .07, mat(0xd9b46a, .3), false), side * .1, 1.2, LW - .2)
  pivot.rotation.y = open ? -DOOR_OPEN : 0
  b.door = { pivot, target: pivot.rotation.y }
  b.objs.push({ b: pivot, f: 2, phase: 0, act })
  return { x: x1 + .1, z: cz + DW / 2 + .4 }
}
