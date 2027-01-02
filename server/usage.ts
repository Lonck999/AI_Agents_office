// AI 花費紀錄：呼叫 AI 的地方（ai.ts、coder.ts）做完就回報一筆，這裡知道是誰在做哪個專案
//   每一筆寫進 data/usage.jsonl（之後要查細節、定上限用），加總放資料庫的 usage 文件給任務牆看
import { AsyncLocalStorage } from 'node:async_hooks'
import type { AiUse, Tokens } from '../src/domain/usage.ts'

export interface UseTag { /** 專案 id；科長只知道 repo，由收的人對回專案 */ flow?: string; repo?: string; dept?: string; who: string; what?: string }
const tags = new AsyncLocalStorage<UseTag>()
/** fn 裡面叫的 AI 都算在這個人頭上 */
export const asUser = <T>(tag: UseTag, fn: () => T): T => tags.run(tag, fn)

/** 現在是誰在叫 AI */
export const currentUser = () => tags.getStore()?.who

type Sink = (tag: UseTag, use: AiUse) => void
let sink: Sink | null = null
export function onUse(fn: Sink | null) { sink = fn }
/** 記不成不能影響工作 */
export function report(use: AiUse) {
  try { sink?.(tags.getStore() || { who: 'other' }, use) } catch (e) { console.error('[office] 花費紀錄寫不進去：', (e as Error).message) }
}

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
type Raw = Record<string, unknown>
const claudeTokens = (u: Raw): Tokens => ({ in: n(u.input_tokens), cacheW: n(u.cache_creation_input_tokens), cacheR: n(u.cache_read_input_tokens), out: n(u.output_tokens) })

/** Claude Code 的結果（json 和 stream-json 的最後一行一樣） */
export function claudeUse(j: Raw | null): Pick<AiUse, 'tokens' | 'usd' | 'model' | 'turns'> {
  if (!j?.usage) return {}
  return { tokens: claudeTokens(j.usage as Raw), usd: n(j.total_cost_usd), model: Object.keys((j.modelUsage as Raw) || {}).join('+') || undefined, turns: n(j.num_turns) || undefined }
}
/** 逾時被砍、沒有結果那一行：把已經收到的每一則訊息加起來（同一則會重複出現，只算一次） */
export function claudePartial(out: string): Pick<AiUse, 'tokens' | 'model' | 'partial'> {
  const seen = new Map<string, Tokens>(); let model: string | undefined
  for (const line of out.split('\n')) {
    if (!line.includes('"assistant"')) continue
    try {
      const m = (JSON.parse(line) as { type?: string; message?: { id?: string; model?: string; usage?: Raw } })
      if (m.type !== 'assistant' || !m.message?.id || !m.message.usage) continue
      seen.set(m.message.id, claudeTokens(m.message.usage)); model = m.message.model || model
    } catch { /* 半行 */ }
  }
  if (!seen.size) return {}
  const sum: Tokens = { in: 0, cacheW: 0, cacheR: 0, out: 0 }
  for (const t of seen.values()) { sum.in += t.in; sum.cacheW += t.cacheW; sum.cacheR += t.cacheR; sum.out += t.out }
  return { tokens: sum, model, partial: true }
}
/** 直接打 API 的三家：欄位名稱都不一樣，沒有價格 */
export function apiTokens(provider: string, j: Raw): Tokens | undefined {
  if (provider === 'anthropic') return j.usage ? claudeTokens(j.usage as Raw) : undefined
  if (provider === 'openai') {
    const u = j.usage as Raw | undefined; if (!u) return undefined
    const cached = n((u.prompt_tokens_details as Raw | undefined)?.cached_tokens)
    return { in: n(u.prompt_tokens) - cached, cacheW: 0, cacheR: cached, out: n(u.completion_tokens) }
  }
  const u = j.usageMetadata as Raw | undefined; if (!u) return undefined
  const cached = n(u.cachedContentTokenCount)
  return { in: n(u.promptTokenCount) - cached, cacheW: 0, cacheR: cached, out: n(u.candidatesTokenCount) + n(u.thoughtsTokenCount) }
}
