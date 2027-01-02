import { expect, it } from 'vitest'
import { createCook } from './cook.ts'
import type { CookDoc } from '../src/domain/types.ts'

it('帳本有變才重讀；讀失敗下次再試；沒有帳本什麼都不做', async () => {
  let v: string | null = null, bad = false, runs = 0
  const docs: CookDoc[] = [], logs: string[] = []
  const c = createCook({ version: () => v, run: async () => { runs++; if (bad) throw new Error('壞了'); return '{"recipes":[]}' }, save: d => docs.push(d), log: s => logs.push(s) })
  await c.check(); expect(runs).toBe(0)
  v = '1'; await c.check(); await c.check(); expect(runs).toBe(1); expect(docs).toHaveLength(1)
  v = '2'; bad = true; await c.check(); expect(logs).toEqual(['壞了'])
  bad = false; await c.check(); await c.check(); expect(runs).toBe(3); expect(docs).toHaveLength(2)
})
