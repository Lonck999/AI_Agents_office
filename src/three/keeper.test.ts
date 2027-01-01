import { expect, it } from 'vitest'
import { legsTotal } from '../domain/flow'
import { AISLE_Z, GATE_X, PATROL, SEAT_Z, patrolLegs, stopsFor } from './keeper'

const size = { cols: 4, rows: 3, width: 8.2 }, rounds = Array.from({ length: 500 }, (_, i) => 49966000 + i)

it('每輪看 1～3 格、欄位不重複；久了每一格都會看到', () => {
  const seen = new Set<string>()
  for (const r of rounds) {
    const s = stopsFor(r, size); expect(s.length).toBeGreaterThanOrEqual(1); expect(s.length).toBeLessThanOrEqual(3)
    expect(new Set(s.map(x => x.col)).size).toBe(s.length)
    s.forEach(x => { expect(x.col).toBeLessThan(4); expect(x.row).toBeLessThan(3); seen.add(`${x.col},${x.row}`) })
  }
  expect(seen.size).toBe(12)
})
it('同一輪結果固定（畫面重蓋接得上），而且一輪時間夠走完、還能坐一陣子', () => {
  for (const r of rounds) { expect(patrolLegs(r, size)).toEqual(patrolLegs(r, size)); expect(legsTotal(patrolLegs(r, size))).toBeLessThan(PATROL - 6) }
})
it('路線連續、從座位出發回到座位；只從椅子側邊進出，不穿過椅子', () => {
  for (const r of rounds) {
    const pts = patrolLegs(r, size).flatMap(l => l.path)
    expect(pts[0]).toEqual([0, SEAT_Z]); expect(pts[pts.length - 1]).toEqual([0, SEAT_Z])
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i]
      expect(ax === bx || az === bz).toBe(true) // 都走直線，不斜切
      if (az !== bz) { expect(Math.abs(ax)).toBe(GATE_X); expect([az, bz].sort()).toEqual([AISLE_Z, SEAT_Z].sort()) }
    }
  }
})
