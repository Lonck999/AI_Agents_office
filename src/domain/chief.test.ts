import { describe, expect, it } from 'vitest'
import { chiefCounts, ciOf, diffLines, gateOf, mergedBranchName, parseReview, parseStepRef } from './chief'
import type { ChiefReport } from './types'

describe('科長', () => {
  it('讀 PR 說明裡的步驟', () => {
    expect(parseStepRef('修好登入\n\n步驟：零用金系統 - 登入頁\n')).toEqual({ project: '零用金系統', title: '登入頁' })
    expect(parseStepRef('步驟: 尾燈 - 外殼 - 第二版')).toEqual({ project: '尾燈', title: '外殼 - 第二版' })
    expect(parseStepRef('沒有寫')).toBeUndefined()
    expect(parseStepRef('步驟：只有專案')).toBeUndefined()
    expect(parseStepRef(null)).toBeUndefined()
  })
  it('分支改名', () => expect(mergedBranchName('feature/login')).toBe('(已合併)feature/login'))
  it('解析 AI 的 review：有問題就不算 ok', () => {
    expect(parseReview('好的：\n```json\n{"ok":true,"summary":"改了登入","issues":[]}\n```')).toEqual({ ok: true, summary: '改了登入', issues: [] })
    const r = parseReview('{"ok":true,"summary":"s","issues":[{"path":"a.ts","line":3,"body":"會當掉"},{"path":"b.ts","line":"x","body":"y"},{"body":""}]}')
    expect(r.ok).toBe(false)
    expect(r.issues).toEqual([{ path: 'a.ts', line: 3, body: '會當掉' }, { path: 'b.ts', body: 'y' }])
    expect(() => parseReview('我覺得不錯')).toThrow()
    expect(() => parseReview('{"ok":true,"issues":[]}')).toThrow(/報告/)
  })
  it('從 diff 找出可以留言的行號', () => {
    const diff = ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1,3 +1,4 @@', ' x', '-y', '+y2', '+z', ' w',
      'diff --git a/old.ts b/old.ts', '--- a/old.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone'].join('\n')
    const m = diffLines(diff)
    expect([...m.get('a.ts')!]).toEqual([1, 2, 3, 4])
    expect(m.has('old.ts')).toBe(false)
  })
  it('CI 狀態', () => {
    expect(ciOf([])).toBe('none')
    expect(ciOf([{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SKIPPED' }])).toBe('pass')
    expect(ciOf([{ __typename: 'CheckRun', status: 'IN_PROGRESS' }])).toBe('pending')
    expect(ciOf([{ __typename: 'CheckRun', status: 'IN_PROGRESS' }, { __typename: 'StatusContext', state: 'FAILURE' }])).toBe('fail')
  })
  it('請求合併的條件：AI 沒問題、沒衝突、CI 過、不是草稿', () => {
    const ok = { verdict: { ok: true, summary: 's', issues: [] } }
    const good = { isDraft: false, mergeable: 'MERGEABLE', ci: 'pass' }
    expect(gateOf(ok, good).state).toBe('request')
    expect(gateOf(ok, { ...good, ci: 'none' }).state).toBe('request')
    expect(gateOf({ verdict: { ok: false, summary: 's', issues: [] } }, good).state).toBe('issues')
    expect(gateOf(ok, { ...good, isDraft: true }).reasons[0]).toMatch(/草稿/)
    expect(gateOf(ok, { ...good, mergeable: 'CONFLICTING' }).reasons[0]).toMatch(/衝突/)
    expect(gateOf(ok, { ...good, ci: 'pending' }).state).toBe('blocked')
    expect(gateOf({ verdict: { ...ok.verdict, truncated: true } }, good).state).toBe('blocked')
    expect(gateOf({}, good).state).toBe('reviewing')
    // #16 沒設 CI：科長要自己跑過測試才請求合併
    expect(gateOf(ok, { ...good, ci: 'none', local: null }).reasons).toEqual(['沒設 CI，科長還沒自己跑過測試'])
    expect(gateOf(ok, { ...good, ci: 'none', local: { ok: false } }).reasons[0]).toMatch(/自己跑測試沒過/)
    expect(gateOf(ok, { ...good, ci: 'none', local: { ok: false, broken: true } }).reasons[0]).toMatch(/跑不起來/)
    expect(gateOf(ok, { ...good, ci: 'none', local: { ok: true } }).state).toBe('request')
  })
  it('各科室待處理件數', () => {
    const r = (dept: string, state: ChiefReport['state']) => ({ dept, state }) as ChiefReport
    const list = [r('工作', 'request'), r('工作', 'issues'), r('工作', 'merged'), r('副業', 'request')]
    expect(chiefCounts(list)).toEqual({ request: 2, issues: 1, open: 3 })
    expect(chiefCounts(list, '工作')).toEqual({ request: 1, issues: 1, open: 2 })
  })
})

describe('skipGenerated', () => {
  it('拿掉 lock 檔和打包結果，其他照留', async () => {
    const { skipGenerated } = await import('./chief')
    const d = ['diff --git a/web/src/App.vue b/web/src/App.vue\n+a\n', 'diff --git a/server/package-lock.json b/server/package-lock.json\n+x\n', 'diff --git a/web/dist/app.js b/web/dist/app.js\n+y\n', 'diff --git a/README.md b/README.md\n+b\n'].join('')
    const r = skipGenerated(d)
    expect(r.skipped).toEqual(['server/package-lock.json', 'web/dist/app.js'])
    expect(r.diff).toContain('App.vue'); expect(r.diff).toContain('README.md'); expect(r.diff).not.toContain('package-lock')
  })
  it('放在別的資料夾的打包檔（檔名帶 8 碼雜湊）也不送審；一般的 assets 程式照審', async () => {
    const { skipGenerated } = await import('./chief')
    const f = (p: string) => `diff --git a/${p} b/${p}\n+x\n`
    const r = skipGenerated(f('docs/perf/old-build/assets/index-0ipVWxy6.js') + f('docs/perf/old-build/assets/index-D_x1-9aB.css') + f('game/assets/hero.js') + f('game/view/shadow-cache.js'))
    expect(r.skipped).toEqual(['docs/perf/old-build/assets/index-0ipVWxy6.js', 'docs/perf/old-build/assets/index-D_x1-9aB.css'])
    expect(r.diff).toBe(f('game/assets/hero.js') + f('game/view/shadow-cache.js'))
  })
  it('美術圖和設計預覽頁不送審，同資料夾的圖合成一項；其他 html、設計工具照審', async () => {
    const { skipGenerated } = await import('./chief')
    const f = (p: string, t = '+x') => `diff --git a/${p} b/${p}\n${t}\n`
    const r = skipGenerated(f('game/public/assets/a.svg') + f('game/public/assets/b.svg') + f('docs/design/index.html') + f('docs/design/motion.json') + f('docs/design/tools/art.mjs') + f('game/index.html'))
    expect(r.skipped).toEqual(['docs/design/index.html', 'docs/design/motion.json', 'game/public/assets/*.svg（2 張圖）'])
    expect(r.diff).toBe(f('docs/design/tools/art.mjs') + f('game/index.html'))
  })
  it('夾帶程式的 SVG 照樣送審', async () => {
    const { skipGenerated } = await import('./chief')
    const f = (t: string) => `diff --git a/a.svg b/a.svg\n+<svg ${t}</svg>\n`
    for (const t of ['><script>x()</script>', 'onload="x()">', '><a href="javascript:x()"/>', '><foreignObject/>']) expect(skipGenerated(f(t))).toEqual({ diff: f(t), skipped: [] })
    expect(skipGenerated(f('stroke-width="2">')).diff).toBe('')
  })
})

describe('diff 以外的上下文', () => {
  it('找出 diff 裡被改到的函式、型別名稱', async () => {
    const { changedSymbols } = await import('./chief')
    const diff = [
      'diff --git a/server/todo.ts b/server/todo.ts', '--- a/server/todo.ts', '+++ b/server/todo.ts',
      '@@ -10,6 +10,7 @@ export function listTodos(db: Db) {',
      '-export async function saveTodo(t: Todo) {', '+export async function saveTodo(t: Todo, user: string) {',
      '+const toTitle = (s: string): string => s.trim()', '+export interface TodoInput { title: string }',
      '+  return get(x)', ' unchanged function notMe() {}',
      '--- a/x.py', '+++ b/x.py', '+def load_items(path):', '+class Store:',
    ].join('\n')
    expect(changedSymbols(diff)).toEqual(['listTodos', 'saveTodo', 'toTitle', 'TodoInput', 'load_items', 'Store'])
    expect(changedSymbols(diff, 2)).toEqual(['listTodos', 'saveTodo'])
  })
  it('相關程式碼整理成一段，超過上限就停', async () => {
    const { relatedText } = await import('./chief')
    const a = 'web/a.ts-1-x\nweb/a.ts:2:saveTodo(t)\n--\nweb/b.ts:9:saveTodo(u)'
    const r = relatedText([{ symbol: 'saveTodo', out: a }, { symbol: 'empty', out: '' }, { symbol: 'big', out: 'z.ts:1:' + 'y'.repeat(5000) }], 200)
    expect(r.used).toEqual(['saveTodo']); expect(r.count).toBe(2); expect(r.cut).toBe(true)
    expect(r.text).toContain('### saveTodo'); expect(r.text).not.toContain('big')
  })
})

describe('重複出現的意見', () => {
  it('同一類在不同 PR 出現 3 次才問；同一個 PR 改好幾輪只算一次；other 不算', async () => {
    const { tallyPatterns, parseReview } = await import('./chief')
    const iss = (kind: string, body = '沒處理錯誤') => ({ path: 'a.ts', body, kind })
    let list = tallyPatterns([], { repo: 'o/r', dept: '工作', number: 1, issues: [iss('error'), iss('other')] }, 't1').list
    list = tallyPatterns(list, { repo: 'o/r', dept: '工作', number: 1, issues: [iss('error')] }, 't2').list
    expect(list).toHaveLength(1); expect(list[0].prs).toEqual([1])
    list = tallyPatterns(list, { repo: 'o/r', dept: '工作', number: 2, issues: [iss('error')] }, 't3').list
    const r = tallyPatterns(list, { repo: 'o/r', dept: '工作', number: 3, issues: [iss('error', '第三次')] }, 't4')
    expect(r.due.map(p => p.kind)).toEqual(['error']); expect(r.list[0].status).toBe('asked'); expect(r.list[0].samples.at(-1)!.body).toBe('第三次')
    const again = tallyPatterns(r.list, { repo: 'o/r', dept: '工作', number: 4, issues: [iss('error')] }, 't5')
    expect(again.due).toEqual([]); expect(again.list[0].prs).toHaveLength(4)
    expect(tallyPatterns([], { repo: 'x/y', dept: '工作', number: 1, issues: [iss('error')] }, 't').list[0].repo).toBe('x/y')
    expect(parseReview('{"ok":false,"summary":"s","issues":[{"path":"a","body":"b","kind":"error"},{"path":"a","body":"c","kind":"亂寫"}]}').issues.map(i => i.kind)).toEqual(['error', undefined])
  })
})
