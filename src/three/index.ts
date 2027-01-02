// 3D 引擎入口：把場景、鏡頭、操作、標籤、音效組起來，對 Vue 只露出「導覽動作」。
// 資料全在 Pinia store；store 一變就整棟重蓋（同一個 tick 內多次變動只重蓋一次）
import * as THREE from 'three'
import { markRaw, watch } from 'vue'
import { createSound } from '../audio/sound'
import { leaders, ui, type SheetType } from '../bridge'
import type { DeskObj } from '../domain/types'
import { animate } from './animate'
import { actCoup, coupPhase, endCoup, startCoup, stepCoup } from './coup'
import { stepActors } from './actors'
import { stepCook } from './cook'
import { stepKeeper } from './keeper'
import { Build, ground, type Nav, type Obj, type Store } from './build'
import { floorBoss } from './floors/boss'
import { floorDept } from './floors/dept'
import { floorGarden } from './floors/garden'
import { floorLobby } from './floors/lobby'
import { BD, BW, FH, hex, setSeed } from './kit'
import { LabelPlacer, buildLabels, type Placed } from './labels'
import { buildPlan } from './plan'
import { activeProjects, openCards, teamSize } from '../domain/flow'
import { chiefCounts } from '../domain/chief'
import { hasOffice } from '../composables/useLocal'
import { Rig } from './rig'
import { bindInput } from './input'

export interface LoungePre { to?: string; qto?: string; text?: string }
export interface OfficeApi {
  go(room: string): void
  turn(rad: number): void
  openDesk(): void
  cycleSound(): void
  close(): void
  toast(msg: string): void
  play(sound: string): void
  openItem(o: DeskObj): void
  openLounge(pre?: LoungePre): void
  openBoard(): void
  openMine(): void
  openSend(): void
  openWall(focusKey?: string): void
  openArchive(): void
  openChief(dept: string): void
  openMeeting(): void
  openSort(): void
  openRole(dept: string, role: string): void
  openTasks(dept: string): void
  openStock(): void
  openCook(): void
  openGuide(): void
  openGate(): void
  openFloor(): void
  setPreview(on: boolean): void
  lockNow(): void
  /** 副局長暫代局長職務（小劇場開演） */
  coup(): void
  dispose(): void
}

const TOUCH = matchMedia('(pointer: coarse)').matches
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches
const isFloor = (room: string) => /^f\d+$/.test(room)

export function mountOffice({ stage, store: S }: { stage: HTMLElement; store: Store }): OfficeApi {
  const rig = new Rig(stage)
  const snd = createSound(pushView)
  let room = 'all'
  let b!: Build
  let placed: Placed[] = []
  const placer = new LabelPlacer()

  /* ---------- 蓋大樓 ---------- */
  const nav: Nav = { go, openLounge: () => openLounge(), openBoard, openMine, openSend, openWall, openGate, lockNow, openArchive, openChief, openMeeting, openSort, openRole, openTasks, openStock, openCook, openCoup: () => openSheet('coup'), toast: m => toast(m) }

  function clearWorld() {
    rig.world.traverse(o => { // 材質有快取共用，不丟；自己畫的（任務牆螢幕）才丟
      if (!(o instanceof THREE.Mesh)) return
      o.geometry.dispose()
      const m = o.material as THREE.MeshBasicMaterial
      if (m.userData?.own) { m.map?.dispose(); m.dispose() }
    })
    rig.world.clear()
  }
  function layout() {
    const prevDoor = b?.door?.pivot.rotation.y // 門的角度接著上一次的，才看得到它慢慢開關
    clearWorld()
    setSeed(7)
    const host = S.hostM, mineLocal = hasOffice.value && host.key === S.myKey
    const open = openCards(S.flows)
    const waitingFor = (dept: string) => open.filter(c => c.dept === dept).length + chiefCounts(S.chiefReports, dept).request
    const plan = buildPlan(host, host.key === S.myKey, S.deptList, mineLocal ? teamSize : undefined, mineLocal ? waitingFor : undefined, mineLocal ? (d: string) => activeProjects(S.flows, S.projects, d) : undefined)
    b = new Build(S, nav, plan)
    rig.build = b
    rig.fitSun(b.top)
    ground(rig.world)
    plan.floors.forEach((F, ix) => {
      const f = ix + 1, g = new THREE.Group()
      g.position.y = (f - 1) * FH
      rig.world.add(g)
      b.floors[f] = g
      b.zone('f' + f, f, 0, 0, BW, BD, plan.name[f])
      b.shell(g, f)
      if (F.t === 'lobby') floorLobby(b, g)
      else if (F.t === 'boss') floorBoss(b, g)
      else if (F.t === 'dept') floorDept(b, g, f, F.r, F.i)
      else floorGarden(b, g)
    })
    // 大樓外側的樓層招牌（整棟視角才看得到）
    plan.floors.forEach((_, ix) => {
      const f = ix + 1
      b.signAt(rig.world, innerWidth < 640 ? 0 : -BW / 2 - .4, (f - 1) * FH + 2.8, BD / 2 + .4, { f: 0, go: 'f' + f, floor: true, text: plan.name[f], sub: plan.desc[f] })
    })
    if (b.door && prevDoor != null) b.door.pivot.rotation.y = prevDoor
    if (room !== 'all' && !b.zones[room]) room = 'all'
    applyView(); rig.focus(room, true); renderLabels(); pushView()
  }
  /** 進到某層：那層以上的樓藏起來 */
  function applyView() {
    rig.curVF = b.floorOf(room)
    Object.entries(b.floors).forEach(([f, g]) => { g.visible = rig.curVF === 0 || +f <= rig.curVF })
  }
  function renderLabels() {
    placed = buildLabels(b, room, rig.curVF, { go, openItem: deskOf, openLounge: () => openLounge(), openGate, lockNow })
    ui.setLabels(placed.map(p => p.vm))
  }

  /* ---------- HUD 資料 ---------- */
  function pushView() {
    if (!b) return
    const z = b.zones[room], vf = rig.curVF, p = b.plan
    ui.setView({
      roomName: room === 'all' || !z ? '整棟大樓' : isFloor(room) ? p.name[z.f] + '・' + p.desc[z.f] : p.name[z.f] + '・' + z.label,
      sound: snd.mode,
      compact: innerWidth < 640 && isFloor(room),
      hint: vf === 0 ? '點樓層招牌進去看看・拖曳旋轉・' + (TOUCH ? '雙指縮放' : '滾輪縮放')
        : room === 'tea' || room === 'secret' ? '點對話泡泡打開交流區・拖曳旋轉'
        : '點科室或熊熊承辦人看看・拖曳旋轉・' + (TOUCH ? '雙指縮放' : '滾輪縮放'),
      chips: [{ id: 'all', label: '整棟大樓', on: room === 'all' }, ...p.floors.map((_, i) => ({ id: 'f' + (i + 1), label: p.name[i + 1] + ' ' + p.short[i + 1], floor: p.name[i + 1], desc: p.desc[i + 1], on: vf === i + 1 }))],
      sub: vf ? [{ id: 'all', label: '整棟大樓', on: false }, { id: 'f' + vf, label: '整層', on: room === 'f' + vf },
        ...(b.floorRooms[vf] || []).map(id => ({ id, label: b.zones[id].label, color: b.zones[id].color != null ? hex(b.zones[id].color!) : null, on: room === id }))] : null,
    })
  }

  /* ---------- 導覽 ---------- */
  function go(r: string) { snd.play('click'); room = r; applyView(); rig.focus(room); renderLabels(); pushView() }
  function openDesk() { if (S.isHost) { go('ceo'); openMine() } else { go('lobby'); openSend() } }

  /* ---------- 彈出視窗：只決定開哪一個，畫面在 components/sheets ---------- */
  function openSheet(type: SheetType, props: Record<string, unknown> = {}) { snd.play('pop'); ui.open(type, props) }
  function close() { if (ui.current() === 'lounge') S.markLoungeSeen(); ui.close(); pushView() }
  const toast = (msg: string) => ui.toast(msg)
  ui.onToast = msg => snd.play(/金幣/.test(msg) ? 'coin' : /門開了|門禁設好了/.test(msg) ? 'ding' : /結案|送出了|派案/.test(msg) ? 'yay' : 'pop')

  function openItem(o: DeskObj) { if (o.m.key === S.myKey && !S.isUnlocked) { openGate(); return } openSheet('item', { o: markRaw({ a: o.a, m: o.m }) }) }
  const deskOf = (o: Obj) => { if (o.a && o.m) openItem({ a: o.a, m: o.m }) }
  function openLounge(pre: LoungePre = {}) { openSheet('lounge', { pre }) }
  function openBoard() { openSheet('board') }
  /** 會議室：局務會議的紀錄 */
  function openSort() { go('tea'); openSheet('sort') }
  /** 開發角色：看他現在的任務、改了哪些檔案、測試結果 */
  function openRole(dept: string, role: string) { openSheet('role', { dept, role }) }
  function openTasks(dept: string) { openSheet('tasks', { dept }) }
  /** 倉管的帳本：局長才看得到，鎖著要先刷卡 */
  function openStock() { if (!S.isHost) return; if (!S.isUnlocked) { openGate(); return } openSheet('stock') }
  /** 廚師的食譜：一樣局長才看得到 */
  function openCook() { if (!S.isHost) return; if (!S.isUnlocked) { openGate(); return } openSheet('cook') }
  function openMeeting() { go('partners'); openSheet('meeting') }
  /** 科長（本機版）：局長才看得到，鎖著要先刷卡 */
  function openChief(dept: string) {
    if (!S.isHost) return
    if (!S.isUnlocked) { openGate(); return }
    const i = S.deptList.indexOf(dept) // 科室樓層的房間 id 是 d0、d1…（跟 plan.ts 的順序一樣）
    if (i >= 0) go('d' + i)
    openSheet('chief', { dept })
  }
  function openArchive() { if (!S.isHost) return; if (!S.isUnlocked) { openGate(); return } openSheet('archive') }
  function openMine() { openSheet('mine') }
  function openSend() { if (S.isHost) { openWall(); return } openSheet('send') }
  function openWall(focusKey?: string) { if (!S.isHost) { openSend(); return } openSheet('wall', { focusKey }) }
  function openGuide() { try { localStorage.setItem('jo_guided', '1') } catch { /* 無痕模式 */ } openSheet('guide') }
  function setPreview(on: boolean) {
    S.setPreview(on); close()
    toast(on ? '你現在是訪客身分，可以試發任務' : '回到你自己的身分')
    if (on) { go('lobby'); setTimeout(openGuide, 400) }
  }
  function openGate() {
    if (!S.myKey) { toast('登入 claude.ai 後才有門禁卡'); return }
    if (!S.lockLoaded) { toast('門禁載入中，稍等一下'); return }
    openSheet('gate', { first: !S.hasPin })
  }
  /** 新增樓層（科室）：名稱是私人資料，門要開著才能動 */
  function openFloor() {
    if (!S.isHost) return
    if (!S.isUnlocked) { openGate(); return }
    openSheet('floor')
  }
  function lockNow() { if (!S.hasPin) { openGate(); return } S.setUnlocked(false); toast('門鎖上了') }

  /* ---------- 點擊場景裡的人 ---------- */
  const ray = new THREE.Raycaster()
  const within = (hit: THREE.Object3D, root: THREE.Object3D) => { for (let p: THREE.Object3D | null = hit; p; p = p.parent) if (p === root) return true; return false }
  function onTap(ndc: THREE.Vector2) {
    if (rig.curVF === 0) return
    ray.setFromCamera(ndc, rig.cam)
    const live = b.objs.filter(o => o.f === rig.curVF && (o.a || o.tea || o.act))
    const hit = ray.intersectObjects(live.map(o => o.b), true)[0]
    const o = hit && live.find(o => within(hit.object, o.b))
    if (!o) return
    if (o.act) o.act()
    else if (o.tea) { go(o.f === b.top ? 'secret' : 'tea'); openLounge() }
    else deskOf(o)
  }
  const unbind = bindInput(stage, rig, onTap, () => rig.focus(room))

  /* ---------- 迴圈、視窗大小、資料 ---------- */
  let raf = 0
  const t0 = performance.now()
  function tick(now: number) {
    if (!REDUCE) animate(b.objs, (now - t0) / 1000, rig.curVF)
    stepActors(b.actors, Date.now(), (now - t0) / 1000)
    if (!REDUCE) b.keepers.forEach(k => stepKeeper(k, Date.now(), (now - t0) / 1000))
    if (!REDUCE) b.cooks.forEach(c => stepCook(c, Date.now(), (now - t0) / 1000))
    stepCoup(b.coup, (now - t0) / 1000, k => snd.play(k))
    if (b.door) { const r = b.door.pivot.rotation, to = coupPhase() === 'run' ? -1.75 : b.door.target; r.y += (to - r.y) * (REDUCE ? 1 : .06) } // 副局長進出局長室時門要開著
    rig.step(REDUCE)
    rig.render()
    placer.place(placed, rig.cam, leaders.el)
    raf = requestAnimationFrame(tick)
  }
  let rt: ReturnType<typeof setTimeout> | undefined
  const onResize = () => { clearTimeout(rt); rt = setTimeout(layout, 120) }
  addEventListener('resize', onResize)

  const stopWatch = watch(() => [S.members, S.reqs, S.doorState, S.visibleMsgs, S.isHost, S.profileNames, S.deptList, S.projects, S.chiefRepos, S.chiefReports, S.flowsKey, S.stock, S.cook], layout)
  // 副局長代理的開關（後端存的）：別的分頁或重開後跟著同步
  const stopDeputy = watch(() => S.deputyOn, on => { if (on) actCoup(); else endCoup() }, { immediate: true })
  layout()
  raf = requestAnimationFrame(tick)

  return {
    go, turn: d => { rig.yawT += d }, openDesk, cycleSound: () => snd.cycle(), close, toast, play: k => snd.play(k),
    openItem, openLounge, openBoard, openMine, openSend, openWall, openArchive, openChief, openMeeting, openSort, openRole, openTasks, openStock, openCook, openGuide, openGate, openFloor, setPreview, lockNow,
    coup() { startCoup(); void S.setDeputy(true) },
    dispose() {
      cancelAnimationFrame(raf); clearTimeout(rt); stopWatch(); stopDeputy(); unbind(); snd.dispose()
      removeEventListener('resize', onResize)
      if (ui.onToast) ui.onToast = undefined
      clearWorld(); rig.dispose()
    },
  }
}
