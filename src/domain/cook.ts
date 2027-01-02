// 廚師的食譜怎麼排、怎麼講（純函式）
import type { CookDoc, CookLog, Recipe } from './types.ts'

/** 檢討的四項，照這個順序顯示 */
export const LOG_PARTS: [keyof Omit<CookLog, 'date'>, string][] = [['taste', '這次吃起來'], ['better', '可以改進'], ['why', '原因'], ['next', '下次這樣改']]
/** 上次做完說好下次要改的；最近一次沒寫就沒有（更早的已經試過了） */
export const nextTip = (r: Recipe) => r.logs[r.logs.length - 1]?.next || ''
const lastAt = (r: Recipe) => r.logs[r.logs.length - 1]?.date || r.added
/** 最近做過或加入的在前；word 找菜名、備註、材料 */
export function findRecipes(c: CookDoc | null, word = '') {
  const w = word.trim()
  return (c?.recipes || []).filter(r => !w || [r.name, r.note, ...r.ings].some(t => t?.includes(w))).sort((a, b) => lastAt(b).localeCompare(lastAt(a)) || b.id - a.id)
}
/** 招牌上的一句話 */
export function cookLine(c: CookDoc | null) {
  if (!c) return '還沒有食譜本'
  const tips = c.recipes.filter(nextTip).length
  return c.recipes.length ? `${c.recipes.length} 份食譜` + (tips ? `・${tips} 道下次要改` : '') : '還沒記食譜'
}
/** 只讓 http(s) 的來源變成連結 */
export const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\//.test(u) ? u : undefined)
