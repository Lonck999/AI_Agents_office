import type { UsageDoc } from '../domain/usage'
import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { CollectionRef, Db, DocRef, Sample, User } from '../runtime/types'
import type { CookDoc, StockDoc } from '../domain/types'
import type { ChiefPattern, ChiefReport, DoorState, Flow, Item, LockDoc, Member, Project, Msg, ReqDoc, ReqItem } from '../domain/types'
import { getRuntime, runtimeMode } from '../runtime'
import { EV, GIFTS, HANDS, HOUR, BASE_DEPTS, OTHER_DEPT, activeItems, coinsOf, dayKey, deptList as deptListOf, deptNameError, deptOf, projectCoins, projectError, repoNameError, urgencyGrade, gradeOf, newId, openReqItems, strHash } from '../domain/rules'
import { ui } from '../bridge'

// 專案開發局的所有資料：讀 claude.ai artifact 的 db，寫回也走這裡。畫面（Vue）和 3D（引擎）都只讀這個 store。
type Raw = Record<string, Record<string, any>>
const ls = {
  get: (k: string, store: Storage = localStorage) => { try { return store.getItem(k) } catch { return null } },
  set: (k: string, v: string, store: Storage = localStorage) => { try { store.setItem(k, v) } catch { /* 無痕模式等 */ } },
}
const hashPin = async (pin: string, salt: string) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}
// 寫進 db 前一定要轉成純物件：store 讀出來的是 Vue 的 reactive Proxy，
// 不能被 structured clone（claude.ai runtime 用 postMessage 傳資料），會直接寫入失敗
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

/** 多久沒動作就自動上鎖 */
export const IDLE_LOCK = 15 * 60e3

export const useOfficeStore = defineStore('office', () => {
  // ---------- 連線 ----------
  const status = ref<'loading' | 'ready' | 'offline'>('loading')
  const myKey = ref<string | null>(null) // 局長是 'host'，訪客是自己的 user id
  const myId = ref<string | null>(null)
  const hasSample = ref(false)
  let db: Db | null = null
  let sampleFn: Sample | null = null
  let secretRef: DocRef | null = null
  let lockRef: DocRef | null = null
  let floorsRef: DocRef | null = null
  let projectsRef: DocRef | null = null
  let chiefRef: DocRef | null = null
  let deputyRef: DocRef | null = null

  // ---------- 原始資料（db 快照） ----------
  const raw = ref<{ members: Raw; desk: Raw; lounge: Raw }>({ members: {}, desk: {}, lounge: {} })
  const reqs = ref<Record<string, ReqDoc>>({})
  const secretDoc = shallowRef<{ items?: Item[] } & Record<string, unknown>>({})
  const secretItems = ref<Item[] | null>(null)
  const profileNames = ref<Record<string, string>>({})
  const projects = ref<Project[]>([]) // 佈告欄的專案（私人資料）
  // 科長（本機版）：各科室綁的 repo、科長寫的報告（後端寫，這裡只讀）
  const chiefRepos = ref<Record<string, string[]>>({})
  const chiefReports = ref<ChiefReport[]>([])
  const chiefPatterns = ref<ChiefPattern[]>([])
  const flows = ref<Flow[]>([])
  /** 倉管的帳本；沒有就是 null */
  const stock = ref<StockDoc | null>(null)
  /** 廚師的食譜帳本；沒有就是 null */
  const cook = ref<CookDoc | null>(null)
  /** AI 花費紀錄的加總（後端記） */
  const usage = ref<UsageDoc>({ flows: {} })
  /** 副局長在暫代局長職務（後端照這個決定要不要代理） */
  const deputyOn = ref(false)
  /** 只有會影響 3D 場景的部分變了才重蓋（busy 文字之類的不算） */
  const flowsKey = computed(() => flows.value.map(f => f.id + f.stage + (f.sort.seen ? 1 : 0) + f.beats.map(x => x.id).join() + f.cards.filter(c => c.status === 'open').length + (f.dev?.tasks.map(t => t.status[0] + t.title).join() || '') + ':' + (f.deputyLog?.at(-1)?.at || '')).join('|'))
  const chiefMeta = ref<{ checkedAt?: string; nextAt?: string; running?: boolean; error?: string }>({})
  const customDepts = ref<string[]>([]) // 自己新增的科室（私人資料）
  const hiddenDepts = ref<string[]>([]) // 刪掉的內建科室
  const deptList = computed(() => deptListOf(customDepts.value, hiddenDepts.value))

  // ---------- 本機偏好 ----------
  const guestPreview = ref(false)
  const lastSeen = ref(ls.get('jo_seen') || '')
  const muted = ref<string[]>(JSON.parse(ls.get('jo_mute') || '[]'))

  // ---------- 門禁 ----------
  const lockDoc = ref<LockDoc | null>(null)
  const lockLoaded = ref(false)
  const unlockedUntil = ref(+(ls.get('jo_unlock', sessionStorage) || 0))
  const now = ref(Date.now()) // 每 10 秒更新，讓「15 分鐘沒動作自動上鎖」會反應到畫面
  setInterval(() => { now.value = Date.now() }, 10e3)
  let fails = 0
  let coolUntil = 0

  const hasPin = computed(() => !!lockDoc.value?.hash)
  const isUnlocked = computed(() => (lockLoaded.value && !hasPin.value) || now.value < unlockedUntil.value)
  const doorState = computed<DoorState>(() =>
    !lockLoaded.value ? 'loading' : !hasPin.value ? 'unset' : now.value < unlockedUntil.value ? 'open' : 'locked')

  // ---------- 衍生資料 ----------
  const members = computed<Member[]>(() => {
    const r = raw.value
    const keys = [...new Set([...Object.keys(r.members), ...Object.keys(r.desk), ...Object.keys(r.lounge)])]
    if (myKey.value === 'host' && !keys.includes('host')) keys.push('host')
    keys.sort((a, b) => (a === 'host' ? -1 : b === 'host' ? 1 : (r.members[a]?.joinedAt || 'z').localeCompare(r.members[b]?.joinedAt || 'z')))
    return keys.slice(0, 4).map((k, i) => {
      let items: Item[] = r.desk[k]?.items || []
      // 自己的案件：細節來自私人資料，門開著才看得到標題
      if (k === myKey.value && secretItems.value) {
        const pub = new Map(items.map(x => [x.id, x]))
        items = secretItems.value.map(x => ({ ...(pub.get(x.id) || {}), ...x, title: isUnlocked.value ? x.title : '' }))
      }
      return { key: k, idx: i, host: k === 'host', nick: r.members[k]?.nick || '', items, msgs: r.lounge[k]?.msgs || [] }
    })
  })
  const me = computed<Member>(() => members.value.find(m => m.key === myKey.value) || { key: '', idx: 0, host: false, nick: '', items: [], msgs: [] })
  const hostM = computed<Member>(() => members.value.find(m => m.host) || { key: 'host', idx: 0, host: true, items: [], msgs: [], nick: '' })
  const isHost = computed(() => myKey.value === 'host' && !guestPreview.value) // 預覽訪客時當自己是訪客
  const reqKey = computed(() => (guestPreview.value ? myId.value : myKey.value) || '')

  function memberName(m?: Partial<Member> | null) {
    return m ? (m.nick || profileNames.value[m.key || ''] || (m.host ? '局長' : '訪客')) : '有人'
  }
  const memberByKey = (k: string) => members.value.find(m => m.key === k)
  function toLabel(to: string) {
    if (!to || to === 'all') return '所有人'
    const [k, ai] = to.split(':')
    return memberName(memberByKey(k)) + (ai ? ' 的 AI' : '')
  }
  const speaker = (x: Msg) => memberName(memberByKey(x.from || '')) + (x.as === 'ai' ? ' 的 ' + (x.ai || 'AI') : '')

  const allMsgs = computed(() => members.value.flatMap(m => m.msgs.map(x => ({ ...x, from: m.key }))).sort((a, b) => a.at.localeCompare(b.at)))
  const visibleMsgs = computed(() => allMsgs.value.filter(x => !muted.value.includes(x.from)))
  const unread = computed(() => visibleMsgs.value.filter(x => x.at > lastSeen.value && x.from !== myKey.value).length)
  const recentEvents = (hours: number) => {
    const t = Date.now() - hours * HOUR
    return visibleMsgs.value.filter(x => x.type && Date.parse(x.at) > t)
  }
  function usedToday(type: string, to?: string) {
    const today = dayKey(new Date().toISOString())
    return me.value.msgs.filter(x => x.type === type && dayKey(x.at) === today && (type !== 'match' || x.to === to)).length
  }

  const waitingCount = computed(() => Object.values(reqs.value).reduce((n, d) => n + openReqItems(d).filter(x => x.status !== 'done').length, 0))
  const coinsEarned = computed(() => coinsOf(reqs.value) + projectCoins(projects.value))
  const myReq = computed<ReqDoc>(() => reqs.value[reqKey.value] || { nick: '', email: '', items: [] })

  // ---------- 寫入 ----------
  async function write(col: string, data: unknown) {
    if (!db || !myKey.value) { ui.toast('登入後才能更改'); return false }
    try { await db.collection(col).doc(myKey.value).set(plain(data)); return true }
    catch (e) { console.error('[db] 寫入失敗', col, e); ui.toast('沒有存到：你可能只有檢視權限'); return false }
  }
  const saveMember = (patch: { nick?: string }) => {
    const cur = raw.value.members[myKey.value || ''] || {}
    return write('members', { ...cur, ...patch, joinedAt: cur.joinedAt || new Date().toISOString() })
  }
  const saveMsgs = (msgs: Msg[]) => write('lounge', { msgs: msgs.slice(-60) })
  async function saveDesk(items: Item[]) {
    if (!secretRef) { ui.toast('登入後才能更改'); return false }
    const at = new Date().toISOString()
    try { await secretRef.set(plain({ ...secretDoc.value, items, updatedAt: at })) } catch (e) { console.error('[desk] 私人案件寫入失敗', e); ui.toast('沒有存到'); return false }
    // 公開那份只放 id/種類/狀態/時間，朋友看不到標題和科室
    return write('desk', { items: items.map(x => ({ id: x.id, kind: x.kind, status: x.status, updated: x.updated, manual: !!x.manual })), updatedAt: at })
  }
  const setItemStatus = (id: string, status: Item['status']) =>
    saveDesk((secretItems.value || []).map(x => (x.id === id ? { ...x, status, updated: new Date().toISOString() } : x)))
  const addItem = (it: Omit<Item, 'id' | 'status' | 'updated' | 'manual'>) =>
    saveDesk([...(secretItems.value || []), { ...it, id: 'm' + newId(7), status: 'pending', updated: new Date().toISOString(), manual: true }])

  async function sendMsg(m: Omit<Msg, 'id' | 'at'>) {
    return saveMsgs([...me.value.msgs, { ...m, id: newId(), at: new Date().toISOString() }])
  }
  function eventText(type: string, to: string, gift?: string) {
    const tn = toLabel(to), mn = memberName(me.value)
    if (type === 'hello') return '👋 走到 ' + tn + ' 的位子打招呼'
    if (type === 'gift') return '🎁 送了一份' + (GIFTS[gift || ''] || GIFTS.coffee).n + '給 ' + tn
    if (type === 'cheer') return '🎉 恭喜 ' + tn + '！辛苦了'
    const h = strHash([myKey.value, to].sort().join('|') + '|' + dayKey(new Date().toISOString())), a = h % 3, b = (h >>> 5) % 3
    const res = a === b ? '平手' : (a + 1) % 3 === b ? mn + ' 贏了' : tn + ' 贏了'
    return '✊ 約 ' + tn + ' 午休猜拳：' + mn + '出' + HANDS[a] + '，' + tn + '出' + HANDS[b] + '，' + res
  }
  async function sendEvent(type: string, to: string, gift?: string) {
    if (!myKey.value) { ui.toast('登入後才能互動'); return false }
    if (!to || to === 'all' || to.includes(':')) { ui.toast('先選一個人'); return false }
    if (usedToday(type, to) >= EV[type].cap) { ui.toast('今天的「' + EV[type].n + '」用完了，明天再來'); return false }
    const ok = await sendMsg({ to, as: 'me', type, text: eventText(type, to, gift), ...(type === 'gift' ? { gift: GIFTS[gift || ''] ? gift : 'coffee' } : {}) })
    if (ok) ui.toast(type === 'gift' ? '禮物送出了' : type === 'cheer' ? '恭喜送到了' : '送出了')
    return ok
  }

  async function saveReq(key: string, doc: ReqDoc) {
    if (!db) { ui.toast('登入後才能送出'); return false }
    try { await db.collection('requests').doc(key).set(plain({ ...doc, updatedAt: new Date().toISOString() })); return true }
    catch { ui.toast('沒有送出：請確認已登入 claude.ai'); return false }
  }
  const setReqStatus = (k: string, id: string, patch: Partial<ReqItem>) => {
    const d = reqs.value[k]
    return saveReq(k, { ...d, items: (d.items || []).map(x => (x.id === id ? { ...x, ...patch } : x)) })
  }
  async function sendRequest(p: { nick: string; email: string; text: string; grade: string }) {
    const item: ReqItem = { id: newId(), text: p.text.slice(0, 1000), at: new Date().toISOString(), status: 'waiting', grade: gradeOf(p).k }
    return saveReq(reqKey.value, {
      nick: p.nick.slice(0, 20) || memberName({ key: myKey.value || '' }),
      email: p.email.slice(0, 120),
      items: [...myReq.value.items, item].slice(-20),
    })
  }

  // ---------- 科室（樓層）：回傳錯誤訊息，成功回 '' ----------
  // ---------- 佈告欄的專案（回傳錯誤訊息，成功回傳 ''） ----------
  async function saveProjects(list: Project[]) {
    if (!projectsRef) return '登入 claude.ai 後才能改專案。'
    try { await projectsRef.set(plain({ list, updatedAt: new Date().toISOString() })) }
    catch (e) { console.error('[projects] 寫入失敗', e); return '沒有存到，請再試一次。' }
    projects.value = list
    return ''
  }
  /** github：本機版連好 GitHub 時，新建就直接標成要建到 GitHub */
  async function addProject(rawName: string, rawDesc: string, github = false, extra: { dept?: string; repoName?: string } = {}) {
    const name = rawName.trim(), desc = rawDesc.trim(), repoName = extra.repoName?.trim()
    const err = projectError(name, desc, projects.value.map(p => p.name)) || (github && extra.repoName != null ? repoNameError(repoName || '') : '')
    if (err) return err
    return saveProjects([...projects.value, {
      id: newId(), name, desc, status: 'open', createdAt: new Date().toISOString(),
      ...(github && { github: { state: 'requested' as const } }), ...(extra.dept && { dept: extra.dept }), ...(github && repoName && { repoName }),
    }])
  }
  const patchProject = (id: string, f: (p: Project) => Project) => saveProjects(projects.value.map(p => (p.id === id ? f(p) : p)))
  const closeProject = (id: string) => patchProject(id, p => ({ ...p, status: 'closed', closedAt: new Date().toISOString() }))
  const reopenProject = (id: string) => patchProject(id, p => { const { closedAt: _, ...rest } = p; return { ...rest, status: 'open' } })
  /** 任務牆按完成：照現在有多急算金幣，記下來，等同步時把 GitHub 也改成完成 */
  /** 科室綁 repo（一個 repo 只能屬於一個科室） */
  /** 開始／停止副局長代理 */
  async function setDeputy(on: boolean) {
    deputyOn.value = on
    try { await deputyRef?.set(plain({ on, updatedAt: new Date().toISOString() })) } catch { /* 寫不進去就只有畫面變 */ }
  }
  async function saveChiefRepos(dept: string, repos: string[]) {
    if (!chiefRef) return '本機版才有科長。'
    const taken = Object.entries(chiefRepos.value).find(([d, l]) => d !== dept && l?.some(r => repos.includes(r)))
    if (taken) return `${taken[1].find(r => repos.includes(r))} 已經是「${taken[0]}」科在管了。`
    try { await chiefRef.set(plain({ repos: { ...chiefRepos.value, [dept]: repos }, updatedAt: new Date().toISOString() })) }
    catch (e) { console.error('[chief] 寫入失敗', e); return '沒有存到，請再試一次。' }
    return ''
  }

  async function completeStep(id: string, i: number) {
    const p = projects.value.find(x => x.id === id), s = p?.steps?.[i]
    if (!p || !s) return '找不到這個任務，可能剛同步過，重新打開任務牆看看。'
    if (s.status === '完成') return ''
    const coins = urgencyGrade(s.target).c
    const err = await patchProject(id, q => ({ ...q, steps: (q.steps || []).map((x, j) => (j === i ? { ...x, status: '完成', doneAt: new Date().toISOString(), coins, push: true } : x)) }))
    return err
  }
  const requestGithub = (id: string) => patchProject(id, p => (p.github ? p : { ...p, github: { state: 'requested' } }))

  async function saveDepts(depts: string[], hidden: string[]) {
    if (!floorsRef) return '登入 claude.ai 後才能改樓層。'
    try { await floorsRef.set(plain({ depts, hidden, updatedAt: new Date().toISOString() })) }
    catch (e) { console.error('[floors] 寫入失敗', e); return '沒有存到，請再試一次。' }
    customDepts.value = depts
    hiddenDepts.value = hidden
    return ''
  }
  async function addDept(raw: string) {
    const name = raw.trim()
    // 刪掉的內建科室再加回來＝取消隱藏
    if (hiddenDepts.value.includes(name)) return saveDepts(customDepts.value, hiddenDepts.value.filter(x => x !== name))
    const err = deptNameError(name, deptList.value, customDepts.value.length)
    return err || saveDepts([...customDepts.value, name], hiddenDepts.value)
  }
  const deptStaff = (name: string) => activeItems(hostM.value).filter(a => deptOf(a.dept, deptList.value) === name).length
  /** 刪除樓層：案件不會刪，承辦人搬到「其他」；同名科室加回來就搬回去 */
  async function removeDept(name: string) {
    if (name === OTHER_DEPT) return '「其他」是收容沒分類案件的樓層，不能刪。'
    if (BASE_DEPTS.includes(name)) return hiddenDepts.value.includes(name) ? '' : saveDepts(customDepts.value, [...hiddenDepts.value, name])
    if (!customDepts.value.includes(name)) return `沒有「${name}」這層。`
    return saveDepts(customDepts.value.filter(x => x !== name), hiddenDepts.value)
  }

  // ---------- 偏好 ----------
  function setMuted(k: string, on: boolean) {
    muted.value = on ? [...new Set([...muted.value, k])] : muted.value.filter(x => x !== k)
    ls.set('jo_mute', JSON.stringify(muted.value))
  }
  function markLoungeSeen() { lastSeen.value = new Date().toISOString(); ls.set('jo_seen', lastSeen.value) }
  function setPreview(on: boolean) { guestPreview.value = on }

  // ---------- 門禁（回傳錯誤訊息，成功回傳 ''） ----------
  function setUnlocked(on: boolean) {
    unlockedUntil.value = on ? Date.now() + IDLE_LOCK : 0
    now.value = Date.now()
    ls.set('jo_unlock', String(unlockedUntil.value), sessionStorage)
  }
  /** 有動作（點、按鍵、滾輪）就把自動上鎖往後延；已經鎖了就不管 */
  function touch() {
    const t = Date.now()
    if (t >= unlockedUntil.value || unlockedUntil.value - t > IDLE_LOCK - 15e3) return // 15 秒內才延過，不用每次都寫
    setUnlocked(true)
  }
  async function setPin(pin: string) {
    if (!lockRef) return '還沒連上資料庫，請確認已登入 claude.ai，稍等幾秒再按一次。'
    if (!crypto?.subtle) return '這個瀏覽器不支援加密，沒辦法設密碼。'
    try {
      const salt = crypto.getRandomValues(new Uint32Array(4)).join('-')
      await withTimeout(lockRef.set({ salt, hash: await hashPin(pin, salt), setAt: new Date().toISOString() }), 10000)
    } catch (x: any) {
      console.error('[gate] 設定密碼失敗', x)
      return x?.message === 'timeout' ? '等太久沒有回應，請檢查網路後再試一次。' : '沒有存到：' + (x?.code || x?.message || '未知錯誤') + '。請再試一次。'
    }
    lockDoc.value = lockDoc.value?.hash ? lockDoc.value : { salt: '', hash: 'set' }
    lockLoaded.value = true
    setUnlocked(true)
    return ''
  }
  async function checkPin(pin: string) {
    if (Date.now() < coolUntil) return '錯太多次了，請 30 秒後再試。'
    if (!lockDoc.value?.salt) return '門禁資料還在載入，稍等再試。'
    if (await hashPin(pin, lockDoc.value.salt) === lockDoc.value.hash) { fails = 0; setUnlocked(true); return '' }
    if (++fails >= 5) { coolUntil = Date.now() + 30e3; fails = 0 }
    return '密碼不對。'
  }

  // ---------- 連線：訂閱 db 快照 ----------
  async function connect() {
    const rt = getRuntime()
    const dbx = rt ? await rt.use('db') : null
    const user: User | null = rt ? await rt.use('user') : null
    sampleFn = rt ? await rt.use('sample') : null
    hasSample.value = !!sampleFn
    if (!dbx) { status.value = 'offline'; return { owner: false } }
    db = dbx
    let owner = false, id: string | null = null
    try { owner = user ? await user.isOwner() : false; id = user ? await user.id() : null } catch { /* 未登入 */ }
    myKey.value = owner ? 'host' : id
    myId.value = id
    if (id) {
      const priv = dbx.collection('data/users/' + id)
      secretRef = priv.doc('desk'); lockRef = priv.doc('lock'); floorsRef = priv.doc('floors'); projectsRef = priv.doc('projects')
      const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
      projectsRef.onSnapshot(d => { const v = d.exists ? d.data()?.list : null; projects.value = Array.isArray(v) ? v : [] }, () => {})
      floorsRef.onSnapshot(d => { const v = d.exists ? d.data() : null; customDepts.value = strs(v?.depts); hiddenDepts.value = strs(v?.hidden) }, () => {})
      secretRef.onSnapshot(d => { secretDoc.value = d.exists ? { ...(d.data() || {}) } : {}; secretItems.value = secretDoc.value.items || [] }, () => {})
      lockRef.onSnapshot(d => { lockDoc.value = d.exists ? d.data() : null; lockLoaded.value = true }, () => {})
      if (runtimeMode.value === 'local' || runtimeMode.value === 'snapshot') {
        chiefRef = priv.doc('chief')
        chiefRef.onSnapshot(d => { const v = d.exists ? d.data()?.repos : null; chiefRepos.value = v && typeof v === 'object' ? v : {} }, () => {})
        priv.doc('chiefReports').onSnapshot(d => {
          const v = d.exists ? d.data() : null
          chiefReports.value = Array.isArray(v?.list) ? v.list : []
          chiefPatterns.value = Array.isArray(v?.patterns) ? v.patterns : []
          chiefMeta.value = { checkedAt: v?.checkedAt, nextAt: v?.nextAt, running: !!v?.running, error: v?.error }
        }, () => {})
        priv.doc('usage').onSnapshot(d => { const v = d.exists ? d.data() : null; usage.value = v?.flows && typeof v.flows === 'object' ? v as unknown as UsageDoc : { flows: {} } }, () => {})
        priv.doc('stock').onSnapshot(d => { const v = d.exists ? d.data() : null; stock.value = Array.isArray(v?.items) && Array.isArray(v?.places) ? v as unknown as StockDoc : null }, () => {})
        priv.doc('cook').onSnapshot(d => { const v = d.exists ? d.data() : null; cook.value = Array.isArray(v?.recipes) ? v as unknown as CookDoc : null }, () => {})
        deputyRef = priv.doc('deputy')
        deputyRef.onSnapshot(d => { deputyOn.value = !!(d.exists && d.data()?.on === true) }, () => {})
        priv.doc('flows').onSnapshot(d => { const v = d.exists ? d.data()?.list : null; flows.value = Array.isArray(v) ? v : [] }, () => {})
      }
    }
    const sub = (c: 'members' | 'desk' | 'lounge') => (col: CollectionRef) => col.onSnapshot(snap => {
      const next: Raw = {}
      snap.docs.forEach(d => { next[d.id] = d.data() })
      raw.value = { ...raw.value, [c]: next }
      const ids = Object.keys(raw.value.members).filter(k => k !== 'host')
      if (user && ids.length) user.profiles(ids).then(ps => {
        profileNames.value = { ...profileNames.value, ...Object.fromEntries(Object.entries(ps).map(([k, p]) => [k, p.name || ''])) }
      }).catch(() => {})
    }, () => {})
    ;(['members', 'desk', 'lounge'] as const).forEach(c => sub(c)(dbx.collection(c)))
    if (owner) dbx.collection('requests').onSnapshot(snap => {
      const next: Record<string, ReqDoc> = {}
      snap.docs.forEach(d => { next[d.id] = d.data() })
      reqs.value = next
    }, () => {})
    else if (id) dbx.collection('requests').doc(id).onSnapshot(d => { reqs.value = d.exists ? { [id!]: d.data() } : {} }, () => {})
    status.value = 'ready'
    // 局長第一次進來：自動登記名字
    if (owner) setTimeout(async () => {
      if (raw.value.members.host) return
      let nm = ''
      try { nm = user ? await user.name() : '' } catch { /* ignore */ }
      await saveMember({ nick: (nm || '局長').slice(0, 20) })
    }, 1500)
    return { owner }
  }

  const sample = (prompt: string, opts?: Record<string, unknown>) => {
    if (!sampleFn) return Promise.reject(Object.assign(new Error('no sample'), { code: 'not_granted' }))
    return sampleFn(prompt, opts as any)
  }
  function disableSample() { hasSample.value = false }

  return {
    status, myKey, myId, hasSample, raw, reqs, secretItems, profileNames, guestPreview, lastSeen, muted, customDepts, hiddenDepts, deptList,
    lockDoc, lockLoaded, hasPin, isUnlocked, doorState, touch,
    projects, addProject, closeProject, reopenProject, requestGithub, completeStep,
    chiefRepos, chiefReports, chiefPatterns, chiefMeta, saveChiefRepos, flows, stock, cook, usage, flowsKey, deputyOn, setDeputy,
    members, me, hostM, isHost, reqKey, myReq, visibleMsgs, unread, waitingCount, coinsEarned,
    memberName, toLabel, speaker, recentEvents, usedToday,
    saveMember, saveDesk, setItemStatus, addItem, sendMsg, sendEvent, saveReq, setReqStatus, sendRequest,
    addDept, removeDept, deptStaff,
    setMuted, markLoungeSeen, setPreview, setUnlocked, setPin, checkPin, connect, sample, disableSample,
  }
})

// 開發時改 store 不用整頁重整（沒有這行，HMR 後舊的 store 實例會繼續用舊程式）
if (import.meta.hot) import.meta.hot.accept(acceptHMRUpdate(useOfficeStore, import.meta.hot))
