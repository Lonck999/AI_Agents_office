// AI 花費紀錄（純函式）：每叫一次 AI 記一筆，照專案、照角色加總
export interface Tokens { in: number; cacheW: number; cacheR: number; out: number }
/** 叫一次 AI 的用量；tokens 沒有＝這個 AI 沒回報用量（例如 Codex、Gemini CLI） */
export interface AiUse {
  tokens?: Tokens
  /** 照 API 定價換算的美金；訂閱方案不會真的扣這筆錢 */
  usd?: number
  model?: string; turns?: number; secs: number; ok: boolean
  /** 跑到一半被砍掉，只數得到一部分 */
  partial?: boolean
}
export interface UseSum { calls: number; /** 沒有完整用量的次數：總數會比實際少 */ unknown: number; tokens: Tokens; usd: number; secs: number }
export interface FlowUse extends UseSum { by: Record<string, UseSum> }
export interface UsageDoc { flows: Record<string, FlowUse>; updatedAt?: string }

export const emptySum = (): UseSum => ({ calls: 0, unknown: 0, tokens: { in: 0, cacheW: 0, cacheR: 0, out: 0 }, usd: 0, secs: 0 })
export function addUse(s: UseSum, u: AiUse): UseSum {
  const t = u.tokens
  return {
    calls: s.calls + 1, unknown: s.unknown + (!t || u.partial ? 1 : 0), usd: s.usd + (u.usd || 0), secs: s.secs + u.secs,
    tokens: { in: s.tokens.in + (t?.in || 0), cacheW: s.tokens.cacheW + (t?.cacheW || 0), cacheR: s.tokens.cacheR + (t?.cacheR || 0), out: s.tokens.out + (t?.out || 0) },
  }
}
export function addToDoc(doc: UsageDoc | undefined, flow: string, who: string, u: AiUse): UsageDoc {
  const f = doc?.flows?.[flow] || { ...emptySum(), by: {} }
  return { ...doc, flows: { ...doc?.flows, [flow]: { ...addUse(f, u), by: { ...f.by, [who]: addUse(f.by[who] || emptySum(), u) } } } }
}
export const totalTokens = (t: Tokens) => t.in + t.cacheW + t.cacheR + t.out
/** 1234567 → 123 萬；不到一萬就寫原數字 */
export const tokenText = (n: number) => (n < 1e4 ? String(n) : n < 1e5 ? `${(n / 1e4).toFixed(1)} 萬` : `${Math.round(n / 1e4).toLocaleString('en-US')} 萬`)
export const usdText = (n: number) => `$${n < .01 && n > 0 ? '0.01' : n.toFixed(2)}`
/** 一行：叫了幾次、多少 token、換算多少錢 */
export const useText = (s: UseSum) => `${s.calls} 次・${tokenText(totalTokens(s.tokens))} token・約 ${usdText(s.usd)}`
