import { describe, expect, it } from 'vitest'
import { reviewPrompt } from './chief.ts'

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
