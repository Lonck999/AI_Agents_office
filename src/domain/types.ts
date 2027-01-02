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
export interface ChiefIssue { path: string; line?: number; body: string; /** 哪一類（ISSUE_KINDS），用來找重複出現的意見 */ kind?: string }
/** 同一類意見在同一個 repo 出現在好幾個 PR：問局長要不要寫成規則 */
export interface ChiefPattern {
  repo: string; dept: string; kind: string
  /** 出現過的 PR 編號（同一個 PR 改好幾輪只算一次） */
  prs: number[]
  samples: { pr: number; body: string }[]
  /** asked＝等局長決定；writing＝在寫規則、開 PR；done＝規則 PR 開好了；dismissed＝局長說不用 */
  status?: 'asked' | 'writing' | 'done' | 'dismissed'
  rulePr?: string; note?: string; updatedAt: string
}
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
  verdict?: { ok: boolean; summary: string; issues: ChiefIssue[]; truncated?: boolean; /** 這次除了 diff 還看了什麼（規則檔、相關程式碼） */ context?: string[] }
  /** 擋住合併的原因（衝突、CI、草稿…） */
  reasons?: string[]
  ci?: 'pass' | 'fail' | 'pending' | 'none'
  /** 沒設 CI 時科長自己在沙盒對這一版跑的 install → build → test；sha 跟 PR 最新的不同就作廢 */
  tested?: { sha: string; ok: boolean; out: string; dirs: string[]; at: string; /** 沙盒或 clone 出問題，不是程式的錯，下次再試 */ broken?: boolean }
  /** PR 說明裡寫的「步驟：專案 - 步驟」 */
  step?: { project: string; title: string }
  reviewPosted?: boolean
  /** 不用問局長、科長自己合併（樓層範本 gates.merge＝false，而且局長玩過這一版） */
  auto?: boolean
  reviewedAt?: string
  mergedAt?: string
  note?: string // 合併後的補充（分支改名、步驟完成），或錯誤訊息
  updatedAt: string
}
export interface ChiefReposDoc { repos: Record<string, string[]>; updatedAt?: string }
export interface ChiefReportsDoc { list: ChiefReport[]; patterns?: ChiefPattern[]; checkedAt?: string; nextAt?: string; running?: boolean; error?: string; updatedAt?: string }

// ---------- 工作流程：分類 → PM → SA（本機版，後端寫，前端只讀） ----------
export type FlowStage =
  | 'sort' // 分類角色在問問題
  | 'repo' // 分類完，等局長確認科室和 repo 名稱
  | 'creating' // 建 repo、GitHub 卡片中
  | 'pm-ask' // PM 在交流區問需求，等局長回
  | 'brief' // PM 的說明寫好了，等局長同意（遊戲科）
  | 'sa-plan' // SA 規劃中
  | 'sa-ask' // SA 有疑問，PM 在交流區問局長
  | 'review' // 架構好了，等局長同意
  | 'approved' // 局長同意架構（第 2 階段從這裡接）
  | 'dev' // 第 2 階段：設計、訂規格、寫程式、自我檢查
  | 'pr-ask' // 寫完了，正在 push 並開 PR（push 失敗就停在這裡，再試一次）
  | 'pr' // PR 開好了，交給科長
  | 'change' // 做完之後回報 bug／加功能：PM 在看
  | 'change-ask' // PM 有問題要問局長
  | 'no-team' // 分到的科室還沒有團隊
export type FlowRole = 'pm' | 'sa' | 'design' | 'db' | 'be' | 'fe' | 'qa'
/** 第 2 階段的角色（qa＝測試員：不寫程式，寫瀏覽器測試步驟，交給遙控用的 Claude Code 照著點） */
export type DevRole = 'design' | 'db' | 'be' | 'fe' | 'qa'
export type DevStatus = 'todo' | 'queued' | 'coding' | 'waiting' | 'checking' | 'done' | 'failed'
/** SA 拆出來的一件工作 */
export interface DevTask {
  id: string; role: DevRole; title: string; detail: string
  /** SA 指派的 skill（局長在 1F 勾過這個角色可以用的） */
  skills?: string[]
  status: DevStatus
  /** 等誰做完才能串接 */
  waitFor?: DevRole
  /** 屬於哪個小功能（設計是整個專案一份，沒有這個欄位） */
  slice?: string
  /** 最近改了哪些檔案、測試結果（點角色看） */
  files?: string[]; test?: { ok: boolean; out: string; at: string }
  /** 正在照這份意見修改（卡住或後端重開時，接著修的時候還要用）；測試員：上一次瀏覽器測試沒過的報告 */
  fixing?: string
  /** 改到別人資料夾、被後端還原的檔案：下一次叫他做事時要告訴他 */
  undone?: string
  /** 時間用完時留給下一輪的交接單；做完 commit 之後就清掉 */
  handoff?: string
  /** 局長說「可以改測試」時的版本：之後從這裡開始比測試有沒有變少 */
  testsFrom?: string
  /** 時間或步數用完、自動接著做過幾次（超過上限才問局長） */
  autoResumes?: number
  /** 這件工作不清楚時回去問過幾次（問給任務的人；問太多次就改問局長） */
  asks?: number
  /** 測試員寫的瀏覽器測試步驟 */
  qa?: QaPlan
  tries?: number; note?: string; startedAt?: string; doneAt?: string
}
/** 測試員寫給操作瀏覽器的人照著做的步驟 */
export interface QaPlan {
  /** 要在哪些資料夾跑哪個 npm script 把網站開起來（照順序） */
  start: { dir: string; script: string; port?: number }[]
  url: string
  steps: { do: string; expect: string }[]
  /** 測的是整合分支的哪一版 */
  sha: string
}
/** SA 切出來的小功能：從資料庫到畫面一次做完，能單獨展示、單獨測試；一個做完才做下一個 */
export interface DevSlice {
  id: string; title: string
  /** 做完後使用者可以做到什麼、怎麼展示 */
  delivers: string; demo: string
  /** 驗收條件（每條至少一個測試） */
  accept: string[]
  /** 要等哪幾個小功能先完成 */
  blockedBy: string[]
  status: 'todo' | 'doing' | 'done'
  /** 設計驗收過了 */
  reviewed?: boolean
  /** 合回整合分支後，後端跑全部測試的結果 */
  test?: { ok: boolean; out: string; at: string }
  doneAt?: string
}
export interface FlowCard {
  id: string; flowId: string; dept: string; from: FlowRole
  kind: 'question' | 'approval'
  text: string
  status: 'open' | 'answered' | 'approved'
  answer?: string
  at: string; answeredAt?: string
  /** 哪一輪問的（同一輪全部回完才往下走） */
  round: string
  /** 按「同意」要做的事：沒寫＝同意架構；slices＝同意切法；review＝科長退太多次，再修一輪；design＝同意設計；continue＝讓卡住／超過上限的任務繼續；push＝push 並開 PR；qa＝瀏覽器測試（同意＝通過，回覆＝沒過的報告）；brief＝同意 PM 的說明；play＝局長自己玩過（同意＝可以，回覆＝要改的） */
  action?: 'review' | 'slices' | 'design' | 'continue' | 'push' | 'qa' | 'brief' | 'play'
  taskId?: string
  /** 副局長可以代為同意的卡片：同一個值的卡片副局長最多代同意幾次，看 server/flow.ts 的 DEPUTY */
  auto?: string
  /** 副局長接手了（Telegram 不用通知局長）；by＝誰同意的 */
  deputy?: boolean; by?: 'deputy'
}
/** 一段動畫：角色走去找另一個角色（visit），或下樓到交流區留言（lounge） */
export interface Beat { id: string; at: string; dept: string; actor: FlowRole; kind: 'visit' | 'lounge'; target?: FlowRole; ask?: boolean
  /** 一趟依序找好幾位（例如 SA 分工作給每個人），全部講完才回座位；有它時 target 是第一位 */
  targets?: FlowRole[] }
/** 第一版做完之後的一次修 bug 或加功能 */
export interface Change {
  /** 第幾次（分支名稱用） */
  n: number
  kind: 'bug' | 'feature'
  text: string
  qa: { q: string; a: string }[]
  /** PM 問過幾輪 */
  rounds: number
  /** PM 問清楚後寫的 */
  title?: string; brief?: string
}
export interface Flow {
  id: string // = 專案 id
  project: string
  stage: FlowStage
  dept?: string
  sort: { msgs: { who: 'ai' | 'me'; text: string }[]; seen?: boolean; proposal?: { dept: string; isNew: boolean; reason: string; repoName: string } }
  pm: { qa: { q: string; a: string }[]; requirements?: string }
  sa: { qa: { q: string; a: string }[]; feedback: string[]; rev: number; plan?: { stack: string; summary: string; arch: string; flow: string } }
  /** 第 2 階段：整合分支和任務 */
  dev?: { branch: string; tasks: DevTask[]; /** 小功能（照先後順序）和現在做到哪一個；舊資料沒有，整個專案當成一個 */ slices?: DevSlice[]; slice?: string; /** 重切時要給 SA 看的上一版和意見 */ sliceAsk?: string; /** 科長退件：看的是哪一版、第幾輪；pending＝還沒分下去修 */ review?: { sha: string; round: number; summary: string; issues: ChiefIssue[]; pending?: boolean }; spec?: boolean; design?: 'todo' | 'review' | 'approved'; /** 局長說先做前幾個：沒做的小功能標題，之後用加功能接著做 */ later?: string[]; /** 規格審查時補的假設（開工前另外審規格，請局長在 PR 確認） */ specNotes?: string[]; /** 局長試玩說可以的那一版（整合分支的 commit） */ played?: string; /** 設計稿裡等局長選的版本（每題一行）；局長直接同意＝照設計師推薦 */ designChoices?: string[]; /** SA 指派給設計師、測試員的 skill（他們的工作不是 SA 切的任務） */ skills?: Partial<Record<DevRole, string[]>>; pr?: string }
  change?: Change
  /** 之前做完的每一批（第一版、每次修改）和它的 PR */
  past?: { title: string; pr: string; done: string[] }[]
  cards: FlowCard[]
  beats: Beat[]
  busy?: string // 後端正在做什麼（給畫面顯示「SA 規劃中…」）
  error?: string
  /** 副局長已經自動重試過的步驟（同一步只自動重試一次）；retrying＝正在自動重試，先不通知局長 */
  autoRetry?: string; retrying?: boolean
  /** 副局長代局長做了什麼（每晚摘要用） */
  deputyLog?: { at: string; text: string }[]
  updatedAt: string
}
export interface FlowsDoc { list: Flow[]; updatedAt?: string }
/** 倉管帳本的一樣東西。days：離到期還有幾天（負的是過期），沒有到期日是 null；noExp：該登記到期日卻沒登記 */
export interface StockItem { id: number; name: string; kind: string; place: string; qty?: string | null; exp?: string | null; note?: string | null; days: number | null; noExp?: boolean }
export interface StockDoc { places: string[]; items: StockItem[]; updatedAt: string }
/** 廚師帳本：一次做菜的檢討（吃起來怎樣、哪裡可以改進、原因、下次怎麼改，沒講的就沒有） */
export interface CookLog { date: string; taste?: string; better?: string; why?: string; next?: string }
/** 一份食譜；logs 照日期排，最舊的在前 */
export interface Recipe { id: number; name: string; serves?: string | null; url?: string | null; note?: string | null; ings: string[]; steps: string[]; logs: CookLog[]; added: string }
export interface CookDoc { recipes: Recipe[]; updatedAt: string }
