// 倉管的帳本怎麼排、怎麼講（純函式，畫面和後端共用）
import type { StockDoc, StockItem } from './types.ts'

export type StockState = 'bad' | 'soon' | 'ok' | 'none'
/** 過期（含今天到期）、一週內到期、還早、沒有到期日 */
export const stockState = (x: Pick<StockItem, 'days'>): StockState => (x.days == null ? 'none' : x.days <= 0 ? 'bad' : x.days <= 7 ? 'soon' : 'ok')
export const expText = (days: number | null) => (days == null ? '' : days < 0 ? `過期 ${-days} 天` : days === 0 ? '今天到期' : `還有 ${days} 天`)

const byExp = (a: StockItem, b: StockItem) => (a.days ?? 1e9) - (b.days ?? 1e9) || a.id - b.id
/** 每個位置有什麼（空的位置也要列），先到期的排前面；word 找品名、備註、分類 */
export function stockByPlace(s: StockDoc | null, word = '') {
  const w = word.trim(), hit = (s?.items || []).filter(x => !w || [x.name, x.note, x.kind].some(t => t?.includes(w)))
  return (s?.places || []).map(place => ({ place, items: hit.filter(x => x.place === place).sort(byExp) })).filter(x => !w || x.items.length)
}
export const stockAlerts = (s: StockDoc | null) => (s?.items || []).filter(x => ['bad', 'soon'].includes(stockState(x))).sort(byExp)
/** 招牌上的一句話 */
export function stockLine(s: StockDoc | null) {
  if (!s) return '還沒有帳本'
  const bad = s.items.filter(x => stockState(x) === 'bad').length, soon = s.items.filter(x => stockState(x) === 'soon').length
  return [bad ? `${bad} 樣過期` : '', soon ? `${soon} 樣快到期` : ''].filter(Boolean).join('・') || (s.items.length ? `管 ${s.items.length} 樣東西` : '還沒登記東西')
}
