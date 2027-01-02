import { expect, it } from 'vitest'
import { BOOK_Z, ROUND, STAND_Z, STOVE_Z, cookAt } from './cook'

const at = Array.from({ length: ROUND * 50 }, (_, i) => cookAt(i / 50))
it('一輪：寫食譜 → 走去爐台 → 攪 → 嚐 → 走回來，大半時間在寫', () => {
  expect(at.map(x => x.act).filter((a, i, l) => a !== l[i - 1])).toEqual(['write', 'walk', 'stir', 'taste', 'walk'])
  expect(at.filter(x => x.act === 'write').length / at.length).toBeGreaterThan(.5)
})
it('位置連續、不穿過料理檯和爐台，一輪接一輪不會跳', () => {
  const loop = [...at, at[0]]
  for (let i = 1; i < loop.length; i++) expect(Math.hypot(loop[i].x - loop[i - 1].x, loop[i].z - loop[i - 1].z)).toBeLessThan(.06)
  for (const p of at) { expect(p.z).toBeLessThanOrEqual(STAND_Z); expect(p.z).toBeGreaterThanOrEqual(STOVE_Z); expect(p.k).toBeGreaterThanOrEqual(0); expect(p.k).toBeLessThanOrEqual(1) }
  expect(BOOK_Z - .65 - STAND_Z).toBeGreaterThan(.45) // 身體前緣不插進檯面
})
