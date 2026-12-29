import { afterEach, describe, expect, it } from 'vitest'
import { addToDoc, tokenText, useText, type AiUse, type UsageDoc } from '../src/domain/usage.ts'
import { apiTokens, asUser, claudePartial, claudeUse, onUse, report, type UseTag } from './usage.ts'

const raw = (o: number) => ({ input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: o })
afterEach(() => onUse(null))

describe('AI 花費紀錄', () => {
  it('同時跑的角色各記各的，裡層的人蓋過外層', async () => {
    const got: [string, number][] = []
    onUse((t, u) => got.push([`${t.flow}/${t.who}`, u.secs]))
    const work = (secs: number) => new Promise<void>(r => setTimeout(() => { report({ secs, ok: true }); r() }, secs))
    await Promise.all([asUser({ flow: 'a', who: 'be' }, () => work(8)), asUser({ flow: 'a', who: 'pm' }, () => asUser({ flow: 'a', who: 'sa' }, () => work(2)))])
    report({ secs: 0, ok: true })
    expect(got).toEqual([['a/sa', 2], ['a/be', 8], ['undefined/other', 0]])
  })
  it('寫不進去也不影響工作', () => {
    onUse(() => { throw new Error('磁碟滿了') })
    expect(() => report({ secs: 1, ok: true })).not.toThrow()
  })
  it('讀 Claude Code 的結果', () => {
    expect(claudeUse({ usage: raw(50), total_cost_usd: 0.48, num_turns: 10, modelUsage: { 'claude-x': {} } }))
      .toEqual({ tokens: { in: 10, cacheW: 100, cacheR: 1000, out: 50 }, usd: 0.48, model: 'claude-x', turns: 10 })
    expect(claudeUse({ is_error: true })).toEqual({})
  })
  it('逾時沒有結果：同一則訊息只算一次，標成不完整', () => {
    const line = (id: string, o: number) => JSON.stringify({ type: 'assistant', message: { id, model: 'm', usage: raw(o) } })
    const r = claudePartial([line('1', 1), line('1', 5), line('2', 7), '{"type":"assistant","mess'].join('\n'))
    expect(r).toEqual({ tokens: { in: 20, cacheW: 200, cacheR: 2000, out: 12 }, model: 'm', partial: true })
    expect(claudePartial('')).toEqual({})
  })
  it('API 版：快取的 token 不重複算', () => {
    expect(apiTokens('openai', { usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 40 } } })).toEqual({ in: 60, cacheW: 0, cacheR: 40, out: 5 })
    expect(apiTokens('google', { usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 2, thoughtsTokenCount: 3 } })).toEqual({ in: 9, cacheW: 0, cacheR: 0, out: 5 })
    expect(apiTokens('openai', {})).toBeUndefined()
  })
  it('照專案和角色加總，沒回報用量的記次數', () => {
    const use: AiUse = { tokens: { in: 1, cacheW: 2, cacheR: 3, out: 4 }, usd: 0.5, secs: 10, ok: true }
    let doc: UsageDoc | undefined
    for (const [who, u] of [['be', use], ['be', use], ['qa', { secs: 5, ok: false }]] as [UseTag['who'], AiUse][]) doc = addToDoc(doc, 'f', who, u)
    expect(doc!.flows.f).toMatchObject({ calls: 3, unknown: 1, usd: 1, secs: 25, tokens: { in: 2, out: 8 } })
    expect(doc!.flows.f.by.be.calls).toBe(2)
    expect(useText(doc!.flows.f)).toBe('3 次・20 token・約 $1.00')
    expect([tokenText(12345), tokenText(1234567)]).toEqual(['1.2 萬', '123 萬'])
  })
})
