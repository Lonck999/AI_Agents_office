export type Status = 'pending' | 'running' | 'confirmed' | 'dismissed'
export type Kind = 'chat' | 'code' | 'codex' | 'chatgpt'
export interface Item { id: string; title?: string; kind: Kind; dept?: string; status: Status; updated: string; manual?: boolean }
export interface Msg { id: string; at: string; to: string; as: string; ai?: string; text: string; type?: string; gift?: string; from?: string }
export interface Member { key: string; idx: number; host: boolean; nick: string; items: Item[]; msgs: Msg[] }
export type ReqStatus = 'waiting' | 'working' | 'done' | 'closed'
export interface ReqItem { id: string; text: string; at: string; status: ReqStatus; grade?: string; result?: string; doneAt?: string }
export interface ReqDoc { nick?: string; email?: string; items: ReqItem[]; updatedAt?: string }
export interface Grade { k: string; n: string; c: number; col: string; i: number }
export type DoorState = 'loading' | 'unset' | 'open' | 'locked'
export interface LockDoc { salt: string; hash: string; setAt?: string }
export interface DeskObj { a: Item; m: Member }

// ---------- 佈告欄的專案（私人資料 data/users/<id>/projects） ----------
/** 步驟的狀態，跟 GitHub 專案「工作任務時間表」的 Status 欄位一樣 */
export type StepStatus = '未進行' | '進行中' | '完成' | '已暫停'
/** 一個步驟 = GitHub 上一張 issue（標題「專案名稱 - 步驟」、Start date、Target date） */
export interface Step {
  title: string; status: StepStatus; start?: string; target?: string; url?: string
  /** 完成的時間和當時賺到的金幣（照完成那一刻有多急來算，之後不會變） */
  doneAt?: string; coins?: number
  /** 在任務牆按了完成，等 Claude 同步時把 GitHub 的 Status 也改成完成 */
  push?: boolean
}
export interface Project {
  id: string; name: string; desc: string
  status: 'open' | 'closed'; createdAt: string; closedAt?: string
  /** requested：在佈告欄按了「連上 GitHub」，等 Claude 同步時去 GitHub 建；linked：建好了 */
  github?: { state: 'requested' | 'linked'; url?: string; syncedAt?: string }
  steps?: Step[]
  /** 本機版：專案屬於哪個科室（那個科室的科長管它的 PR） */
  dept?: string
  /** 本機版：要建的 repo 名稱（只有名稱，不含擁有者）；建好後記在 repo */
  repoName?: string
  repo?: { full: string; url: string }
}
export interface ProjectsDoc { list: Project[]; updatedAt?: string }

// ---------- 科長：Code Review 和合併 PR ----------
export type ChiefState = 'reviewing' | 'issues' | 'blocked' | 'request' | 'merging' | 'merged' | 'closed' | 'error'
export interface ChiefIssue { path: string; line?: number; body: string }
export interface ChiefReport {
  id: string // owner/repo#number
  dept: string
  repo: string
  number: number
  title: string
  url: string
  author: string
  branch: string
  base: string
  sha: string // 科長看的那一版（PR 最新的 commit）
  state: ChiefState
  /** AI 看完的結論：ok = 完全沒問題 */
  verdict?: { ok: boolean; summary: string; issues: ChiefIssue[]; truncated?: boolean }
  /** 擋住合併的原因（衝突、CI、草稿…） */
  reasons?: string[]
  ci?: 'pass' | 'fail' | 'pending' | 'none'
  /** PR 說明裡寫的「步驟：專案 - 步驟」 */
  step?: { project: string; title: string }
  reviewPosted?: boolean
  reviewedAt?: string
  mergedAt?: string
  note?: string // 合併後的補充（分支改名、步驟完成），或錯誤訊息
  updatedAt: string
}
export interface ChiefReposDoc { repos: Record<string, string[]>; updatedAt?: string }
export interface ChiefReportsDoc { list: ChiefReport[]; checkedAt?: string; nextAt?: string; running?: boolean; error?: string; updatedAt?: string }
