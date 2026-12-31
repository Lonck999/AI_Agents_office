// 科長的規則（純函式，前後端共用）：讀 PR 說明裡的步驟、解析 AI 的 review、判斷能不能請求合併
import type { ChiefIssue, ChiefPattern, ChiefReport } from './types'

/** 合併後分支改的名字 */
export const mergedBranchName = (branch: string) => `(已合併)${branch}`

/** PR 說明裡的「步驟：專案名稱 - 步驟」（冒號全形半形都可以） */
export function parseStepRef(body: string | undefined | null) {
  const m = (body || '').match(/^\s*步驟\s*[:：]\s*(.+?)\s*$/m)
  if (!m) return undefined
  const i = m[1].indexOf(' - ')
  if (i < 1) return undefined
  const project = m[1].slice(0, i).trim(), title = m[1].slice(i + 3).trim()
  return project && title ? { project, title } : undefined
}

/** 從 diff 找出每個檔案「新版本」可以留言的行號（新增行和前後文） */
/** 自動產生的檔案（lock 檔、打包結果）：審 PR 不用看，留著只會把 diff 撐爆被截斷 */
export const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$|(^|\/)(dist|build|coverage)\/|(^|\/)assets\/[^/]+-[\w-]{8}\.(js|css)$|\.min\.(js|css)$|\.map$/
// 美術交件的產出：SVG 圖、docs/design/ 的預覽頁和動作表（由 docs/design/tools 產生，設計師驗收過）
const ART = /\.svg$|(^|\/)docs\/design\/(index\.html|motion\.json)$/
// SVG 也能夾帶程式：有這些就照樣送審
const ACTIVE_SVG = /<script|<foreignObject|javascript:|\son[a-z]+\s*=/i
/** 把 diff 裡自動產生的檔案和美術圖拿掉，回傳剩下的 diff 和略過了哪些檔案；圖很多，同資料夾的合成一項 */
export function skipGenerated(diff: string): { diff: string; skipped: string[] } {
  const parts = diff.split(/^(?=diff --git )/m), skipped: string[] = [], art = new Map<string, number>()
  const kept = parts.filter(p => {
    const m = /^diff --git a\/(\S+) b\/(\S+)/.exec(p)
    if (m && GENERATED.test(m[2])) { skipped.push(m[2]); return false }
    if (m && ART.test(m[2]) && !(m[2].endsWith('.svg') && ACTIVE_SVG.test(p))) {
      if (m[2].endsWith('.svg')) { const dir = m[2].slice(0, m[2].lastIndexOf('/') + 1); art.set(dir, (art.get(dir) || 0) + 1) } else skipped.push(m[2])
      return false
    }
    return true
  })
  for (const [dir, n] of art) skipped.push(`${dir}*.svg（${n} 張圖）`)
  return { diff: kept.join(''), skipped }
}

/** 科長要讀的專案規則檔（有就附上） */
export const RULE_FILES = ['CLAUDE.md', 'AGENTS.md', 'docs/review-rules.md']

// 宣告的寫法：function、const 箭頭函式、class、export 的型別，以及 Python、Go
const DECL = [
  /\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/g,
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/g,
  /\bclass\s+([A-Za-z_$][\w$]*)/g,
  /\bexport\s+(?:declare\s+)?(?:interface|type|enum|const|let)\s+([A-Za-z_$][\w$]*)/g,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/g,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/g,
]
/** 太常見、搜了只會撈到一堆無關結果的名字 */
const COMMON = new Set(['get', 'set', 'run', 'main', 'init', 'index', 'default', 'data', 'props', 'emit', 'setup', 'render', 'handler', 'test', 'it', 'describe', 'readFile', 'writeFile', 'fetch', 'then', 'catch', 'log', 'map', 'filter', 'reduce', 'push', 'join', 'split'])

/** diff 裡被改到（新增、修改、刪掉）的函式、類別、型別名稱，照出現順序，最多 max 個 */
export function changedSymbols(diff: string, max = 12): string[] {
  const out: string[] = []
  const add = (s: string) => { if (s.length >= 3 && !COMMON.has(s) && !out.includes(s)) out.push(s) }
  for (const raw of diff.split('\n')) {
    let text: string | null = null
    if ((raw.startsWith('+') && !raw.startsWith('+++')) || (raw.startsWith('-') && !raw.startsWith('---'))) text = raw.slice(1)
    else if (raw.startsWith('@@')) text = raw.replace(/^@@[^@]*@@\s?/, '') // hunk 標頭後面那段是所在的函式
    if (!text) continue
    for (const re of DECL) for (const m of text.matchAll(re)) add(m[1])
  }
  return out.slice(0, max)
}

/** git grep 找到的用法，整理成給科長看的一段文字；超過 cap 個字就不再附 */
export function relatedText(hits: { symbol: string; out: string }[], cap = 24_000) {
  let text = '', used: string[] = [], count = 0, cut = false
  for (const h of hits) {
    const body = h.out.trim()
    if (!body) continue
    const block = `### ${h.symbol}\n${body.length > 3000 ? body.slice(0, 3000) + '\n…（太多，後面沒附）' : body}\n\n`
    if (text.length + block.length > cap) { cut = true; break }
    text += block; used.push(h.symbol)
    count += body.split('\n').filter(l => /^[^\s:-][^:]*:\d+:/.test(l)).length
  }
  return { text: text.trim(), used, count, cut }
}

export function diffLines(diff: string) {
  const files = new Map<string, Set<number>>()
  let cur: Set<number> | null = null, line = 0
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git')) { cur = null; continue }
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).trim()
      cur = p === '/dev/null' ? null : new Set()
      if (cur) files.set(p.replace(/^b\//, ''), cur)
      continue
    }
    const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (h) { line = Number(h[1]); continue }
    if (!cur || raw.startsWith('--- ') || raw.startsWith('\\')) continue
    if (raw.startsWith('+') || raw.startsWith(' ')) { cur.add(line); line++ }
  }
  return files
}

/** 科長意見的分類（other 不拿來找重複） */
export const ISSUE_KINDS: Record<string, string> = {
  bug: '程式錯誤', spec: '不符規格', rule: '違反專案規則', caller: '改了沒跟著改其他地方', error: '錯誤處理',
  security: '資安', data: '資料遺失或錯亂', perf: '效能', test: '缺測試', other: '其他',
}
/** 同一類意見出現在幾個 PR 就問局長要不要寫成規則 */
export const PATTERN_AT = 3
const MAX_SAMPLES = 6

/** 把這次 review 的意見算進「重複出現的意見」；回傳新的清單和這次剛到門檻、要問局長的 */
export function tallyPatterns(list: ChiefPattern[], r: { repo: string; dept: string; number: number; issues: ChiefIssue[] }, at: string) {
  const out = list.map(p => ({ ...p })), due: ChiefPattern[] = []
  const kinds = [...new Set(r.issues.map(i => i.kind || 'other'))].filter(k => k !== 'other' && ISSUE_KINDS[k])
  for (const kind of kinds) {
    let p = out.find(x => x.repo === r.repo && x.kind === kind)
    if (!p) { p = { repo: r.repo, dept: r.dept, kind, prs: [], samples: [], updatedAt: at }; out.push(p) }
    if (p.prs.includes(r.number)) continue
    p.prs = [...p.prs, r.number]
    const body = r.issues.find(i => (i.kind || 'other') === kind)!.body
    p.samples = [...p.samples, { pr: r.number, body: body.slice(0, 500) }].slice(-MAX_SAMPLES)
    p.updatedAt = at
    if (!p.status && p.prs.length >= PATTERN_AT) { p.status = 'asked'; due.push(p) }
  }
  return { list: out, due }
}

/** 解析 AI 回的 review（要求是 JSON，但 AI 常常會多包一層文字或 ```） */
export function parseReview(text: string): { ok: boolean; summary: string; issues: ChiefIssue[] } {
  const s = text.indexOf('{'), e = text.lastIndexOf('}')
  if (s < 0 || e <= s) throw new Error('AI 的回覆不是約定的格式')
  let j: any
  try { j = JSON.parse(text.slice(s, e + 1)) } catch { throw new Error('AI 的回覆不是約定的格式') }
  const issues: ChiefIssue[] = (Array.isArray(j.issues) ? j.issues : [])
    .filter((x: any) => x && typeof x.body === 'string' && x.body.trim())
    .map((x: any) => ({ path: String(x.path || ''), ...(Number.isInteger(x.line) && x.line > 0 && { line: x.line }), body: String(x.body).trim(), ...(typeof x.kind === 'string' && ISSUE_KINDS[x.kind] && { kind: x.kind }) }))
  const summary = String(j.summary || '').trim()
  if (!summary) throw new Error('AI 沒有寫報告內容')
  // 有任何問題就不算「完全沒問題」
  return { ok: j.ok === true && issues.length === 0, summary, issues }
}

/** CI 狀態：GitHub statusCheckRollup → pass / fail / pending / none */
export function ciOf(rollup: any[] | null | undefined): 'pass' | 'fail' | 'pending' | 'none' {
  if (!rollup?.length) return 'none'
  let pending = false
  for (const c of rollup) {
    if (c.__typename === 'StatusContext' || c.state) {
      if (['FAILURE', 'ERROR'].includes(c.state)) return 'fail'
      if (['PENDING', 'EXPECTED'].includes(c.state)) pending = true
    } else {
      if (c.status && c.status !== 'COMPLETED') { pending = true; continue }
      if (['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(c.conclusion)) return 'fail'
    }
  }
  return pending ? 'pending' : 'pass'
}

/** AI 看完之後，決定這份報告的狀態：有問題 → issues；沒問題但被擋 → blocked；全部過 → request（請求合併） */
/**
 * local：沒設 CI 時科長自己跑測試的結果（#16）。undefined＝不適用（有 CI，或這個科長不跑）；null＝該跑還沒跑
 */
export function gateOf(r: Pick<ChiefReport, 'verdict'>, pr: { isDraft: boolean; mergeable: string; ci: string; local?: { ok: boolean; broken?: boolean } | null }) {
  if (!r.verdict) return { state: 'reviewing' as const, reasons: [] }
  if (!r.verdict.ok) return { state: 'issues' as const, reasons: [] }
  const reasons: string[] = []
  if (r.verdict.truncated) reasons.push('改動太大，科長沒辦法完整看完，請拆成小一點的 PR')
  if (pr.isDraft) reasons.push('這是草稿 PR（Draft），作者還沒寫完')
  if (pr.mergeable === 'CONFLICTING') reasons.push('跟目標分支有衝突，要先解')
  else if (pr.mergeable !== 'MERGEABLE') reasons.push('GitHub 還在計算能不能合併，下次檢查再看')
  if (pr.ci === 'fail') reasons.push('CI 沒過')
  if (pr.ci === 'pending') reasons.push('CI 還在跑')
  if (pr.local === null) reasons.push('沒設 CI，科長還沒自己跑過測試')
  else if (pr.local && !pr.local.ok) reasons.push(pr.local.broken ? '沒設 CI，科長要自己跑測試但跑不起來，下次檢查再試' : '沒設 CI，科長自己跑測試沒過')
  return reasons.length ? { state: 'blocked' as const, reasons } : { state: 'request' as const, reasons }
}

/** 還在進行中、需要局長注意的報告 */
export const isOpenReport = (r: ChiefReport) => !['merged', 'closed'].includes(r.state)
export const chiefCounts = (list: ChiefReport[], dept?: string) => {
  const mine = list.filter(r => (!dept || r.dept === dept) && isOpenReport(r))
  return { request: mine.filter(r => r.state === 'request').length, issues: mine.filter(r => r.state === 'issues').length, open: mine.length }
}
