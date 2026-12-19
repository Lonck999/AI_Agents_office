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
})
