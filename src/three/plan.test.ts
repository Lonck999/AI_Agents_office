import { describe, expect, it } from 'vitest'
import type { Item, Member } from '../domain/types'
import { deptList } from '../domain/rules'
import { buildPlan } from './plan'

const item = (id: string, dept?: string, status: Item['status'] = 'pending'): Item => ({ id, kind: 'chat', status, updated: '2026-12-01T00:00:00Z', dept })
const host = (items: Item[]): Member => ({ key: 'host', idx: 0, host: true, nick: '', items, msgs: [] })

describe('樓層表', () => {
  it('局長自己看：1F 大廳、2F 局長、七個科室各一層、頂樓花園', () => {
    const p = buildPlan(host([item('a', '工作'), item('b', '工作'), item('c', '學習')]), true)
    expect(p.floors.map(f => f.t)).toEqual(['lobby', 'boss', 'dept', 'dept', 'dept', 'dept', 'dept', 'dept', 'dept', 'garden'])
    expect(p.short[3]).toBe('工作')
    expect(p.desc[3]).toBe('工作・2 件案子')
    expect(p.desc[7]).toBe('學習・1 件案子')
    expect(p.name[10]).toBe('10F')
    expect(p.short[4]).toBe('遊戲')
  })
  it('沒分類或分類不認得的案件才會多出「其他」層', () => {
    expect(buildPlan(host([item('a', '工作')]), true).floors).toHaveLength(10)
    const p = buildPlan(host([item('a'), item('b', '亂寫')]), true)
    expect(p.floors).toHaveLength(11)
    expect(p.short[10]).toBe('其他')
    expect(p.desc[10]).toBe('其他・2 件案子')
  })
  it('結案、撤案不佔座位', () => {
    const p = buildPlan(host([item('a', '工作'), item('b', '工作', 'confirmed'), item('c', '工作', 'dismissed')]), true)
    expect(p.desc[3]).toBe('工作・1 件案子')
  })
  it('朋友來看：只有一層承辦區，不透露科室分類', () => {
    const p = buildPlan(host([item('a', '工作'), item('b', '財務')]), false)
    expect(p.floors.map(f => f.t)).toEqual(['lobby', 'boss', 'dept', 'garden'])
    expect(p.desc[3]).toBe('承辦區・2 件案子')
    expect(Object.values(p.short)).not.toContain('財務')
  })
  it('新增的科室多一層，排在內建七個後面、花園前面；就算沒人也有樓層', () => {
    const p = buildPlan(host([item('a', '健康')]), true, deptList(['健康', '旅行']))
    expect(p.floors).toHaveLength(12)
    expect(p.short[10]).toBe('健康')
    expect(p.desc[10]).toBe('健康・1 件案子')
    expect(p.desc[11]).toBe('旅行・0 件案子')
    expect(p.short[12]).toBe('花園')
  })
  it('科室被拆掉後，原本的案件回到「其他」', () => {
    const p = buildPlan(host([item('a', '健康')]), true, deptList())
    expect(p.short[10]).toBe('其他')
  })
  it('本機版：科室標示也算固定角色（科長＋團隊）', () => {
    const p = buildPlan(host([]), true, ['工作', '家庭'], d => d === '工作' ? 7 : 1)
    expect(p.desc[3]).toBe('工作・7 位團隊・0 件案子')
    expect(p.desc[4]).toBe('家庭・1 位團隊・0 件案子')
  })
  it('本機版：有事情等局長決定就接在後面，0 件不顯示', () => {
    const p = buildPlan(host([]), true, ['工作', '家庭'], d => d === '工作' ? 8 : 0, d => d === '工作' ? 2 : 0)
    expect(p.desc[3]).toBe('工作・8 位團隊・0 件案子・2 件事情待你決策')
    expect(p.desc[4]).toBe('家庭・0 件案子')
  })
  it('本機版：改成顯示團隊手上的專案數', () => {
    const p = buildPlan(host([item('a', '工作')]), true, ['工作'], () => 8, () => 1, d => d === '工作' ? 2 : 0)
    expect(p.desc[3]).toBe('工作・8 位團隊・2 個專案進行中・1 件事情待你決策')
  })
})
