import { expect, it } from 'vitest'
import { cookLine, findRecipes, nextTip, safeUrl } from './cook'
import type { CookDoc, Recipe } from './types'

const r = (id: number, name: string, o: Partial<Recipe> = {}): Recipe => ({ id, name, ings: [], steps: [], logs: [], added: '2027-01-01', ...o })
const doc: CookDoc = { updatedAt: '', recipes: [r(1, '雙皮奶', { ings: ['蛋白 2 顆'], logs: [{ date: '2027-01-03', next: '多一顆蛋白' }] }), r(2, '鹽蔥雞'), r(3, '奶酥', { logs: [{ date: '2027-01-02', next: '少糖' }, { date: '2027-01-09', taste: '剛好' }] })] }

it('最近做過的在前；可以用材料找', () => {
  expect(findRecipes(doc).map(x => x.id)).toEqual([3, 1, 2]); expect(findRecipes(doc, ' 蛋白 ').map(x => x.id)).toEqual([1]); expect(findRecipes(null)).toEqual([])
})
it('「下次這樣改」只看最近一次', () => { expect(doc.recipes.map(nextTip)).toEqual(['多一顆蛋白', '', '']) })
it('招牌', () => { expect(cookLine(doc)).toBe('3 份食譜・1 道下次要改'); expect(cookLine({ ...doc, recipes: [] })).toBe('還沒記食譜'); expect(cookLine(null)).toBe('還沒有食譜本') })
it('來源只有 http(s) 才給連結', () => { expect(safeUrl('https://a.b')).toBe('https://a.b'); expect(safeUrl('javascript:alert(1)')).toBeUndefined(); expect(safeUrl(null)).toBeUndefined() })
