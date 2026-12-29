// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ChiefReport, Flow, FlowCard } from '../src/domain/types.ts'
import { createApi, createTelegram, digestDue, digestOf, itemsOf, readSettings, roundAnswers, type Actions, type Api } from './telegram.ts'

const flow = (x: Partial<Flow> = {}): Flow => ({ id: 'p1', project: '記帳', stage: 'dev', dept: '工作', sort: { msgs: [] }, pm: { qa: [] }, sa: { qa: [], feedback: [], rev: 0 }, cards: [], beats: [], updatedAt: '', ...x })
const card = (id: string, x: Partial<FlowCard> = {}): FlowCard => ({ id, flowId: 'p1', dept: '工作', from: 'pm', kind: 'question', text: '問題 ' + id, status: 'open', at: '', round: 'r', ...x })
const report = (x: Partial<ChiefReport> = {}): ChiefReport => ({ id: 'o/r#1', dept: '工作', repo: 'o/r', number: 1, title: 'T', url: 'u', author: 'a', branch: 'b', base: 'main', sha: 'aaa', state: 'request', updatedAt: '', ...x })

function setup(flows: Flow[] = []) {
  const file = join(mkdtempSync(join(tmpdir(), 'office-tg-')), 'telegram.json')
  const s = { flows, reports: [] as ChiefReport[], broken: false, deputy: false, now: Date.parse('2026-12-29T01:00:00Z') }, sent: string[] = [], docs: string[] = [], logs: string[] = []
  const close = (id: string, status: 'answered' | 'approved') => { for (const f of s.flows) for (const c of f.cards) if (c.id === id) c.status = status }
  const act = {
    approve: vi.fn((id: string) => close(id, 'approved')), reply: vi.fn((id: string) => close(id, 'answered')), answerRound: vi.fn((id: string, _a?: Record<number, string>) => { for (const f of s.flows) { const r = f.cards.find(c => c.id === id)?.round; for (const c of f.cards) if (c.round === r) c.status = 'answered' } }),
    sortAnswer: vi.fn(), confirm: vi.fn(), retry: vi.fn((): void => { s.flows[0].error = undefined }), change: vi.fn(async (): Promise<unknown> => ({})),
    designFiles: vi.fn(() => ({ readme: '', html: '<p>hi' })), merge: vi.fn(async (): Promise<{ note?: string }> => ({ note: '分支改名' })),
    depts: () => ['工作', '學習'], addDept: vi.fn(), addProject: vi.fn(),
    writeRule: vi.fn(async () => ({ url: 'https://github.com/o/r/pull/9' })), dismissRule: vi.fn(),
  }
  const api: Api = async (_m, p, doc) => { if (s.broken) throw new Error('斷線'); if (doc) docs.push(doc.name); else sent.push(String(p.text)) }
  const make = () => createTelegram({ api, user: 42, file, flows: () => s.flows, reports: () => s.reports, act, deputy: () => s.deputy, now: () => s.now, log: x => logs.push(x) })
  const t = make()
  return { s, t, act, sent, docs, logs, make, do: async (cmd: string, target: unknown = '', text = '') => { try { return await t.command({ cmd, target, text }) } finally { await t.sync() } } }
}

describe('傳到手機', () => {
  it('每件事有編號、只送一次，重開也不重送、編號不重用', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'push' })] })])
    await o.t.sync(); await o.t.sync(); await o.make().sync()
    expect(o.sent).toHaveLength(1); expect(o.sent[0]).toContain('👉 回「#1 同意」（同意 push 並開 PR）')
    o.s.flows[0].cards = [card('b')]; await o.make().sync()
    expect(o.sent[1]).toContain('👉 回「#2 你的回答」')
  })
  it('沒送成功的，連上後會再送', async () => {
    const o = setup([flow({ cards: [card('a')] })])
    o.s.broken = true; await o.t.sync(); expect(o.logs).toEqual(['斷線'])
    o.s.broken = false; await o.t.sync(); expect(o.sent).toHaveLength(1)
  })
  it('太長切成幾則，不會漏字', async () => {
    const o = setup([flow({ cards: [card('a', { text: '字'.repeat(9000) })] })]); await o.t.sync()
    expect(o.sent).toHaveLength(3); expect(o.sent.join('').match(/字/g)).toHaveLength(9000)
  })
  it('設計請示附上可以點的檔案', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'design' })] })]); await o.t.sync()
    expect(o.docs).toEqual(['design.html'])
  })
  it('小功能做好會通知一次；剛接上時以前做好的不補通知', async () => {
    const sl = (id: string, status: 'todo' | 'done') => ({ id, title: '功能' + id, delivers: '', demo: '', accept: [], blockedBy: [], status })
    const o = setup([flow({ dev: { branch: 'x', tasks: [], slices: [sl('1', 'done'), sl('2', 'todo')] } })])
    await o.t.sync(); expect(o.sent).toEqual([])
    o.s.flows[0].dev!.slices![1].status = 'done'; await o.t.sync(); await o.t.sync()
    expect(o.sent).toHaveLength(1); expect(o.sent[0]).toContain('2/2「功能2」')
  })
})

describe('副局長代理中', () => {
  const qa = () => card('a', { kind: 'approval', action: 'qa' })
  it('要決定的事不傳給局長，但有編號、交得進去；處理完就不會再傳', async () => {
    const o = setup([flow({ cards: [qa()] })]); o.s.deputy = true; await o.t.sync()
    expect(o.sent).toEqual([]); expect(await o.do('list')).toContain('#1 ')
    await o.do('say', 1, '通過'); expect(o.act.reply).toHaveBeenCalledWith('a', '通過')
    o.s.now += 3600_000; await o.t.sync(); expect(o.sent).toEqual([])
  })
  it('30 分鐘沒人處理才傳，編號不變、只傳一次，重開也照算', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'design' })] })]); o.s.deputy = true; await o.t.sync()
    o.s.now += 29 * 60_000; await o.make().sync(); expect(o.sent).toEqual([])
    o.s.now += 60_000; await o.make().sync(); await o.make().sync()
    expect(o.sent).toHaveLength(1); expect(o.sent[0]).toContain('👉 回「#1 同意」'); expect(o.docs).toEqual(['design.html'])
  })
  it('局長回來了：還沒處理的馬上傳；代理前已經傳過的不重傳', async () => {
    const o = setup([flow({ cards: [card('old')] })]); await o.t.sync(); expect(o.sent).toHaveLength(1)
    o.s.deputy = true; o.s.flows[0].cards.push(card('new', { round: 'r2' })); await o.t.sync(); expect(o.sent).toHaveLength(1)
    o.s.deputy = false; await o.t.sync(); expect(o.sent).toHaveLength(2); expect(o.sent[1]).toContain('問題 new')
  })
})

describe('局長的回覆', () => {
  it('同意、回答；處理過的編號不能再用；問題不能只說同意', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval' }), card('b')] })]); await o.t.sync()
    await o.do('ok', 1); await expect(o.do('ok', 1)).rejects.toThrow('已經處理過'); expect(o.act.approve).toHaveBeenCalledTimes(1)
    await expect(o.do('ok', 2)).rejects.toThrow('要寫回答'); await expect(o.do('say', 2, ' ')).rejects.toThrow('要寫內容')
    await o.do('say', '2', '三個人用'); expect(o.act.reply).toHaveBeenCalledWith('b', '三個人用')
    await expect(o.do('ok', '')).rejects.toThrow(); await expect(o.do('ok', 99)).rejects.toThrow()
  })
  it('合併照局長看到的那一版：PR 有新推送，舊編號就沒用（還沒重算完也一樣）', async () => {
    const o = setup(); o.s.reports = [report()]; await o.t.sync()
    o.s.reports = [report({ sha: 'bbb' })]
    await expect(o.do('ok', 1)).rejects.toThrow('已經處理過'); expect(o.act.merge).not.toHaveBeenCalled()
    o.act.merge.mockImplementationOnce(async () => { o.s.reports = [report({ sha: 'bbb', state: 'merged' })]; return { note: '' } })
    expect(await o.do('ok', 2)).toContain('合併好了'); expect(o.act.merge).toHaveBeenCalledWith('o/r#1', 'bbb')
    expect(o.sent).toHaveLength(2)
  })
  it('合併失敗會說原因，並用新編號重新請示', async () => {
    const o = setup(); o.s.reports = [report()]; o.act.merge.mockRejectedValueOnce(new Error('有衝突')); await o.t.sync()
    await expect(o.do('ok', 1)).rejects.toThrow('有衝突'); expect(o.sent[1]).toMatch(/^#2 /)
  })
  it('再試一次後又出同樣的錯，會重新通知', async () => {
    const o = setup([flow({ error: '沒網路' })]); o.act.retry.mockImplementation(() => {}); await o.t.sync()
    await o.do('ok', 1); expect(o.sent).toHaveLength(2)
  })
  it('分類結果：可以回覆改掉，看不懂就不動、編號還在；同意會建新科室', async () => {
    const o = setup([flow({ stage: 'repo', sort: { msgs: [], proposal: { dept: '健身', isNew: true, reason: 'r', repoName: 'gym' } } })]); await o.t.sync()
    await expect(o.do('say', 1, '放到 不存在 的科室')).rejects.toThrow('看不懂'); expect(o.act.confirm).not.toHaveBeenCalled()
    await o.do('say', 1, '學習 my-gym'); expect(o.act.confirm).toHaveBeenLastCalledWith('p1', '學習', 'my-gym'); expect(o.act.addDept).not.toHaveBeenCalled()
    await o.do('ok', 2); expect(o.act.addDept).toHaveBeenCalledWith('健身'); expect(o.act.confirm).toHaveBeenLastCalledWith('p1', '健身', 'gym')
  })
  it('不同意 push 之後還有路可以回來（舊的 push 卡片）', async () => {
    const o = setup([flow({ stage: 'pr-ask', cards: [card('a', { kind: 'approval', action: 'push' })] })]); await o.t.sync()
    await o.do('say', 1, '先不要'); expect(o.sent[1]).toContain('還沒 push 開 PR'); await o.do('ok', 2); expect(o.act.retry).toHaveBeenCalled()
  })
})

describe('指令', () => {
  it('開專案、回報 bug（專案名稱要對）、看進度', async () => {
    const o = setup([flow({ stage: 'pr', cards: [card('a')] })]); await o.t.sync()
    await o.do('new', '相簿', '放照片'); expect(o.act.addProject).toHaveBeenCalledWith('相簿', '放照片')
    await o.do('bug', '記帳', '日期錯'); expect(o.act.change).toHaveBeenCalledWith('p1', 'bug', '日期錯')
    await expect(o.do('feature', '記', 'x')).rejects.toThrow('有：記帳'); await expect(o.do('rm', 1)).rejects.toThrow('不認得')
    const s = await o.do('list'); expect(s).toContain('【記帳】PR 已開'); expect(s).toContain('#1 ')
  })
})

describe('連線', () => {
  it('錯誤訊息不會帶 token', async () => {
    const api = createApi('1:SECRET', (async (u: string) => { throw new Error('bad ' + u) }) as unknown as typeof fetch)
    const m = await api('getMe', {}).then(() => '', e => (e as Error).message); expect(m).toContain('***'); expect(m).not.toContain('SECRET')
  })
  it('一般用 JSON，檔案用表單', async () => {
    const got: { url: string; body: unknown }[] = []
    const api = createApi('1:x', (async (url: string, i: RequestInit) => { got.push({ url, body: i.body }); return Response.json({ ok: true, result: 5 }) }) as unknown as typeof fetch)
    expect(await api('sendMessage', { a: 1 })).toBe(5); expect(got[0]).toEqual({ url: 'https://api.telegram.org/bot1:x/sendMessage', body: '{"a":1}' })
    await api('sendDocument', { chat_id: 1 }, { name: 'd.html', content: 'hi' })
    const f = got[1].body as FormData; expect(f.get('chat_id')).toBe('1'); expect((f.get('document') as File).name).toBe('d.html')
  })
  it('設定不完整就不啟動', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'office-tg-')), 'token.txt')
    expect(readSettings(f, '42')).toBeNull(); expect(readSettings(undefined, '42')).toBeNull()
    writeFileSync(f, 'X=1\n'); expect(readSettings(f, '42')).toBeNull()
    writeFileSync(f, 'TELEGRAM_BOT_TOKEN=1:a\n'); expect(readSettings(f, undefined)).toBeNull(); expect(readSettings(f, 'abc')).toBeNull(); expect(readSettings(f, '42')).toEqual({ token: '1:a', user: 42 })
  })
})

describe('副局長摘要', () => {
  const at = (h: number, m = 0) => { const d = new Date(2026, 11, 23, h, m); return d }
  it('過了 21:30 才送，一天一次', () => {
    expect(digestDue(at(21, 29), undefined)).toBe(false)
    expect(digestDue(at(21, 30), undefined)).toBe(true)
    expect(digestDue(at(22), at(21, 31).toISOString())).toBe(false) // 今天送過了
    expect(digestDue(at(22), at(10).toISOString())).toBe(true) // 上次是早上（前一天晚上那份之後）
  })
  it('列出上次之後副局長做的事；沒有就不送', () => {
    const log = [{ at: at(9).toISOString(), text: '【記帳】舊的' }, { at: at(15).toISOString(), text: '【記帳】push 並開 PR：x' }]
    const text = digestOf([flow({ deputyLog: log })], at(12).toISOString())!
    expect(text).toContain('1 件'); expect(text).toContain('15:00 【記帳】push 並開 PR'); expect(text).not.toContain('舊的')
    expect(digestOf([flow({ deputyLog: log })], at(16).toISOString())).toBeNull()
  })
  it('副局長接手的卡片、正在自動重試的錯誤，都不通知局長', () => {
    const items = itemsOf([flow({ error: '壞了', retrying: true, cards: [card('c1', { kind: 'approval', action: 'push', deputy: true })] })], [], {} as never)
    expect(items).toEqual([])
  })
})

describe('重複出現的意見', () => {
  const pat = (status?: 'asked' | 'done') => ({ repo: 'o/r', dept: '工作', kind: 'error', prs: [1, 2, 3], samples: [{ pr: 3, body: '沒處理讀檔失敗' }], status, updatedAt: '' })
  it('到門檻才問局長：同意就寫規則，回「不用」就不再問，回其他字當提示', async () => {
    const act = { writeRule: vi.fn(async () => ({ url: 'u' })), dismissRule: vi.fn() } as unknown as Actions
    expect(itemsOf([], [], act, [pat('done')])).toEqual([])
    const [it0] = itemsOf([], [], act, [pat('asked')])
    expect(it0.text).toContain('錯誤處理'); expect(it0.text).toContain('#1、#2、#3'); expect(it0.text).toContain('沒處理讀檔失敗')
    expect(await it0.onOk!()).toContain('u')
    it0.onReply!('不用'); expect(act.dismissRule).toHaveBeenCalledWith('o/r', 'error')
    it0.onReply!('讀檔都要包 try'); expect(act.writeRule).toHaveBeenLastCalledWith('o/r', 'error', '讀檔都要包 try')
  })
})

describe('請求合併的卡片附上科長自己跑測試的證據（#16）', () => {
  it('同一版跑過才附；commit、資料夾、結果、輸出最後幾行', async () => {
    const { testedLine } = await import('./telegram.ts')
    const r = { sha: 'abcdef1234', tested: { sha: 'abcdef1234', ok: true, out: 'a\nb\n✓ 12 tests passed', dirs: ['server', 'web'], at: '' } } as never
    const line = testedLine(r)
    expect(line).toContain('（abcdef1，server、web）：全部通過')
    expect(line).toContain('✓ 12 tests passed')
    expect(testedLine({ sha: 'zzz', tested: { sha: 'abcdef1234', ok: true, out: '', dirs: [], at: '' } } as never)).toBe('')
  })
})

describe('同一輪多題合成一則（2026-12-28）', () => {
  it('兩題以上合成一則，回「同意」＝全部照建議；一題的照舊', async () => {
    const o = setup([flow({ stage: 'pm-ask', cards: [card('a', { text: '誰用？（建議：自己）' }), card('b', { text: '手機嗎？' }), card('c', { round: 'r2' })] })])
    await o.t.sync()
    expect(o.sent).toHaveLength(2)
    expect(o.sent[0]).toContain('PM問你 2 題：\n1. 誰用？（建議：自己）\n2. 手機嗎？'); expect(o.sent[0]).toContain('（全部照建議）')
    expect(o.sent[1]).toContain('問題 c')
    await o.do('ok', 1)
    expect(o.act.answerRound).toHaveBeenCalledWith('a')
    await o.do('say', 2, '好')
  })
  it('只改其中幾題：一行一題', async () => {
    const o = setup([flow({ stage: 'pm-ask', cards: [card('a', { text: '誰用？（建議：自己）' }), card('b', { text: '手機嗎？（建議：要）' })] })])
    await o.t.sync()
    await o.do('say', 1, '2. 不用，電腦就好')
    expect(o.act.answerRound).toHaveBeenCalledWith('a', { 2: '不用，電腦就好' })
  })
  it('看懂回覆', () => {
    expect(roundAnswers('全部照建議', 3)).toEqual({})
    expect(roundAnswers('1. 自己\n第3題：不用', 3)).toEqual({ 1: '自己', 3: '不用' })
    expect(() => roundAnswers('隨便', 3)).toThrow('第幾題')
  })
})
