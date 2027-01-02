import { describe, expect, it } from 'vitest'
import { dutyOf, hasTeam, teamSize } from './floors'
import { expText, stockAlerts, stockByPlace, stockLine, stockState } from './stock'
import type { StockDoc, StockItem } from './types'

const it1 = (id: number, name: string, place: string, days: number | null, note?: string): StockItem => ({ id, name, kind: '零食', place, days, note })
const doc: StockDoc = { updatedAt: '', places: ['A', 'B', 'C'], items: [it1(1, '餅乾', 'A', 30), it1(2, '牛奶', 'A', 0), it1(3, '剪刀', 'B', null, '紅色'), it1(4, '糖', 'A', 7), it1(5, '鹽', 'B', 8)] }

describe('倉管的帳本', () => {
  it('到期當天就算過期，7 天內算快到期', () => {
    expect([-1, 0, 1, 7, 8, null].map(days => stockState({ days }))).toEqual(['bad', 'bad', 'soon', 'soon', 'ok', 'none'])
    expect([-2, 0, 3, null].map(expText)).toEqual(['過期 2 天', '今天到期', '還有 3 天', ''])
  })
  it('照位置列、先到期的在前、空位置也列；找東西時只列有的', () => {
    expect(stockByPlace(doc).map(p => [p.place, p.items.map(x => x.id)])).toEqual([['A', [2, 4, 1]], ['B', [5, 3]], ['C', []]])
    expect(stockByPlace(doc, ' 紅色 ').map(p => p.place)).toEqual(['B']); expect(stockByPlace(null)).toEqual([])
  })
  it('招牌和要先處理的', () => {
    expect(stockAlerts(doc).map(x => x.id)).toEqual([2, 4]); expect(stockLine(doc)).toBe('1 樣過期・1 樣快到期')
    expect(stockLine({ ...doc, items: [doc.items[0]] })).toBe('管 1 樣東西'); expect(stockLine({ ...doc, items: [] })).toBe('還沒登記東西'); expect(stockLine(null)).toBe('還沒有帳本')
  })
  it('家庭科有值班的倉管和廚師，但不會因此變成會開發專案的科室', () => {
    expect(dutyOf('家庭').map(x => x.name)).toEqual(['倉管', '廚師']); expect(dutyOf('工作')).toEqual([]); expect(hasTeam('家庭')).toBe(false); expect(teamSize('家庭')).toBe(3)
  })
})
