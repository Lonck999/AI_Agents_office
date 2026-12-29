// 純資料規則：沒有 Vue、沒有 Three.js，引擎和元件共用
import type { Grade, Item, Member, Project, ReqDoc, ReqItem, Step } from './types'

export const PAGE_URL = 'https://claude.ai/artifact/YTJRRTvt9PNNocdBcPktu1'
export const HOUR = 3600e3
export const SOFT = 24 // 等滿 24 小時舉手
export const LATE = 72 // 等滿 72 小時變紅

export const fmt = (iso: string) => {
  try { return new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) }
  catch { return '' }
}
export function waitH(a: Pick<Item, 'status' | 'updated'>) {
  if (a.status && a.status !== 'pending') return 0
  const t = Date.parse(a.updated)
  return isNaN(t) ? 0 : Math.max(0, (Date.now() - t) / HOUR)
}
export function waitLabel(h: number) {
  if (h < 1) return '剛剛'
  if (h < 24) return Math.floor(h) + ' 小時'
  return Math.floor(h / 24) + ' 天'
}
export const activeItems = (m: Pick<Member, 'items'>) =>
  (m.items || []).filter(a => a.status !== 'confirmed' && a.status !== 'dismissed')

// 科室：七個內建（可隱藏）+ 使用者自己新增的（都存在私人資料 data/users/<id>/floors），「其他」永遠在最後
export const BASE_DEPTS = ['工作', '遊戲', '副業', '家庭', '學習', '財務', '知識']
export const OTHER_DEPT = '其他'
export const DEPTS = [...BASE_DEPTS, OTHER_DEPT]
/** 新專案的名稱／說明檢查，沒問題回傳 '' */
export function projectError(name: string, desc: string, names: string[]) {
  if (!name) return '要有專案名稱。'
  if (name.length > 30) return '專案名稱最多 30 個字。'
  if (/[\\/"]/.test(name)) return '專案名稱不能有 \\ / " 這幾個符號（GitHub 會出問題）。'
  if (names.includes(name)) return `已經有「${name}」這個專案了。`
  if (!desc) return '要寫專案說明。'
  if (desc.length > 300) return '專案說明最多 300 個字。'
  return ''
}
/** GitHub repo 名稱：英數、- _ .，最多 100 字 */
export function repoNameError(name: string) {
  if (!name) return '要有 repo 名稱（英文）。'
  if (name.length > 100) return 'repo 名稱最多 100 個字。'
  if (!/^[A-Za-z0-9._-]+$/.test(name) || /^\.+$/.test(name)) return 'repo 名稱只能用英文字母、數字和 - _ . 這幾個符號。'
  return ''
}
/** 從專案名稱猜一個 repo 名稱：取英數字，空白換成 -；全中文就留空讓使用者自己取 */
export const suggestRepoName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
/** 步驟進度：完成幾個 / 總共幾個（已暫停的不算在分母） */
export function stepProgress(steps: { status: string }[] = []) {
  const all = steps.filter(s => s.status !== '已暫停')
  return { done: all.filter(s => s.status === '完成').length, total: all.length }
}
/**
 * 佈告欄「動態」的一行：專案現在做到哪、什麼時候要完成。
 * 現在＝第一個進行中的步驟，沒有就是下一個未進行的；完成日＝所有步驟裡最晚的目標日。
 */
export function projectStatus(steps: { title: string; status: string; target?: string }[] = [], today = new Date().toISOString().slice(0, 10)) {
  const { done, total } = stepProgress(steps)
  const doing = steps.find(s => s.status === '進行中')
  const next = steps.find(s => s.status === '未進行')
  const now = !total ? '還沒有步驟' : done === total ? '步驟全部完成' : doing ? `進行中：${doing.title}` : next ? `下一步：${next.title}` : '暫停中'
  const due = steps.map(s => s.target).filter((x): x is string => !!x).sort().pop()
  const md = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`
  const late = !!due && due < today && done < total
  const daysLate = late ? Math.round((Date.parse(today) - Date.parse(due!)) / 864e5) : 0
  const when = !due ? '還沒排完成日' : late ? `原訂 ${md(due)} 完成，已超過 ${daysLate} 天` : done === total && total ? `${md(due)} 完成` : `預計 ${md(due)} 完成`
  return { now, when, due, late, done, total }
}
// ---------- 任務牆：專案裡還沒做完的步驟，越急等級越高、賺越多 ----------
const DAY = 864e5
export const todayStr = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)
/** 離目標日還有幾天（負的是已經超過）；沒排目標日回傳 null */
export const daysLeft = (target?: string, today = todayStr()) => (target ? Math.round((Date.parse(target) - Date.parse(today)) / DAY) : null)
/** 急迫程度 → 等級：超過 SS、2 天內 S、6 天內 A、13 天內 B，其他（含沒排日期）C */
export function urgencyGrade(target?: string, today = todayStr()): Grade {
  const d = daysLeft(target, today)
  return GR[d == null ? 'C' : d < 0 ? 'SS' : d <= 2 ? 'S' : d <= 6 ? 'A' : d <= 13 ? 'B' : 'C']
}
export const dueText = (target?: string, today = todayStr()) => {
  const d = daysLeft(target, today)
  return d == null ? '沒排完成日' : d < 0 ? `超過 ${-d} 天` : d === 0 ? '今天要完成' : `剩 ${d} 天`
}
export interface Task { p: Project; s: Step; i: number; g: Grade; days: number | null }
/** 進行中專案裡未進行／進行中的步驟（已暫停的不算），照等級、再照日期排 */
export function projectTasks(list: Project[] = [], today = todayStr()): Task[] {
  return list.filter(p => p.status === 'open').flatMap(p => (p.steps || []).map((s, i) => ({ p, s, i }))
    .filter(t => t.s.status === '未進行' || t.s.status === '進行中')
    .map(t => ({ ...t, g: urgencyGrade(t.s.target, today), days: daysLeft(t.s.target, today) })))
    .sort((a, b) => a.g.i - b.g.i || (a.days ?? 1e9) - (b.days ?? 1e9))
}
/**
 * 任務牆分四欄：未進行、進行中、已超時（過了目標日還沒做完）、已完成（只有今天完成的；隔天就收進檔案室）
 */
export function wallBuckets(list: Project[] = [], today = todayStr()) {
  const open = projectTasks(list, today)
  const late = open.filter(t => (t.days ?? 0) < 0)
  const rest = open.filter(t => (t.days ?? 0) >= 0)
  const done = list.filter(p => p.status === 'open').flatMap(p => (p.steps || []).map((s, i) => ({ p, s, i })))
    .filter(t => t.s.status === '完成' && !!t.s.doneAt && todayStr(new Date(t.s.doneAt)) === today)
    .map(t => ({ ...t, g: urgencyGrade(t.s.target, today), days: daysLeft(t.s.target, today) }))
    .sort((a, b) => (b.s.doneAt || '').localeCompare(a.s.doneAt || ''))
  return { todo: rest.filter(t => t.s.status === '未進行'), doing: rest.filter(t => t.s.status === '進行中'), late, done }
}
/** 檔案室：完成的步驟（今天完成的還掛在任務牆，不算），新的在前 */
export function archivedSteps(list: Project[] = [], today = todayStr()) {
  return list.flatMap(p => (p.steps || []).map((s, i) => ({ p, s, i })))
    .filter(t => t.s.status === '完成' && !(t.s.doneAt && todayStr(new Date(t.s.doneAt)) === today))
    .sort((a, b) => (b.s.doneAt || b.s.target || '').localeCompare(a.s.doneAt || a.s.target || ''))
}
/** 專案步驟賺到的金幣（完成時記下來的） */
export const projectCoins = (list: Project[] = []) => list.reduce((n, p) => n + (p.steps || []).reduce((a, s) => a + (s.coins || 0), 0), 0)

export const MAX_CUSTOM_DEPTS = 10
export const DEPTC: Record<string, number> = {
  工作: 0x4a6fa5, 遊戲: 0x6f9a52, 副業: 0xc98aa0, 家庭: 0xd39a5f, 學習: 0x3f8f7a, 財務: 0xb8973a, 知識: 0x7a6aa8, 其他: 0x8d877e,
}
// 新增科室的顏色：用名字雜湊挑，同名永遠同色
const EXTRA_COLORS = [0x5b8fa8, 0xa8685b, 0x6b8f4e, 0x9a6bb0, 0xc27a4a, 0x4f8a80, 0xb5677d, 0x8a7f3a]
export function deptList(custom: string[] = [], hidden: string[] = []) {
  return [...BASE_DEPTS.filter(n => !hidden.includes(n)), ...custom.filter((n, i) => n && n !== OTHER_DEPT && !BASE_DEPTS.includes(n) && custom.indexOf(n) === i), OTHER_DEPT]
}
export const deptColor = (name: string) => DEPTC[name] ?? EXTRA_COLORS[strHash(name) % EXTRA_COLORS.length]
/** 案件的科室不在清單裡就算「其他」 */
export const deptOf = (dept: string | undefined, list: string[]) => (dept && list.includes(dept) ? dept : OTHER_DEPT)
/** 新科室名稱檢查：回傳錯誤訊息，沒問題回 '' */
export function deptNameError(name: string, list: string[], customCount: number) {
  if (!name) return '幫新科室取個名字。'
  if (name.length > 8) return '名字最多 8 個字。'
  if (/[\/:]/.test(name)) return '名字不能有 / \\ : 這些符號。'
  if (list.includes(name)) return `「${name}」已經有了。`
  if (customCount >= MAX_CUSTOM_DEPTS) return `最多只能新增 ${MAX_CUSTOM_DEPTS} 個科室。`
  return ''
}
export const kindText: Record<string, string> = { chat: 'Claude 對話', code: 'Claude Code', codex: 'Codex', chatgpt: 'AI 工作' }

// 動物：用 id 算，同一位永遠同一種
export function strHash(t: string) {
  let h = 2166136261
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export const ANIMALS = ['bear', 'bunny', 'shiba', 'cat', 'penguin'] as const
export const ANIMAL_NAME: Record<string, string> = { bear: '熊', bunny: '兔子', shiba: '柴犬', cat: '貓咪', penguin: '企鵝' }
export function animalOf(id: string) {
  const h = strHash(String(id || ''))
  return { animal: ANIMALS[h % ANIMALS.length], shade: (h >>> 4) % 3 }
}

// 交流區快速互動
export const GIFTS: Record<string, { n: string }> = {
  coffee: { n: '咖啡' }, cake: { n: '小蛋糕' }, flower: { n: '花束' }, carrot: { n: '紅蘿蔔' }, tea: { n: '熱茶' }, cookie: { n: '餅乾' },
}
export const EV: Record<string, { n: string; cap: number }> = {
  hello: { n: '打招呼', cap: 5 }, gift: { n: '送小禮物', cap: 3 }, cheer: { n: '恭喜', cap: 3 }, match: { n: '約午休猜拳', cap: 1 },
}
export const HANDS = ['石頭', '剪刀', '布']
export const dayKey = (iso: string) => { const d = new Date(iso); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() }

// 任務牆
export const REQ_LABEL: Record<string, string> = { waiting: '排隊中', working: '處理中', done: '完成了', closed: '已結案' }
export const GRADES: [string, string, number, string][] = [
  ['SS', '超級重要', 300, '#7a3cc2'], ['S', '很重要', 120, '#c8442f'], ['A', '重要', 60, '#d9733b'], ['B', '比較重要', 30, '#3f6fb5'], ['C', '不急', 10, '#6f7c6c'],
]
const GR: Record<string, Grade> = Object.fromEntries(GRADES.map(([k, n, c, col], i) => [k, { k, n, c, col, i }]))
export const gradeOf = (x?: { grade?: string }) => GR[x?.grade ?? ''] || GR.B
export const byGrade = (a: ReqItem, b: ReqItem) =>
  gradeOf(a).i - gradeOf(b).i || Number(a.status === 'done') - Number(b.status === 'done') || (a.at || '').localeCompare(b.at || '')
export const openReqItems = (d?: ReqDoc) => (d?.items || []).filter(x => x.status !== 'closed')

export const newId = (n = 8) => Math.random().toString(36).slice(2, 2 + n)
export const coinsOf = (reqs: Record<string, ReqDoc>) =>
  Object.values(reqs).reduce((s, d) => s + (d.items || []).filter(x => x.doneAt).reduce((a, x) => a + gradeOf(x).c, 0), 0)
