import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { diffTooLarge, localDiff, mergeVerdicts, reviewPrompt, securityPrompt, testDirs } from './chief.ts'

describe('科長審 PR 的提示', () => {
  const pr = { number: 1, title: 't', headRefName: 'a', baseRefName: 'main', author: null, body: '做月報' }
  it('有規格就多看一路「有沒有照規格做」', () => {
    const p = reviewPrompt('工作', 'o/r', pr, 'DIFF', false, '# 規格\nGET /report')
    expect(p).toContain('不符規格：'); expect(p).toContain('GET /report'); expect(p).toContain('做月報'); expect(p).toContain('DIFF')
  })
  it('專案沒有規格：照原本的看，不提規格', () => {
    expect(reviewPrompt('工作', 'o/r', pr, 'DIFF', false, '')).not.toContain('規格')
  })
  it('規格太長會截斷並註明', () => {
    const p = reviewPrompt('工作', 'o/r', pr, 'DIFF', false, 'x'.repeat(50_000))
    expect(p).toContain('太長，只附前 40000'); expect(p.length).toBeLessThan(45_000)
  })
  it('有規則檔和相關程式碼就附上，並要求檢查', () => {
    const p = reviewPrompt('工作', 'o/r', pr, 'DIFF', false, '', [], { rules: [{ path: 'CLAUDE.md', text: '錯誤一律回 JSON' }], related: '### saveTodo\nweb/a.ts:2:saveTodo(t)', symbols: ['saveTodo'] })
    expect(p).toContain('違反規則：'); expect(p).toContain('錯誤一律回 JSON'); expect(p).toContain('--- CLAUDE.md')
    expect(p).toContain('相關程式碼'); expect(p).toContain('web/a.ts:2:saveTodo(t)'); expect(p).toContain('（saveTodo）')
  })
  it('沒有規則檔和相關程式碼：不提', () => {
    const p = reviewPrompt('工作', 'o/r', pr, 'DIFF', false, '')
    expect(p).not.toContain('違反規則'); expect(p).not.toContain('相關程式碼')
  })
  it('規則檔太長會截斷', () => {
    const p = reviewPrompt('工作', 'o/r', pr, 'DIFF', false, '', [], { rules: [{ path: 'CLAUDE.md', text: 'r'.repeat(30_000) }] })
    expect(p).toContain('太長，只附前面'); expect(p.length).toBeLessThan(23_000)
  })
})

describe('PR 太大，GitHub 不給 diff', () => {
  it('認得 GitHub 的錯誤，別的錯誤不算', () => {
    expect(diffTooLarge('could not find pull request diff: HTTP 406: Sorry, the diff exceeded the maximum number of files (300).\nPullRequest.diff too_large')).toBe(true)
    expect(diffTooLarge('HTTP 401: Bad credentials')).toBe(false)
  })
  it('自己從分岔點算：只有 PR 改的，main 後來的改動不算', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ld-')), up = join(root, 'up'), dir = join(root, 'clone')
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'pipe' })
    mkdirSync(up); git(up, 'init', '-q', '-b', 'main')
    const commit = (f: string) => { writeFileSync(join(up, f), f + '\n'); git(up, 'add', '.'); git(up, 'commit', '-q', '-m', f) }
    commit('base.txt'); git(up, 'checkout', '-q', '-b', 'feat'); commit('feat.txt')
    git(up, 'update-ref', 'refs/pull/7/head', 'HEAD'); git(up, 'checkout', '-q', 'main'); commit('later.txt')
    git(root, 'clone', '-q', up, dir)
    const d = await localDiff(dir, 7, 'main')
    expect(d).toContain('diff --git a/feat.txt b/feat.txt'); expect(d).toContain('+feat.txt')
    expect(d).not.toContain('later.txt'); expect(d).not.toContain('base.txt')
  })
})

describe('testDirs：沒設 CI 時要跑測試的資料夾（#16）', () => {
  const mk = (files: Record<string, string>) => {
    const d = mkdtempSync(join(tmpdir(), 'td-'))
    for (const [p, t] of Object.entries(files)) { mkdirSync(join(d, dirname(p)), { recursive: true }); writeFileSync(join(d, p), t) }
    return d
  }
  const pkg = (test?: string) => JSON.stringify({ scripts: test ? { test } : {} })
  it('根目錄有測試就只跑根目錄', () => {
    expect(testDirs(mk({ 'package.json': pkg('vitest run'), 'web/package.json': pkg('vitest run') }))).toEqual(['.'])
  })
  it('根目錄沒有，就找第一層有測試的資料夾', () => {
    expect(testDirs(mk({ 'package.json': pkg(), 'server/package.json': pkg('node --test'), 'web/package.json': pkg('vitest run'), 'docs/a.md': 'x', 'db/package.json': pkg('echo "Error: no test specified" && exit 1') }))).toEqual(['server', 'web'])
  })
  it('都沒有就回空陣列', () => { expect(testDirs(mk({ 'README.md': 'x' }))).toEqual([]) })
})

describe('資安角度另外審一次（2026-12-28）', () => {
  const pr = { number: 1, title: 't' }
  it('提示只看資安：權限、輸入、金鑰、對外、套件', () => {
    const p = securityPrompt('工作', 'o/r', pr, '+x', false)
    for (const w of ['權限', '後端沒有自己再驗一次', '金鑰', 'CORS', '相依套件']) expect(p).toContain(w)
    expect(p).toContain('"kind": "security"')
  })
  it('兩路合起來：任一路有問題就不過，資安的問題標 security', () => {
    const ok = { ok: true, summary: '沒問題', issues: [] }
    const bad = { ok: false, summary: '有洞', issues: [{ path: 'server/a.js', line: 3, body: '密碼寫死' }] }
    expect(mergeVerdicts(ok, ok)).toMatchObject({ ok: true })
    const m = mergeVerdicts(ok, bad)
    expect(m.ok).toBe(false)
    expect(m.issues[0]).toMatchObject({ kind: 'security', body: '資安：密碼寫死' })
    expect(m.summary).toContain('資安角度：有洞')
    expect(mergeVerdicts(ok, null)).toMatchObject({ ok: true, summary: expect.stringContaining('資安角度沒審成') })
  })
})
