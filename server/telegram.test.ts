// @vitest-environment node
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ChiefReport, Flow, FlowCard } from '../src/domain/types.ts'
import { createApi, createTelegram, parseSettings, readSettings, type Api, type TgDeps, type Update } from './telegram.ts'

const ME = 42
const flow = (x: Partial<Flow> = {}): Flow => ({ id: 'p1', project: '記帳', stage: 'dev', dept: '工作', sort: { msgs: [] }, pm: { qa: [] }, sa: { qa: [], feedback: [], rev: 0 }, cards: [], beats: [], updatedAt: '', ...x })
const card = (id: string, x: Partial<FlowCard> = {}): FlowCard => ({ id, flowId: 'p1', dept: '工作', from: 'pm', kind: 'question', text: '問題 ' + id, status: 'open', at: '', round: 'r', ...x })
const report = (x: Partial<ChiefReport> = {}): ChiefReport => ({ id: 'o/r#1', dept: '工作', repo: 'o/r', number: 1, title: 'T', url: 'u', author: 'a', branch: 'b', base: 'main', sha: 'aaa', state: 'request', updatedAt: '', ...x })

function setup(flows: Flow[] = [], more: Partial<TgDeps> = {}, file = join(mkdtempSync(join(tmpdir(), 'office-tg-')), 'telegram.json')) {
  const s = { flows, reports: [] as ChiefReport[] }, calls: { method: string; p: any; doc?: { name: string } }[] = [], logs: string[] = []
  let mid = 100, uid = 0, broken = false
  const close = (id: string, status: 'answered' | 'approved') => { for (const f of s.flows) for (const c of f.cards) if (c.id === id) c.status = status }
  const act = {
    approve: vi.fn((id: string) => close(id, 'approved')), reply: vi.fn((id: string) => close(id, 'answered')),
    sortAnswer: vi.fn(), confirm: vi.fn(), retry: vi.fn((): void => { s.flows[0].error = undefined }), change: vi.fn(async (): Promise<unknown> => ({})),
    designFiles: vi.fn(() => ({ readme: '', html: '<p>hi' })), merge: vi.fn(async (): Promise<{ note?: string }> => ({ note: '分支改名' })),
    depts: () => ['工作', '學習'], addDept: vi.fn(), addProject: vi.fn(),
  }
  const api: Api = async (method, p = {}, o = {}) => {
    if (broken) throw new Error('斷線')
    calls.push({ method, p, ...(o.doc && { doc: o.doc }) }); return { message_id: ++mid } as never
  }
  const make = () => createTelegram({ api, user: ME, file, flows: () => s.flows, reports: () => s.reports, act, log: x => logs.push(x), ...more })
  const t = make()
  const chat = { id: ME, type: 'private' }
  const sent = () => calls.filter(c => c.method === 'sendMessage').map(c => c.p.text as string)
  /** 那段文字所在的訊息編號（第一則是 101，照呼叫順序加） */
  const idOf = (has: string) => 101 + calls.findLastIndex(c => c.method === 'sendMessage' && c.p.text.includes(has))
  const go = async (u: Omit<Update, 'update_id'>) => { await t.handle({ update_id: ++uid, ...u }); await t.sync() }
  return {
    s, t, act, calls, logs, sent, idOf, make, file, setBroken: (b: boolean) => { broken = b },
    press: (has: string, data = 'ok') => go({ callback_query: { id: 'q', from: { id: ME }, message: { message_id: idOf(has), chat }, data } }),
    say: (text: string, to?: string) => go({ message: { message_id: 1, from: { id: ME }, chat, text, ...(to && { reply_to_message: { message_id: idOf(to) } }) } }),
    go, unbuttoned: () => calls.filter(c => c.method === 'editMessageReplyMarkup').map(c => c.p.message_id),
    button: (has: string) => calls.findLast(c => c.method === 'sendMessage' && c.p.text.includes(has))?.p.reply_markup?.inline_keyboard[0][0].text,
  }
}

describe('傳到手機', () => {
  it('每件事只送一次，重開也不重送；在網頁處理掉的會拿掉按鈕', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'push' })] })])
    await o.t.sync(); await o.t.sync()
    expect(o.sent()).toHaveLength(1)
    expect(o.button('問題 a')).toBe('同意 push 並開 PR')
    await o.make().sync()
    expect(o.sent()).toHaveLength(1)
    o.s.flows[0].cards[0].status = 'approved'
    const id = o.idOf('問題 a'); await o.t.sync()
    expect(o.unbuttoned()).toEqual([id])
  })
  it('沒送成功的，連上後會再送', async () => {
    const o = setup([flow({ cards: [card('a')] })])
    o.setBroken(true); await o.t.sync(); expect(o.logs).toEqual(['斷線'])
    o.setBroken(false); await o.t.sync(); expect(o.sent()).toHaveLength(1)
  })
  it('太長切成幾則，按鈕在最後一則，回覆哪一則都算', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'slices', text: '開頭' + '字'.repeat(5000) + '結尾' })] })])
    await o.t.sync()
    expect(o.sent()).toHaveLength(2); expect(o.button('開頭')).toBeUndefined(); expect(o.button('結尾')).toBe('同意這樣切')
    await o.say('切小一點', '開頭')
    expect(o.act.reply).toHaveBeenCalledWith('a', '切小一點')
  })
  it('設計請示附上可以點的檔案', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'design' })] })])
    await o.t.sync()
    expect(o.calls.find(c => c.method === 'sendDocument')?.doc).toMatchObject({ name: 'design.html' })
  })
  it('小功能做好會通知一次；剛接上時以前做好的不補通知', async () => {
    const sl = (id: string, status: 'todo' | 'done') => ({ id, title: '功能' + id, delivers: '', demo: '', accept: [], blockedBy: [], status })
    const o = setup([flow({ dev: { branch: 'x', tasks: [], slices: [sl('1', 'done'), sl('2', 'todo')] } })])
    await o.t.sync(); expect(o.sent()).toEqual([])
    o.s.flows[0].dev!.slices![1].status = 'done'
    await o.t.sync(); await o.t.sync()
    expect(o.sent()).toHaveLength(1); expect(o.sent()[0]).toContain('2/2「功能2」')
  })
})

describe('在手機決定', () => {
  it('按按鈕＝同意；再按一次舊的不會重複做', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval' })] })])
    await o.t.sync(); await o.press('問題 a'); await o.press('問題 a')
    expect(o.act.approve).toHaveBeenCalledTimes(1)
  })
  it('合併照局長看到的那一版：PR 有新推送後，舊訊息的按鈕沒用', async () => {
    const o = setup(); o.s.reports = [report()]
    await o.t.sync(); const old = o.idOf('請求合併')
    o.s.reports = [report({ sha: 'bbb' })]
    await o.go({ callback_query: { id: 'q', from: { id: ME }, message: { message_id: old, chat: { id: ME, type: 'private' } }, data: 'ok' } })
    expect(o.act.merge).not.toHaveBeenCalled()
    o.act.merge.mockImplementationOnce(async () => { o.s.reports = [report({ sha: 'bbb', state: 'merged' })]; return { note: '' } })
    await o.press('請求合併'); expect(o.act.merge).toHaveBeenCalledWith('o/r#1', 'bbb')
    await vi.waitFor(() => expect(o.sent().at(-1)).toContain('合併好了'))
  })
  it('合併失敗會說原因，並重新請示', async () => {
    const o = setup(); o.s.reports = [report()]; o.act.merge.mockRejectedValueOnce(new Error('有衝突'))
    await o.t.sync(); await o.press('請求合併'); await o.t.sync()
    expect(o.sent().some(x => x === '沒成功：有衝突')).toBe(true)
    expect(o.sent().filter(x => x.includes('請求合併'))).toHaveLength(2)
  })
  it('再試一次後又出同樣的錯，會重新通知', async () => {
    const o = setup([flow({ error: '沒網路' })])
    o.act.retry.mockImplementation(() => {}) // 馬上又失敗
    await o.t.sync(); await o.press('沒網路')
    expect(o.sent().filter(x => x.includes('沒網路'))).toHaveLength(2)
  })
  it('直接打字：只有一個問題才當回答；要你同意的事一定要回覆那則', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval', action: 'push' })] })])
    await o.t.sync(); await o.say('等等'); expect(o.act.reply).not.toHaveBeenCalled()
    o.s.flows[0].cards.push(card('b')); await o.t.sync(); await o.say('三個人用')
    expect(o.act.reply).toHaveBeenCalledWith('b', '三個人用')
    o.s.flows[0].cards.push(card('c'), card('d')); await o.t.sync(); await o.say('嗯')
    expect(o.act.reply).toHaveBeenCalledTimes(1); expect(o.sent().at(-1)).toContain('有 2 題')
    await o.say('紅色', '問題 d'); expect(o.act.reply).toHaveBeenLastCalledWith('d', '紅色')
  })
  it('分類結果：同意會建新科室，也可以回覆改掉；看不懂就不動', async () => {
    const o = setup([flow({ stage: 'repo', sort: { msgs: [], proposal: { dept: '健身', isNew: true, reason: 'r', repoName: 'gym' } } })])
    await o.t.sync()
    await o.say('放到 不存在 的科室', '分好了'); expect(o.act.confirm).not.toHaveBeenCalled()
    await o.say('學習 my-gym', '分好了'); expect(o.act.confirm).toHaveBeenLastCalledWith('p1', '學習', 'my-gym'); expect(o.act.addDept).not.toHaveBeenCalled()
    await o.t.sync(); await o.press('分好了'); expect(o.act.addDept).toHaveBeenCalledWith('健身'); expect(o.act.confirm).toHaveBeenLastCalledWith('p1', '健身', 'gym')
  })
  it('不同意 push 之後還有路可以回來', async () => {
    const o = setup([flow({ stage: 'pr-ask', cards: [card('a', { kind: 'approval', action: 'push' })] })])
    await o.t.sync(); await o.say('先不要', '問題 a')
    expect(o.button('先不 push')).toBe('重新請示'); await o.press('先不 push'); expect(o.act.retry).toHaveBeenCalled()
  })
})

describe('指令', () => {
  it('/new 開專案；格式不對或建不起來會說', async () => {
    const o = setup()
    await o.say('/new 相簿 放照片 給家人看'); expect(o.act.addProject).toHaveBeenCalledWith('相簿', '放照片 給家人看')
    await o.say('/new 家庭 相簿\n放照片'); expect(o.act.addProject).toHaveBeenLastCalledWith('家庭 相簿', '放照片')
    await o.say('/new 相簿'); expect(o.sent().at(-1)).toContain('這樣寫')
    o.act.addProject.mockImplementation(() => { throw new Error('已經有了') }); await o.say('/new 相簿 x'); expect(o.sent().at(-1)).toBe('已經有了')
  })
  it('/bug 認專案名稱，不會送錯專案', async () => {
    const o = setup([flow({ stage: 'pr' })])
    await o.say('/bug 日期錯'); expect(o.act.change).toHaveBeenLastCalledWith('p1', 'bug', '日期錯')
    o.s.flows.push(flow({ id: 'p2', project: '相簿', stage: 'dev' }))
    await o.say('/bug 相簿 壞了'); expect(o.act.change).toHaveBeenLastCalledWith('p2', 'bug', '壞了') // 還在做：由 change 擋下並說明，不會跑去記帳
    o.s.flows[1].stage = 'pr'
    await o.say('/feature 加標籤'); expect(o.act.change).toHaveBeenCalledTimes(2); expect(o.sent().at(-1)).toContain('記帳、相簿')
  })
  it('/status', async () => {
    const o = setup([flow({ busy: 'SA 在切…', cards: [card('a')] })])
    await o.say('/status'); expect(o.sent().some(x => x.includes('【記帳】開發中') && x.includes('有 1 件事在等你'))).toBe(true)
  })
  it('/update 要再按一次才更新；不是背景服務就不行', async () => {
    const update = vi.fn(async () => '好了'), o = setup([], { update })
    await o.say('/update'); expect(update).not.toHaveBeenCalled()
    await o.press('最新的版本', 'update'); expect(update).toHaveBeenCalledTimes(1)
    const p = setup(); await p.say('/update'); expect(p.sent().at(-1)).toContain('不能從這裡更新')
  })
})

describe('安全', () => {
  it('別人、群組裡的訊息和按鈕一律不理、不回', async () => {
    const o = setup([flow({ cards: [card('a', { kind: 'approval' })] })]); await o.t.sync()
    const n = o.calls.length, message_id = o.idOf('問題 a')
    await o.go({ callback_query: { id: 'q', from: { id: 7 }, message: { message_id, chat: { id: ME, type: 'private' } }, data: 'ok' } })
    await o.go({ message: { message_id: 1, from: { id: 7 }, chat: { id: 7, type: 'private' }, text: '/new a b' } })
    await o.go({ message: { message_id: 1, from: { id: ME }, chat: { id: -5, type: 'group' }, text: '/new a b' } })
    expect(o.calls).toHaveLength(n); expect(o.act.approve).not.toHaveBeenCalled(); expect(o.act.addProject).not.toHaveBeenCalled()
  })
  it('錯誤訊息不會帶 token', async () => {
    const api = createApi('1:SECRET', (async (u: string) => { throw new Error('bad ' + u) }) as unknown as typeof fetch)
    await expect(api('getMe')).rejects.toThrow('***'); await expect(api('getMe')).rejects.not.toThrow('SECRET')
  })
  it('送出的格式：一般用 JSON，檔案用表單', async () => {
    const got: { url: string; body: unknown }[] = []
    const api = createApi('1:x', (async (url: string, i: RequestInit) => { got.push({ url, body: i.body }); return Response.json({ ok: true, result: 5 }) }) as unknown as typeof fetch)
    expect(await api('getMe', { a: 1 })).toBe(5); expect(got[0]).toEqual({ url: 'https://api.telegram.org/bot1:x/getMe', body: '{"a":1}' })
    await api('sendDocument', { chat_id: 1 }, { doc: { name: 'd.html', content: 'hi' } })
    const f = got[1].body as FormData; expect(f.get('chat_id')).toBe('1'); expect((f.get('document') as File).name).toBe('d.html')
  })
  it('設定不完整就不啟動', () => {
    expect(readSettings(mkdtempSync(join(tmpdir(), 'office-env-')))).toBeNull()
    expect(parseSettings('OFFICE_TELEGRAM_TOKEN=1:a\n')).toBeNull()
    expect(parseSettings('OFFICE_TELEGRAM_TOKEN=1:a\nOFFICE_TELEGRAM_USER=abc\n')).toBeNull()
    expect(parseSettings('OFFICE_TELEGRAM_TOKEN=1:a\nOFFICE_TELEGRAM_USER=42\n')).toEqual({ token: '1:a', user: 42 })
  })
  it('收訊息：記住收到哪裡，重開不重複做；斷線會再連', async () => {
    const o = setup(); let n = 0; const offsets: unknown[] = []
    const api: Api = async (m, p = {}, x = {}) => {
      if (m !== 'getUpdates') return { message_id: 1 } as never
      offsets.push(p.offset)
      if (++n === 1) throw Object.assign(new Error('斷線'), { retryAfter: 0.01 })
      if (n === 2) return [{ update_id: 9, message: { message_id: 1, from: { id: ME }, chat: { id: ME, type: 'private' }, text: '/new 甲 乙' } }] as never
      return new Promise((_, no) => x.signal!.addEventListener('abort', () => no(new Error('停')))) as never
    }
    const t = createTelegram({ api, user: ME, file: o.file, flows: () => [], reports: () => [], act: o.act, log: () => {} })
    t.start(); await vi.waitFor(() => expect(offsets).toEqual([0, 0, 10])); t.stop()
    expect(o.act.addProject).toHaveBeenCalledTimes(1)
  })
})
