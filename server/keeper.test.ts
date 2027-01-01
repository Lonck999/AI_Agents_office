import { describe, expect, it } from 'vitest'
import { createKeeper, noticeOf, type KeeperDeps, type Ledger } from './keeper.ts'
import type { StockDoc, StockItem } from '../src/domain/types.ts'

const item = (id: number, days: number | null, name = '東西' + id): StockItem => ({ id, name, kind: '調料', place: '房間中膠箱1', exp: days == null ? null : '2027-02-10', days })
/** 假帳本：told 會把 due 拿掉、換版本 */
function setup(l: Ledger, at = '2027-02-03T09:01:00', o: Partial<KeeperDeps> = {}) {
  const sent: string[] = [], runs: string[][] = [], docs: StockDoc[] = [], logs: string[] = []
  const s = { v: 1, now: new Date(at) }
  const k = createKeeper({
    version: () => String(s.v), now: () => s.now, log: x => logs.push(x), save: d => docs.push(d),
    send: async t => { sent.push(t) },
    run: async a => { runs.push(a); if (a[0] === 'told') { l.due = l.due.filter(x => !(x.id === Number(a[1]) && x.which === a[2])); s.v++; return '' } return JSON.stringify(l) },
    ...o,
  })
  return { k, s, sent, runs, docs, logs }
}
const due = (): Ledger => ({ places: ['房間中膠箱1'], items: [item(1, 7, '醬油'), item(2, 0, '牛奶'), item(3, null)], due: [{ id: 1, which: 'warn' }, { id: 2, which: 'day' }] })

describe('倉管', () => {
  it('過了早上 9 點才告知，同一天的合成一則，送完標記就不再送', async () => {
    const t = setup(due(), '2027-02-03T08:59:00')
    await t.k.check(); expect(t.sent).toEqual([]); expect(t.docs).toHaveLength(1)
    t.s.now = new Date('2027-02-03T09:00:00')
    await t.k.check(); await t.k.check(); await t.k.check()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('請丟掉：\n・牛奶（房間中膠箱1）'); expect(t.sent[0]).toContain('一週內到期，記得先用：\n・醬油')
    expect(t.runs.filter(x => x[0] === 'told')).toEqual([['told', '1', 'warn'], ['told', '2', 'day']])
  })
  it('沒送成功就不標記，下次再送', async () => {
    let bad = true; const ok: string[] = []
    const t = setup(due(), undefined, { send: async x => { if (bad) throw new Error('斷網'); ok.push(x) } })
    await t.k.check(); expect(t.runs.some(x => x[0] === 'told')).toBe(false); expect(t.logs).toEqual(['斷網'])
    bad = false; await t.k.check(); expect(ok).toHaveLength(1)
  })
  it('標記寫不進帳本，也不會一直重送', async () => {
    const l = due(), t = setup(l, undefined, { run: async a => { if (a[0] === 'told') throw new Error('寫不進去'); return JSON.stringify(l) } })
    await t.k.check(); await t.k.check(); await t.k.check()
    expect(t.sent).toHaveLength(1)
  })
  it('帳本沒變就不重讀；換了一天會重算天數；沒有帳本什麼都不做', async () => {
    const t = setup({ places: [], items: [], due: [] })
    await t.k.check(); await t.k.check(); expect(t.runs).toHaveLength(1)
    t.s.now = new Date('2027-02-04T00:01:00'); await t.k.check(); expect(t.runs).toHaveLength(2)
    const none = setup(due(), undefined, { version: () => null }); await none.k.check(); expect(none.runs).toEqual([])
  })
  it('沒接 Telegram 只更新畫面，也不標記', async () => {
    const t = setup(due(), undefined, { send: undefined }); await t.k.check()
    expect(t.docs).toHaveLength(1); expect(t.runs).toEqual([['json']])
  })
  it('沒有要告知的就不組訊息；過期好幾天的寫明天數', () => {
    expect(noticeOf({ places: [], items: [], due: [] })).toBeNull()
    expect(noticeOf({ places: [], items: [item(1, -3)], due: [{ id: 1, which: 'day' }] })).toContain('過期 3 天')
  })
})
