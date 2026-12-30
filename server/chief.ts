// 科長：每個科室綁幾個 repo，定時看新的 PR → 用使用者的 AI 做 Code Review → 寫報告給局長
//   有問題：在 GitHub PR 留 review（逐行）；完全沒問題而且沒衝突、CI 過、不是草稿：請求合併
//   局長同意後才用 merge commit 合併，保留分支並改名「(已合併)原名」，PR 說明有寫步驟的話把步驟標完成
import { asUser } from './usage.ts'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Config } from './config.ts'
import { sample } from './ai.ts'
import { run } from './run.ts'
import { noTests, type Verify } from './verify.ts'
import { ISSUE_KINDS, RULE_FILES, changedSymbols, tallyPatterns, ciOf, diffLines, skipGenerated, gateOf, isOpenReport, mergedBranchName, parseReview, parseStepRef, relatedText } from '../src/domain/chief.ts'
import { todayStr, urgencyGrade } from '../src/domain/rules.ts'
import type { ChiefIssue, ChiefPattern, ChiefReport, ChiefReportsDoc, ChiefReposDoc, Project } from '../src/domain/types.ts'

export const CHIEF_EVERY = 60 * 60e3 // 每小時檢查一次
const MAX_DIFF = 450_000 // 超過就只看前面，而且不請求合併（測試待辦清單第一版約 16.6 萬字；打史萊姆第一版扣掉 lock 檔和美術圖約 40 萬字）
const MAX_SPEC = 40_000
const MAX_RULES = 20_000 // 規則檔加起來
const MAX_RELATED = 24_000 // diff 以外的相關程式碼
// git grep 不要找進自動產生的檔案
const GREP_SKIP = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'dist/**', 'build/**', 'coverage/**', '*.min.js', '*.min.css', '*.map']
  .flatMap(g => [`:(exclude,glob)${g}`, `:(exclude,glob)**/${g}`])

/** diff 以外給科長看的東西 */
export interface ReviewExtra { rules?: { path: string; text: string }[]; related?: string; symbols?: string[] }
const MAX_REVIEWS = 8 // 一輪最多 review 幾個 PR，避免一次用掉太多 AI 額度
const KEEP_DONE = 60 // 已合併／已關閉的報告保留幾筆

function fail(msg: string): never { throw new Error(msg) }
async function gh(args: string[], input?: string, timeout = 60000) {
  const r = await run('gh', args, { timeout, input })
  return r.ok ? r.out : fail('gh ' + args.slice(0, 2).join(' ') + ' 失敗：' + (r.err || r.out).trim().slice(0, 400))
}
const now = () => new Date().toISOString()
const PR_FIELDS = 'number,title,url,author,headRefName,headRefOid,baseRefName,isDraft,mergeable,body,statusCheckRollup,isCrossRepository,state'

interface PR {
  number: number; title: string; url: string; author: { login: string } | null; headRefName: string; headRefOid: string
  baseRefName: string; isDraft: boolean; mergeable: string; body: string; statusCheckRollup: any[]; isCrossRepository: boolean; state: string
}

/** 資安角度另開一個 AI 審：只看安全性，跟一般審查分開，才不會被其他問題稀釋 */
export function securityPrompt(dept: string, repo: string, pr: Pick<PR, 'number' | 'title'>, diff: string, truncated: boolean, skipped: string[] = [], extra: ReviewExtra = {}) {
  return `你是「${dept}科」科長找來的資安審查員，只從資安角度審查下面這個 GitHub Pull Request，用台灣繁體中文寫。一般的 bug、風格、效能不用管，另一位會看。

逐項看 diff 有沒有這些問題：
1. 權限：誰都能讀、改、刪別人的資料；後端沒檢查登入或身分；前端藏按鈕當成權限控管
2. 輸入：後端沒有自己再驗一次（只靠前端驗）；SQL、指令、檔案路徑由使用者輸入拼出來；把使用者輸入直接塞進 HTML（XSS）
3. 金鑰和個資：金鑰、密碼、token 寫死在程式或設定檔；印進 log；回傳給前端；個資沒必要也存下來或回傳
4. 對外：CORS 全開還帶 cookie；錯誤訊息洩漏內部細節（堆疊、SQL）；上傳檔案沒限制類型和大小；登入、寄信、驗證碼這類沒有次數限制
5. 套件：新加的相依套件來源可疑，或為了小功能加很大的套件
只列這個 diff 裡真的有的問題，要指出檔案和行號、怎麼被利用、怎麼改。「以後可能會」的假設性問題不要列。真的沒有，issues 給空陣列。
${truncated ? 'diff 太長被截斷了：看不到的部分不要開成 issue。\n' : ''}
只回一個 JSON，不要加任何其他文字或 \`\`\`：
{"ok": true 或 false, "summary": "資安角度的結論（條列，150 字內）", "issues": [{"path": "檔案路徑", "line": 新版本的行號, "body": "資安：問題、怎麼被利用、建議怎麼改", "kind": "security"}]}

repo：${repo}
PR #${pr.number}：${pr.title}
${extra.related ? `\n相關程式碼（diff 以外用到被改名稱的地方）：\n${extra.related}\n` : ''}
${skipped.length ? `自動產生的檔案和美術圖沒附上：${skipped.join('、')}\n` : ''}diff：
${diff}`
}

/** 兩路審查合起來：任一路有問題就不算過；資安的問題一律標 security、body 開頭寫「資安：」 */
export function mergeVerdicts(main: { ok: boolean; summary: string; issues: ChiefIssue[] }, sec: { ok: boolean; summary: string; issues: ChiefIssue[] } | null) {
  if (!sec) return { ...main, summary: main.summary + '\n（資安角度沒審成，只有一般審查）' }
  const issues = [...main.issues, ...sec.issues.map(i => ({ ...i, kind: 'security' as const, body: i.body.startsWith('資安') ? i.body : '資安：' + i.body }))]
  return { ok: issues.length === 0 && main.ok && sec.ok, summary: `${main.summary}\n\n資安角度：${sec.summary || '沒有發現問題'}`, issues }
}

/** 審 PR 的提示：有規格就多看一路「有沒有照規格做」 */
export function reviewPrompt(dept: string, repo: string, pr: Pick<PR, 'number' | 'title' | 'headRefName' | 'baseRefName' | 'author' | 'body'>, diff: string, truncated: boolean, spec: string, skipped: string[] = [], extra: ReviewExtra = {}) {
  const rules = (extra.rules || []).filter(r => r.text.trim())
  let room = MAX_RULES
  const rulesText = rules.map(r => { const t = r.text.slice(0, Math.max(0, room)); room -= t.length; return `--- ${r.path}${t.length < r.text.length ? '（太長，只附前面）' : ''}\n${t}` }).join('\n')
  return `你是「${dept}科」的科長，負責 Code Review。請審查下面這個 GitHub Pull Request，用台灣繁體中文寫報告給局長。

${spec ? '分兩路看，兩路都要看完：\n一、會造成問題的地方' : '只看會造成問題的地方'}：bug、邏輯錯誤、安全性、資料遺失、效能明顯變差、跟 PR 說明不符、漏掉的錯誤處理。
${spec ? `二、有沒有照規格做：PR 說明列出的功能和驗收條件，對照規格（docs/spec.md）逐條看，漏做、做錯、欄位或 API 跟規格不一樣都要列出來，body 開頭寫「不符規格：」。整個漏掉、沒有檔案可以指的，path 寫它該在的資料夾（例如 server/）。PR 說明沒提到要做的，不算漏做。
` : ''}${rules.length ? `違反專案規則（下面「專案規則」）的也要列出來，body 開頭寫「違反規則：」，並寫出是哪一條。
` : ''}${extra.related ? `被改到的函式、型別（${(extra.symbols || []).join('、')}）在 diff 以外還有人用（下面「相關程式碼」）：看這些地方有沒有因為這次的改動壞掉、該跟著改卻沒改。
` : ''}不要挑程式風格或個人偏好。真的完全沒問題，issues 就給空陣列。
issues 是要交給開發者改程式的，每一條都要是他們改檔案就能做到的事。${truncated ? 'diff 太長被截斷了：看不到的部分不要開成 issue（例如「請提供完整 diff」），那是你這邊看不到，不是開發者能改的；在 summary 寫清楚哪些沒看到就好。' : ''}

只回一個 JSON，不要加任何其他文字或 \`\`\`：
{"ok": true 或 false, "summary": "給局長的報告：這個 PR 改了什麼、${spec ? '有沒有照規格做、' : ''}風險在哪、你的結論（條列，300 字內）", "issues": [{"path": "檔案路徑", "line": 新版本的行號, "body": "問題和建議怎麼改", "kind": "分類"}]}
kind 從這幾個挑一個：${Object.entries(ISSUE_KINDS).filter(([k]) => spec || k !== 'spec').map(([k, v]) => `${k}（${v}）`).join('、')}

repo：${repo}
PR #${pr.number}：${pr.title}
分支：${pr.headRefName} → ${pr.baseRefName}
作者：${pr.author?.login || '未知'}
PR 說明：
${(pr.body || '（沒有寫）').slice(0, 8000)}
${spec ? `\n規格 docs/spec.md${spec.length > MAX_SPEC ? `（太長，只附前 ${MAX_SPEC} 個字元）` : ''}：\n${spec.slice(0, MAX_SPEC)}\n` : ''}
${rulesText ? `\n專案規則：\n${rulesText}\n` : ''}${extra.related ? `\n相關程式碼（diff 以外用到被改名稱的地方，git grep 的結果，前後各 2 行）：\n${extra.related}\n` : ''}
${skipped.length ? `自動產生的檔案和美術圖沒附上、也不用審：${skipped.join('、')}\n` : ''}diff${truncated ? `（太長，只附前 ${MAX_DIFF} 個字元）` : ''}：
${diff}`
}

/** GitHub 不給整份 diff 的 PR（超過 300 個檔案或 2 萬行） */
export const diffTooLarge = (msg: string) => /too_large|diff exceeded the maximum/i.test(msg)

/** GitHub 不給時，自己抓下來算：跟 GitHub 一樣從分岔點比（三個點）。dir 要已經有 origin 的完整歷史 */
export async function localDiff(dir: string, number: number, base: string): Promise<string> {
  const git = async (args: string[]) => {
    const r = await run('git', args, { cwd: dir, timeout: 300000 })
    return r.ok ? r.out : fail(`git ${args[0]} 失敗：` + (r.err || r.out).trim().slice(0, 300))
  }
  await git(['fetch', '--quiet', 'origin', `pull/${number}/head`])
  return git(['diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', `origin/${base}...FETCH_HEAD`])
}

/** PR 的整份 diff */
async function prDiff(repo: string, pr: Pick<PR, 'number' | 'baseRefName'>): Promise<string> {
  try { return await gh(['pr', 'diff', String(pr.number), '--repo', repo], undefined, 120000) } catch (e) {
    if (!diffTooLarge((e as Error).message)) throw e
    const dir = mkdtempSync(join(tmpdir(), 'office-chief-diff-'))
    try {
      await gh(['repo', 'clone', repo, dir, '--', '--quiet'], undefined, 300000)
      return await localDiff(dir, pr.number, pr.baseRefName)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
}

/** diff 以外的上下文：把 PR 那一版淺層 clone 下來，讀規則檔、用 git grep 找被改名稱的其他用法。拿不到就照只有 diff 審 */
export async function reviewContext(repo: string, pr: Pick<PR, 'number'>, diff: string): Promise<{ extra: ReviewExtra; context: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'office-chief-'))
  const git = (args: string[], timeout = 120000) => run('git', args, { cwd: dir, timeout })
  try {
    const c = await run('gh', ['repo', 'clone', repo, dir, '--', '--depth', '1', '--quiet'], { timeout: 300000 })
    if (!c.ok) return { extra: {}, context: ['沒拿到 diff 以外的程式碼：clone 失敗'] }
    const f = await git(['fetch', '--depth', '1', '--quiet', 'origin', `pull/${pr.number}/head`])
    if (!f.ok || !(await git(['checkout', '--quiet', '--detach', 'FETCH_HEAD'])).ok) return { extra: {}, context: ['沒拿到 diff 以外的程式碼：抓不到 PR 那一版'] }
    const context: string[] = []
    const rules = RULE_FILES.filter(p => existsSync(join(dir, p))).map(p => ({ path: p, text: readFileSync(join(dir, p), 'utf8') }))
    if (rules.length) context.push('專案規則：' + rules.map(r => r.path).join('、'))
    const symbols = changedSymbols(diff)
    const hits: { symbol: string; out: string }[] = []
    for (const sym of symbols) {
      const g = await git(['grep', '-n', '-w', '-I', '-C', '2', '--max-count', '8', '-e', sym, '--', '.', ...GREP_SKIP], 60000)
      if (g.ok) hits.push({ symbol: sym, out: g.out })
    }
    const r = relatedText(hits, MAX_RELATED)
    if (r.used.length) context.push(`相關程式碼：${r.used.join('、')}（${r.count} 處${r.cut ? '，太多只附一部分' : ''}）`)
    return { extra: { rules, related: r.text || undefined, symbols: r.used }, context }
  } catch (e) {
    return { extra: {}, context: ['沒拿到 diff 以外的程式碼：' + (e as Error).message.slice(0, 200)] }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

/** 要跑測試的資料夾：根目錄有測試就只跑根目錄，不然找第一層有測試的資料夾（db/、server/、web/…） */
export function testDirs(dir: string): string[] {
  if (!noTests(dir, '.')) return ['.']
  return readdirSync(dir).filter(n => !n.startsWith('.') && n !== 'node_modules' && statSync(join(dir, n)).isDirectory() && !noTests(dir, n)).sort().slice(0, 6)
}

/** 沒設 CI 的 repo：科長自己在沙盒裡對 PR 那一版跑 install → build → test（#16） */
export async function testHead(verify: Verify, repo: string, pr: Pick<PR, 'number' | 'headRefOid'>): Promise<NonNullable<ChiefReport['tested']>> {
  const dir = mkdtempSync(join(tmpdir(), 'office-chief-test-'))
  const git = (args: string[], timeout = 120000) => run('git', args, { cwd: dir, timeout })
  const done = (ok: boolean, out: string, dirs: string[] = [], broken?: boolean) => ({ sha: pr.headRefOid, ok, out: out.slice(-2000), dirs, at: new Date().toISOString(), ...(broken && { broken }) })
  try {
    const c = await run('gh', ['repo', 'clone', repo, dir, '--', '--depth', '1', '--quiet'], { timeout: 300000 })
    if (!c.ok) return done(false, 'clone 失敗：' + (c.err || c.out).trim().slice(0, 300), [], true)
    const f = await git(['fetch', '--depth', '1', '--quiet', 'origin', `pull/${pr.number}/head`])
    if (!f.ok || !(await git(['checkout', '--quiet', '--detach', 'FETCH_HEAD'])).ok) return done(false, '抓不到 PR 那一版', [], true)
    const head = (await git(['rev-parse', 'HEAD'])).out.trim()
    if (head && head !== pr.headRefOid) return done(false, `抓到的版本（${head.slice(0, 7)}）跟 PR 最新的不一樣，下次再跑`, [], true)
    const dirs = testDirs(dir)
    if (!dirs.length) return done(false, '這個 repo 沒有 CI，也找不到測試（根目錄和第一層資料夾的 package.json 都沒有 test 指令）')
    const outs: string[] = []
    for (const sub of dirs) {
      const r = await verify(dir, sub)
      outs.push(`[${sub}] ${r.ok ? '過了' : '沒過'}\n${r.out}`)
      if (!r.ok) return done(false, outs.join('\n\n'), dirs, r.broken)
    }
    return done(true, outs.join('\n\n'), dirs)
  } catch (e) {
    return done(false, (e as Error).message.slice(0, 300), [], true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

export interface ChiefDeps {
  getDoc(id: 'chief' | 'chiefReports'): unknown
  setDoc(id: 'chief' | 'chiefReports', data: unknown): void
  getProjects(): Project[]
  setProjects(list: Project[]): void
  config(): Config
  syncGithub(): Promise<unknown>
  login(): Promise<string | null>
  /** PR 有問題：是開發流程自己開的 PR 就交回去修（同一版可能通知好幾次） */
  onIssues?(r: ChiefReport): void
  /** 沒問題的 PR 要不要直接合併、不問局長（遊戲科：局長玩過的就是這一版） */
  autoMerge?(r: ChiefReport): Promise<boolean>
  /** 沒設 CI 時科長自己跑測試用（沙盒）；沒給就照舊不跑 */
  verify?: Verify
}

export function createChief(d: ChiefDeps) {
  const reports = () => ((d.getDoc('chiefReports') as ChiefReportsDoc) || { list: [] })
  function save(fn: (doc: ChiefReportsDoc) => ChiefReportsDoc) {
    const doc = fn(structuredClone(reports()))
    // 進行中的全留；做完的只留最近幾筆
    const open = doc.list.filter(isOpenReport), done = doc.list.filter(r => !isOpenReport(r)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, KEEP_DONE)
    d.setDoc('chiefReports', { ...doc, list: [...open, ...done], updatedAt: now() })
  }
  const upsert = (r: ChiefReport) => save(doc => ({ ...doc, list: [...doc.list.filter(x => x.id !== r.id), { ...r, updatedAt: now() }] }))

  async function listPRs(repo: string): Promise<PR[]> {
    return JSON.parse(await gh(['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '50', '--json', PR_FIELDS]))
  }
  async function viewPR(repo: string, n: number): Promise<PR> {
    return JSON.parse(await gh(['pr', 'view', String(n), '--repo', repo, '--json', PR_FIELDS]))
  }

  /** PR 那一版的規格（docs/spec.md）；專案沒有規格就回空字串 */
  async function specOf(repo: string, sha: string) {
    const r = await run('gh', ['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/${repo}/contents/docs/spec.md?ref=${sha}`], { timeout: 60000 })
    if (r.ok) return r.out
    if (/HTTP 404/.test(r.err + r.out)) return ''
    return fail('讀不到 docs/spec.md：' + (r.err || r.out).trim().slice(0, 200)) // 不要默默當成沒有規格
  }

  /** 叫 AI 看 PR，回傳結論；有問題就在 GitHub 留 review */
  async function review(dept: string, repo: string, pr: PR) {
    const raw = await prDiff(repo, pr)
    let { diff, skipped } = skipGenerated(raw)
    const truncated = diff.length > MAX_DIFF
    if (truncated) diff = diff.slice(0, MAX_DIFF)
    const spec = await specOf(repo, pr.headRefOid)
    const { extra, context } = await reviewContext(repo, pr, diff)
    const opts = { timeout: 600000, maxTokens: 4096 }
    const [text, secText] = await asUser({ repo, dept, who: 'chief', what: 'Code Review' }, () => Promise.all([
      sample(d.config(), reviewPrompt(dept, repo, pr, diff, truncated, spec, skipped, extra), undefined, opts),
      sample(d.config(), securityPrompt(dept, repo, pr, diff, truncated, skipped, extra), undefined, opts).catch(() => ''), // 資安這一路失敗不擋一般審查
    ]))
    let sec: ReturnType<typeof parseReview> | null = null
    try { sec = secText ? parseReview(secText) : null } catch { sec = null }
    const v = mergeVerdicts(parseReview(text), sec)
    if (sec) context.push('資安角度另外審了一次')
    return { ...v, truncated, diff, context }
  }

  async function postReview(repo: string, pr: PR, me: string | null, dept: string, v: { summary: string; issues: ChiefIssue[] }, diff: string) {
    const lines = diffLines(diff)
    const inline = v.issues.filter(i => i.line && lines.get(i.path)?.has(i.line))
    const rest = v.issues.filter(i => !inline.includes(i))
    const body = [`**${dept}科科長的 Code Review**（專案開發局）`, '', v.summary,
      ...(rest.length ? ['', '**其他問題**', ...rest.map(i => `- ${i.path ? `\`${i.path}${i.line ? ':' + i.line : ''}\`：` : ''}${i.body}`)] : [])].join('\n')
    // GitHub 不能對自己開的 PR 按 Request changes，只能留一般 review
    const event = me && pr.author?.login === me ? 'COMMENT' : 'REQUEST_CHANGES'
    const payload = { commit_id: pr.headRefOid, body, event, comments: inline.map(i => ({ path: i.path, line: i.line, side: 'RIGHT', body: i.body })) }
    const api = `repos/${repo}/pulls/${pr.number}/reviews`
    const r = await run('gh', ['api', '-X', 'POST', api, '--input', '-'], { input: JSON.stringify(payload), timeout: 60000 })
    if (r.ok) return
    // 行號對不上時 GitHub 會整個拒絕：改成全部寫在內文
    const all = [`**${dept}科科長的 Code Review**（專案開發局）`, '', v.summary, '', '**問題**', ...v.issues.map(i => `- ${i.path ? `\`${i.path}${i.line ? ':' + i.line : ''}\`：` : ''}${i.body}`)].join('\n')
    await gh(['api', '-X', 'POST', api, '--input', '-'], JSON.stringify({ commit_id: pr.headRefOid, body: all, event }))
  }

  /** 可以不問局長就合併的：先標 auto（手機不會先跳請求），合併失敗才照舊請局長決定 */
  async function markAuto(r: ChiefReport): Promise<ChiefReport> {
    return r.state === 'request' && r.auto !== false && await d.autoMerge?.(r).catch(() => false) ? { ...r, auto: true } : { ...r, auto: r.auto === false ? false : undefined }
  }
  async function mergeAuto(r: ChiefReport) {
    if (!r.auto || r.state !== 'request') return
    try { await approve(r.id, r.sha) } catch { const x = reports().list.find(y => y.id === r.id); if (x?.state === 'request') upsert({ ...x, auto: false }) }
  }

  // ---------- 一輪檢查 ----------
  let running: Promise<{ reviewed: number }> | null = null
  function check() {
    if (running) return running
    running = (async () => {
      const cfg = d.config()
      if (!cfg.ai?.ok || !cfg.github) return { reviewed: 0 }
      save(doc => ({ ...doc, running: true, error: undefined }))
      let reviewed = 0, error: string | undefined
      try {
        const me = await d.login()
        const repos = ((d.getDoc('chief') as ChiefReposDoc)?.repos) || {}
        const seen = new Set<string>()
        for (const [dept, list] of Object.entries(repos)) for (const repo of list || []) {
          if (seen.has(repo)) continue // 同一個 repo 只歸一個科室
          seen.add(repo)
          let prs: PR[]
          try { prs = await listPRs(repo) } catch (e) { error = `${repo}：${(e as Error).message}`; continue }
          const openIds = new Set(prs.map(p => `${repo}#${p.number}`))
          // 不在開啟中的 PR：報告收起來
          for (const r of reports().list.filter(r => r.repo === repo && isOpenReport(r) && r.state !== 'merging' && !openIds.has(r.id)))
            upsert({ ...r, state: 'closed', note: 'PR 已經不是開啟狀態（在 GitHub 上合併或關掉了）' })
          for (const p0 of prs) {
            const id = `${repo}#${p0.number}`
            const old = reports().list.find(r => r.id === id)
            if (old?.state === 'merging') continue
            // mergeable 第一次查常常是 UNKNOWN，等一下再問一次
            const pr = p0.mergeable === 'UNKNOWN' ? await new Promise(r => setTimeout(r, 3000)).then(() => viewPR(repo, p0.number)).catch(() => p0) : p0
            const base: ChiefReport = {
              id, dept, repo, number: pr.number, title: pr.title, url: pr.url, author: pr.author?.login || '', branch: pr.headRefName, base: pr.baseRefName,
              sha: pr.headRefOid, state: 'reviewing', step: parseStepRef(pr.body), ci: ciOf(pr.statusCheckRollup), updatedAt: now(),
            }
            const gateInput = { isDraft: pr.isDraft, mergeable: pr.mergeable, ci: base.ci! }
            // 沒設 CI、AI 看完沒問題：科長自己跑一次測試；同一版跑過就不重跑（沙盒壞掉的下次再試）
            const tests = async (ok: boolean, prev?: ChiefReport['tested']) => {
              if (!d.verify || base.ci !== 'none' || !ok) return prev?.sha === pr.headRefOid ? prev : undefined
              if (prev?.sha === pr.headRefOid && !prev.broken) return prev
              upsert({ ...(old || base), note: '沒設 CI：科長自己在沙盒跑測試中' })
              return testHead(d.verify, repo, pr)
            }
            const local = (t?: ChiefReport['tested']) => d.verify && base.ci === 'none' ? (t || null) : undefined
            // 同一版已經看過：只重新判斷衝突、CI、草稿
            if (old && old.sha === pr.headRefOid && old.verdict && old.state !== 'error') {
              const tested = await tests(old.verdict.ok, old.tested)
              const g = gateOf(old, { ...gateInput, local: local(tested) })
              const same = await markAuto({ ...old, ...base, verdict: old.verdict, reviewPosted: old.reviewPosted, reviewedAt: old.reviewedAt, tested, state: g.state, reasons: g.reasons })
              upsert(same)
              await mergeAuto(same)
              if (g.state === 'issues') d.onIssues?.(same)
              continue
            }
            if (reviewed >= MAX_REVIEWS) { if (!old) upsert({ ...base, note: '排隊中：這一輪看太多了，下次檢查再看' }); continue }
            // 新的 PR，或有新推送（舊的請求作廢）：重新 review
            upsert({ ...base, note: old?.state === 'request' ? '有新的推送，之前的合併請求作廢，重新 review 中' : undefined })
            reviewed++
            try {
              const v = await review(dept, repo, pr)
              const verdict = { ok: v.ok, summary: v.summary, issues: v.issues, ...(v.truncated && { truncated: true }), ...(v.context.length && { context: v.context }) }
              let reviewPosted = false, note: string | undefined
              if (!v.ok) {
                try { await postReview(repo, pr, me, dept, v, v.diff); reviewPosted = true } catch (e) { note = 'GitHub 上的 review 沒留成功：' + (e as Error).message }
              }
              const tested = await tests(v.ok)
              const g = gateOf({ verdict }, { ...gateInput, local: local(tested) })
              const fresh = await markAuto({ ...base, verdict, reviewPosted, reviewedAt: now(), tested, state: g.state, reasons: g.reasons, note })
              upsert(fresh)
              await mergeAuto(fresh)
              if (v.issues.length) tally(fresh, v.issues)
              if (g.state === 'issues') d.onIssues?.(fresh)
            } catch (e) {
              upsert({ ...base, state: 'error', note: 'Review 失敗，下次檢查會再試：' + (e as Error).message })
            }
          }
        }
      } catch (e) { error = (e as Error).message }
      save(doc => ({ ...doc, running: false, checkedAt: now(), nextAt: new Date(Date.now() + CHIEF_EVERY).toISOString(), error }))
      return { reviewed }
    })().finally(() => { running = null })
    return running
  }

  // ---------- 重複出現的意見：問局長要不要寫成規則 ----------
  const patterns = () => reports().patterns || []
  function tally(r: ChiefReport, issues: ChiefIssue[]) {
    save(doc => ({ ...doc, patterns: tallyPatterns(doc.patterns || [], { repo: r.repo, dept: r.dept, number: r.number, issues }, now()).list }))
  }
  function setPattern(repo: string, kind: string, patch: Partial<ChiefPattern>) {
    save(doc => ({ ...doc, patterns: (doc.patterns || []).map(p => p.repo === repo && p.kind === kind ? { ...p, ...patch, updatedAt: now() } : p) }))
  }
  const findPattern = (repo: string, kind: string) => patterns().find(p => p.repo === repo && p.kind === kind) || fail('找不到這類意見')

  function dismissRule(repo: string, kind: string) {
    findPattern(repo, kind)
    setPattern(repo, kind, { status: 'dismissed' })
    return { ok: true }
  }

  /** 局長同意：AI 依那幾條意見寫規則，加進 docs/review-rules.md，開 PR（之後照一般 PR 由科長看、局長同意才合併） */
  async function writeRule(repo: string, kind: string, hint = '') {
    const p = findPattern(repo, kind)
    if (p.status !== 'asked') fail(p.status === 'writing' ? '規則正在寫了' : p.status === 'done' ? `規則 PR 已經開了：${p.rulePr || ''}` : '這類意見現在不用寫規則')
    setPattern(repo, kind, { status: 'writing', note: undefined })
    const dir = mkdtempSync(join(tmpdir(), 'office-rule-'))
    const git = (args: string[]) => run('git', args, { cwd: dir, timeout: 300000 })
    try {
      const label = ISSUE_KINDS[kind] || kind
      const text = await asUser({ repo, dept: p.dept, who: 'chief', what: '寫規則' }, () => sample(d.config(), `你是「${p.dept}科」的科長。你在 ${repo} 的 ${p.prs.length} 個 PR（${p.prs.map(n => '#' + n).join('、')}）都提到「${label}」這類問題：
${p.samples.map(x => `- #${x.pr}：${x.body}`).join('\n')}
${hint ? `局長的提示：${hint}\n` : ''}
請把它整理成這個專案以後寫程式要遵守的規則，給工程師和下次審查用。
- 1～3 條，每條一句話，講清楚「要怎麼做」，不要只寫某個 PR 的細節
- 可以用 lint、型別或測試自動擋的，在 lint 欄寫建議怎麼擋；不行就留空
用台灣繁體中文。只回 JSON：{"rules": ["規則"], "lint": "建議怎麼自動擋，或空字串"}`, undefined, { timeout: 300000, maxTokens: 1500 }))
      const s0 = text.indexOf('{'), e0 = text.lastIndexOf('}')
      let j: any = null
      try { j = JSON.parse(text.slice(s0, e0 + 1)) } catch { fail('AI 寫的規則不是約定的格式') }
      const rules: string[] = (Array.isArray(j.rules) ? j.rules : []).map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 3)
      if (!rules.length) fail('AI 沒有寫出規則')
      const lint = String(j.lint || '').trim()

      const c = await run('gh', ['repo', 'clone', repo, dir, '--', '--depth', '1', '--quiet'], { timeout: 300000 })
      if (!c.ok) fail('clone 失敗：' + (c.err || c.out).trim().slice(0, 200))
      const file = join(dir, 'docs', 'review-rules.md')
      mkdirSync(join(dir, 'docs'), { recursive: true })
      const old = existsSync(file) ? readFileSync(file, 'utf8').trimEnd() + '\n\n' : '# 審查規則\n\n科長在好幾個 PR 重複提到的問題，局長同意後整理成規則。工程師寫程式、自我檢查，科長 review 時都會讀這份。\n\n'
      writeFileSync(file, `${old}## ${label}（${todayStr()}）\n\n${rules.map(r => `- ${r}`).join('\n')}\n\n出處：${p.prs.map(n => '#' + n).join('、')}\n`)
      const branch = `office/review-rules-${kind}-${todayStr()}`
      const who = ['-c', `user.name=${p.dept}科 科長`, '-c', 'user.email=office-ai@users.noreply.localhost']
      for (const args of [['checkout', '-q', '-b', branch], ['add', 'docs/review-rules.md'], [...who, 'commit', '-q', '-m', `docs: 審查規則「${label}」`], ['push', '-q', '-u', 'origin', branch]]) {
        const r = await git(args)
        if (!r.ok) fail(`git ${args.find(a => !a.startsWith('-') && !a.includes('=')) || ''} 失敗：` + (r.err || r.out).trim().slice(0, 200))
      }
      const body = `科長在 ${p.prs.length} 個 PR 都提到「${label}」，局長同意寫成規則：\n\n${rules.map(r => `- ${r}`).join('\n')}\n\n${lint ? `建議用工具自動擋：${lint}\n\n` : ''}當初的意見：\n${p.samples.map(x => `- #${x.pr}：${x.body}`).join('\n')}\n\n（專案開發局${p.dept}科長自動開的 PR）`
      const url = (await gh(['pr', 'create', '--repo', repo, '--base', (await gh(['repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'])).trim() || 'main', '--head', branch, '--title', `審查規則：${label}`, '--body', body], undefined, 120000)).trim()
      setPattern(repo, kind, { status: 'done', rulePr: url })
      void check() // 馬上請科長看這個 PR
      return { ok: true, url }
    } catch (e) {
      setPattern(repo, kind, { status: 'asked', note: '寫規則失敗：' + (e as Error).message })
      throw e
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }

  // ---------- 局長同意：合併 ----------
  async function approve(id: string, sha: string) {
    const r = reports().list.find(x => x.id === id) || fail('找不到這份報告')
    if (r.state !== 'request') fail('這份報告現在不是「請求合併」的狀態')
    if (r.sha !== sha) fail('報告已經更新過，請重新看一次再同意')
    const pr = await viewPR(r.repo, r.number)
    if (pr.state !== 'OPEN') { upsert({ ...r, state: 'closed', note: 'PR 已經不是開啟狀態' }); fail('PR 已經不是開啟狀態') }
    if (pr.headRefOid !== r.sha) {
      upsert({ ...r, state: 'reviewing', verdict: undefined, note: '你同意之前 PR 又有新的推送：舊的請求作廢，科長會重新 review' })
      void check()
      fail('PR 在你看報告之後又有新的推送，科長會重新 review 再請示你')
    }
    const g = gateOf(r, { isDraft: pr.isDraft, mergeable: pr.mergeable, ci: ciOf(pr.statusCheckRollup) })
    if (g.state !== 'request') { upsert({ ...r, state: g.state, reasons: g.reasons }); fail('現在不能合併：' + g.reasons.join('、')) }

    upsert({ ...r, state: 'merging' })
    const m = await run('gh', ['pr', 'merge', String(r.number), '--repo', r.repo, '--merge', '--match-head-commit', r.sha], { timeout: 120000 })
    if (!m.ok) { upsert({ ...r, state: 'request', note: '合併失敗：' + (m.err || m.out).trim().slice(0, 300) }); fail('合併失敗：' + (m.err || m.out).trim().slice(0, 300)) }

    const notes: string[] = []
    // 保留分支，改名「(已合併)原名」（從 fork 來的 PR 分支不在這個 repo，改不了）
    if (pr.isCrossRepository) notes.push('分支在別人的 fork，沒有改名')
    else {
      const nn = mergedBranchName(r.branch)
      const rn = await run('gh', ['api', '-X', 'POST', `repos/${r.repo}/branches/${encodeURIComponent(r.branch)}/rename`, '-f', `new_name=${nn}`], { timeout: 60000 })
      notes.push(rn.ok ? `分支改名為 ${nn}` : '分支改名失敗：' + (rn.err || rn.out).trim().slice(0, 200))
    }
    // PR 說明有寫步驟：標成完成、拿金幣，再同步到 GitHub
    if (r.step) notes.push(await finishStep(r.step))
    upsert({ ...r, state: 'merged', mergedAt: now(), note: notes.join('；') })
    return { ok: true, note: notes.join('；') }
  }

  async function finishStep(ref: { project: string; title: string }) {
    const list = d.getProjects()
    const p = list.find(x => x.name === ref.project && x.status === 'open')
    if (!p) return `找不到進行中的專案「${ref.project}」，步驟沒有標完成`
    const i = (p.steps || []).findIndex(s => s.title === ref.title || s.title === `${ref.project} - ${ref.title}`)
    if (i < 0) return `專案「${ref.project}」裡找不到步驟「${ref.title}」`
    const s = p.steps![i]
    if (s.status === '完成') return `步驟「${ref.title}」本來就完成了`
    const coins = urgencyGrade(s.target, todayStr()).c
    d.setProjects(list.map(x => x.id !== p.id ? x : { ...x, steps: x.steps!.map((y, j) => j === i ? { ...y, status: '完成' as const, doneAt: now(), coins, push: true } : y) }))
    await d.syncGithub().catch(() => {})
    return `步驟「${ref.project} - ${ref.title}」標成完成（+${coins} 金幣）`
  }

  /** 每小時跑一次；後端剛開時等 30 秒先跑一輪 */
  function start() {
    setTimeout(() => { void check() }, 30e3)
    setInterval(() => { void check() }, CHIEF_EVERY)
  }
  return { check, approve, start, writeRule, dismissRule, patterns }
}
