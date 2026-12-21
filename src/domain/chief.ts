// 科長的規則（純函式，前後端共用）：讀 PR 說明裡的步驟、解析 AI 的 review、判斷能不能請求合併
import type { ChiefIssue, ChiefReport } from './types'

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
export const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$|(^|\/)(dist|build|coverage)\/|\.min\.(js|css)$|\.map$/
/** 把 diff 裡自動產生的檔案拿掉，回傳剩下的 diff 和略過了哪些檔案 */
export function skipGenerated(diff: string): { diff: string; skipped: string[] } {
  const parts = diff.split(/^(?=diff --git )/m), skipped: string[] = []
  const kept = parts.filter(p => {
    const m = /^diff --git a\/(\S+) b\/(\S+)/.exec(p)
    if (m && GENERATED.test(m[2])) { skipped.push(m[2]); return false }
    return true
  })
  return { diff: kept.join(''), skipped }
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

/** 解析 AI 回的 review（要求是 JSON，但 AI 常常會多包一層文字或 ```） */
export function parseReview(text: string): { ok: boolean; summary: string; issues: ChiefIssue[] } {
  const s = text.indexOf('{'), e = text.lastIndexOf('}')
  if (s < 0 || e <= s) throw new Error('AI 的回覆不是約定的格式')
  let j: any
  try { j = JSON.parse(text.slice(s, e + 1)) } catch { throw new Error('AI 的回覆不是約定的格式') }
  const issues: ChiefIssue[] = (Array.isArray(j.issues) ? j.issues : [])
    .filter((x: any) => x && typeof x.body === 'string' && x.body.trim())
    .map((x: any) => ({ path: String(x.path || ''), ...(Number.isInteger(x.line) && x.line > 0 && { line: x.line }), body: String(x.body).trim() }))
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
export function gateOf(r: Pick<ChiefReport, 'verdict'>, pr: { isDraft: boolean; mergeable: string; ci: string }) {
  if (!r.verdict) return { state: 'reviewing' as const, reasons: [] }
  if (!r.verdict.ok) return { state: 'issues' as const, reasons: [] }
  const reasons: string[] = []
  if (r.verdict.truncated) reasons.push('改動太大，科長沒辦法完整看完，請拆成小一點的 PR')
  if (pr.isDraft) reasons.push('這是草稿 PR（Draft），作者還沒寫完')
  if (pr.mergeable === 'CONFLICTING') reasons.push('跟目標分支有衝突，要先解')
  else if (pr.mergeable !== 'MERGEABLE') reasons.push('GitHub 還在計算能不能合併，下次檢查再看')
  if (pr.ci === 'fail') reasons.push('CI 沒過')
  if (pr.ci === 'pending') reasons.push('CI 還在跑')
  return reasons.length ? { state: 'blocked' as const, reasons } : { state: 'request' as const, reasons }
}

/** 還在進行中、需要局長注意的報告 */
export const isOpenReport = (r: ChiefReport) => !['merged', 'closed'].includes(r.state)
export const chiefCounts = (list: ChiefReport[], dept?: string) => {
  const mine = list.filter(r => (!dept || r.dept === dept) && isOpenReport(r))
  return { request: mine.filter(r => r.state === 'request').length, issues: mine.filter(r => r.state === 'issues').length, open: mine.length }
}
