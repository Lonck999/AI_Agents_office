import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allowsTestChange, countTests, loosened, testsLoosened, trespass } from './guard.ts'
import { createWorkspace } from './workspace.ts'

const DIRS = { design: 'docs/design', db: 'db', be: 'server', fe: 'web', qa: 'docs/qa' }

describe('只能改自己的資料夾', () => {
  it('動到這次也有人負責的程式資料夾才算；根目錄、文件、沒人負責的不算', () => {
    const files = ['web/App.vue', 'server/api.js', 'db/x.sql', 'README.md', 'docs/spec.md', 'docs/design/flows.md', 'serverless.yml']
    expect(trespass(files, 'fe', DIRS, ['design', 'be', 'fe'])).toEqual(['server/api.js'])
    expect(trespass(files, 'be', DIRS, ['db', 'be', 'fe'])).toEqual(['web/App.vue', 'db/x.sql'])
  })
})

describe('測試有沒有改鬆', () => {
  it('只算測試檔，註解不算；each、assert、skip 都認得', () => {
    const g = ['h:web/a.test.ts:1:it("a", () => { expect(1).toBe(1); expect(2).toBe(2) })', 'h:web/a.test.ts:2:  it.each([1])("b", () => {', 'h:web/a.test.ts:3:  // it("舊的") expect(1)',
      'h:web/a.test.ts:4:it.skip("c", () => {', 'h:web/a.ts:9:it("不是測試檔")', 'h:web/a.test.ts:5:describe.skipIf(!x)("d", () => {', 'h:web/a.test.ts:6:exit(1); split(2)', 'h:game/tests/test_hit.gd:3:func test_hit():', 'h:game/tests/test_hit.gd:4:\tassert(hp == 2)'].join('\n')
    expect(countTests(g)).toEqual({ tests: 3, checks: 3, skips: 1 })
  })
  it('變少或多了 skip 就講出來；檢查少一兩個算整理', () => {
    const was = { tests: 52, checks: 213, skips: 0 }
    expect(loosened(was, { tests: 60, checks: 211, skips: 0 })).toBe('')
    expect(loosened(was, { tests: 39, checks: 154, skips: 1 })).toBe('測試從 52 個變 39 個；檢查（expect／assert）從 213 個變 154 個；多了 1 個跳過或只跑部分的測試（skip／only）')
  })
  it('局長說「可以改測試」才放行', () => {
    expect(allowsTestChange('可以改測試，舊功能拿掉了')).toBe(true)
    expect(allowsTestChange('不可以改測試')).toBe(false); expect(allowsTestChange('把測試補回來')).toBe(false)
  })
})

describe('真的 git', () => {
  const setup = () => {
    const d = mkdtempSync(join(tmpdir(), 'office-guard-')), git = (...a: string[]) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    const w = (p: string, s: string) => { mkdirSync(join(d, p, '..'), { recursive: true }); writeFileSync(join(d, p), s) }
    w('web/a.test.js', 'it("a", () => { expect(1).toBe(1) })\nit("b", () => { expect(2).toBe(2) })\n'); w('server/api.js', 'old')
    git('add', '-A'); git('commit', '-qm', 'init'); git('checkout', '-qb', 'feat/web')
    return { d, git, w }
  }
  it('測試搬到別的檔案不算變少，刪掉才算；還沒有測試的專案不會出錯', async () => {
    const { d, git, w } = setup()
    w('web/a.test.js', 'it("a", () => { expect(1).toBe(1) })\n'); w('web/b.test.js', 'it("b", () => { expect(2).toBe(2) })\n'); git('add', '-A'); git('commit', '-qm', 'x')
    expect(await testsLoosened(d, 'web', 'main')).toBe('')
    expect(await testsLoosened(d, 'server', 'main')).toBe('')
    rmSync(join(d, 'web/b.test.js')); git('add', '-A'); git('commit', '-qm', 'y')
    expect(await testsLoosened(d, 'web', 'main')).toBe('測試從 2 個變 1 個')
  })
  it('還原：改過的變回原樣、新加的拿掉、刪掉的救回來，自己的不動', async () => {
    const { d, w } = setup(), ws = createWorkspace(d)
    w('web/new.js', 'mine'); w('server/api.js', 'changed'); w('server/多的 檔.js', 'x')
    const bad = trespass(await ws.pending(d), 'fe', DIRS, ['be', 'fe'])
    expect(bad.sort()).toEqual(['server/api.js', 'server/多的 檔.js'])
    await ws.undo(d, bad)
    expect(readFileSync(join(d, 'server/api.js'), 'utf8')).toBe('old')
    expect(existsSync(join(d, 'server/多的 檔.js'))).toBe(false)
    expect(await ws.pending(d)).toEqual(['web/new.js'])
    rmSync(join(d, 'server/api.js')); await ws.undo(d, trespass(await ws.pending(d), 'fe', DIRS, ['be', 'fe']))
    expect(existsSync(join(d, 'server/api.js'))).toBe(true)
  })
})
