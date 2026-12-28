import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Flow, FlowsDoc, Project } from '../src/domain/types.ts'
import { ROLE_DIR } from './dev.ts'
import { createFlows, deputyAllows, suggestionOf } from './flow.ts'
import { itemsOf, type Actions } from './telegram.ts'
import { createWorkspace } from './workspace.ts'

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t']

/** 第一版已經開 PR 的專案；AI、測試、GitHub 是假的，git 是真的 */
async function shipped(deputy: boolean | (() => boolean) = false, prFails = 0) {
  const d = mkdtempSync(join(tmpdir(), 'office-flow-')), remote = join(d, 'remote.git'), seed = join(d, 'seed')
  git('init', '-q', '--bare', '-b', 'main', remote); git('clone', '-q', remote, seed)
  writeFileSync(join(seed, 'README.md'), 'hi'); git('-C', seed, 'add', '-A'); git('-C', seed, ...ID, 'commit', '-qm', 'init'); git('-C', seed, 'push', '-q', 'origin', 'main')
  const ws = createWorkspace(join(d, 'data')); git('clone', '-q', remote, ws.mainOf('o/r'))
  let doc: FlowsDoc = { list: [{
    id: 'p1', project: '記帳', stage: 'review', dept: '工作', sort: { msgs: [] }, pm: { qa: [], requirements: '可以記帳' }, sa: { qa: [], feedback: [], rev: 1, plan: { stack: 'node', summary: 's', arch: 'a', flow: 'f' } },
    cards: [{ id: 'arch', flowId: 'p1', dept: '工作', from: 'sa', kind: 'approval', text: '架構', status: 'open', at: '', round: 'r' }], beats: [], updatedAt: '',
  }] }
  const asks: string[] = [], code: string[] = [], prs: { branch: string; title: string; body: string }[] = [], pm: object[] = []
  let state = 'OPEN', n = 0
  const flows = createFlows({
    deputy,
    getFlows: () => structuredClone(doc), setFlows: x => { doc = structuredClone(x) },
    getProjects: () => [{ id: 'p1', name: '記帳', repo: { full: 'o/r', url: '' } } as unknown as Project], setProjects: () => {}, depts: () => ['工作'], config: () => ({}), syncGithub: async () => {},
    dataDir: join(d, 'data'), ws, verify: async () => ({ ok: true, out: 'ok' }),
    openPR: async (_f, branch, title, body) => { if (prFails-- > 0) throw new Error('GitHub 掛了'); prs.push({ branch, title, body }); return `https://github.com/o/r/pull/${prs.length}` }, prState: async () => state,
    ask: async <T,>(p: string) => { asks.push(p); return (p.includes('的 PM。') ? pm.shift() : { hasUI: false, slices: [{ title: prs.length ? '修日期' : 'API', accept: ['會動'], tasks: [{ role: 'be', title: 'x' }] }] }) as T },
    coder: async (dir, prompt) => {
      code.push(prompt); const who = basename(dir), sub = who === 'spec' ? 'docs' : ROLE_DIR[who as 'be']
      mkdirSync(join(dir, sub), { recursive: true }); writeFileSync(join(dir, sub, who === 'spec' ? 'spec.md' : `f${++n}.txt`), String(n))
      return { ok: true, text: '{"summary": "ok"}', turns: 1 }
    },
  })
  const flow = (): Flow => doc.list[0]
  const card = (action?: string) => flow().cards.filter(c => c.status === 'open' && c.action === action).at(-1)!
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 25)) }
  // 做完直接 push 開 PR（2026-12-28 起不用局長同意），等它自己 push 完
  const ship = async () => { await flows.approve(card('slices').id); await until(() => flow().stage === 'pr') }
  await flows.approve('arch'); await ship()
  return { d, remote, ws, flows, flow, card, ship, until, asks, code, prs, pm, setState: (s: string) => { state = s } }
}

describe('第一版做完之後', () => {
  it('回報 bug：PR 沒合併先擋下；PM 問清楚 → SA 切 → 從最新的 main 開新分支修 → 開新的 PR', async () => {
    const o = await shipped()
    expect(o.flow()).toMatchObject({ stage: 'pr', dev: { pr: 'https://github.com/o/r/pull/1' } })
    await expect(o.flows.change('p1', 'bug', '日期錯')).rejects.toThrow('還沒合併')
    expect(o.flow().stage).toBe('pr') // 被擋下來什麼都沒動
    await expect(o.flows.change('p1', 'x', '日期錯')).rejects.toThrow('bug 還是加功能')

    // 在 GitHub 上合併，之後 main 又有別人的改動
    const other = join(o.d, 'other'); git('clone', '-q', o.remote, other)
    git('-C', other, ...ID, 'merge', '-q', '--no-ff', '--no-edit', 'origin/feat/office-1'); writeFileSync(join(other, 'later.txt'), 'x'); git('-C', other, 'add', '-A'); git('-C', other, ...ID, 'commit', '-qm', 'later'); git('-C', other, 'push', '-q', 'origin', 'main')
    o.setState('MERGED')
    const leftover = join(o.ws.dirOf('o/r', 'be'), 'server', 'leftover.txt'); writeFileSync(leftover, 'x') // 上一批的殘留
    const before = o.code.length

    o.pm.push({ done: false, questions: ['每次都會嗎？（建議：每次）'] }, { done: true, title: '日期差一天', brief: '重現：選 1 號' })
    await (await o.flows.change('p1', 'bug', '日期錯')).done
    expect(o.flow()).toMatchObject({ stage: 'change-ask', past: [{ title: '第一版', done: ['API'] }] })
    await o.flows.reply(o.card().id, '好')
    expect(o.asks.at(-2)).toContain('每次都會嗎？'); expect(o.asks.at(-2)).toContain('答：好')
    expect(o.asks.at(-2)).toContain('交給設計師做出來再決定'); expect(o.asks.at(-2)).toContain('最多 8 輪') // 要準不要快：照順序問、看得到才答得出的留給設計
    expect(o.asks.at(-1)).toContain('重現：選 1 號'); expect(o.asks.at(-1)).toContain('一個 bug 就是一個小功能')
    expect(o.code.length).toBe(before) // 局長同意切法前不動工
    await o.ship()

    const work = o.code.slice(before)
    expect(work.some(p => p.includes('先寫一個能重現這個問題的測試') && p.includes('日期差一天'))).toBe(true)
    expect(o.prs[1]).toMatchObject({ branch: 'feat/office-1-1', title: '修正：日期差一天' }); expect(o.prs[1].body).toContain('重現：選 1 號')
    expect(o.flow()).toMatchObject({ stage: 'pr', dev: { pr: 'https://github.com/o/r/pull/2' } })
    expect(existsSync(leftover)).toBe(false)
    const files = git('-C', o.remote, 'ls-tree', '-r', '--name-only', 'feat/office-1-1')
    expect(files).toContain('later.txt'); expect(files).toContain('server/f1.txt'); expect(files).not.toContain('leftover')
    expect(() => git('-C', o.remote, 'merge-base', '--is-ancestor', 'main', 'feat/office-1-1')).not.toThrow()
  }, 60000)

  it('上一個 PR 沒合併就關掉：新的一批不會夾帶被丟掉的程式；PM 沒寫好也不會弄丟局長的話', async () => {
    const o = await shipped()
    o.setState('CLOSED'); o.pm.push({})
    await (await o.flows.change('p1', 'feature', '匯出 CSV')).done
    expect(o.flow().change).toMatchObject({ title: '匯出 CSV', brief: '匯出 CSV' })
    expect(o.asks.at(-1)).toContain('PR 沒合併，程式不在 main')
    await o.ship()
    expect(o.prs[1].title).toBe('新增：匯出 CSV')
    const files = git('-C', o.remote, 'ls-tree', '-r', '--name-only', 'feat/office-1-1')
    expect(files).not.toContain('server/f1.txt')
    expect(o.code.at(-1)).not.toContain('修 bug 的規矩')
  }, 60000)
})

describe('副局長', () => {
  it('push 並開 PR 不用卡片：做完直接開，副局長開不開都一樣', async () => {
    for (const deputy of [true, false]) {
      const o = await shipped(deputy)
      expect(o.flow().stage).toBe('pr')
      expect(o.prs.length).toBe(1)
      expect(o.flow().cards.some(c => c.action === 'push')).toBe(false)
    }
  }, 60000)
  it('出錯自動重試一次；重試什麼都沒做就把錯誤交給局長', async () => {
    const o = await shipped(true, 1)
    await new Promise(r => setTimeout(r, 300))
    const f = o.flow()
    expect(f.deputyLog?.some(x => x.text.includes('出錯自動重試一次'))).toBe(true)
    expect(f.retrying).toBeFalsy()
    expect(f.error).toBeUndefined(); expect(f.stage).toBe('pr'); expect(o.prs.length).toBe(1) // 第二次 push 成功
  }, 60000)
  it('自動重試也失敗：錯誤交給局長，不會一直重試', async () => {
    const o = await shipped(true, 2)
    await new Promise(r => setTimeout(r, 300))
    const f = o.flow()
    expect(f.deputyLog?.filter(x => x.text.includes('出錯自動重試一次')).length).toBe(1)
    expect(f).toMatchObject({ error: 'GitHub 掛了', stage: 'pr-ask' }); expect(f.retrying).toBeFalsy()
    expect(itemsOf([f], [], {} as Actions).some(x => x.key === `err:${f.id}`)).toBe(true)
  }, 60000)
  it('PM 的建議：取題目最後的「（建議：…）」', () => {
    expect(suggestionOf('每次都會嗎？（建議：每次）')).toBe('每次')
    expect(suggestionOf('A（像是 B）還是 C？（建議：A，因為（括號）也行）')).toBe('A，因為（括號）也行')
    expect(suggestionOf('在哪一頁？')).toBe('')
  })
  it('一輪多題一次回：沒寫到的照建議、寫到的用局長的話；沒建議又沒寫到的留著（2026-12-28）', async () => {
    const o = await shipped(() => false)
    o.setState('MERGED')
    o.pm.push({ done: false, questions: ['誰會用？（建議：自己）', '要匯出嗎？（建議：不用）', '在哪一頁？'] }, { done: true, title: '加匯出', brief: '目標：匯出' })
    await (await o.flows.change('p1', 'feature', '想加匯出')).done
    const q = (t: string) => o.flow().cards.filter(c => c.text.startsWith(t)).at(-1)!
    const r = o.flows.answerRound(q('誰會用').id, { 2: '要，CSV' })
    expect(r.left).toBe(1)
    expect(q('誰會用')).toMatchObject({ status: 'answered', answer: '照建議：自己' })
    expect(q('要匯出')).toMatchObject({ status: 'answered', answer: '要，CSV' })
    expect(q('在哪一頁')).toMatchObject({ status: 'open' })
    expect(() => o.flows.answerRound(q('在哪一頁').id)).toThrow('都沒有建議')
    expect(() => o.flows.answerRound(q('在哪一頁').id, { 5: 'x' })).toThrow('沒有第 5 題')
    await o.flows.reply(q('在哪一頁').id, '記帳頁')
    await o.until(() => o.asks.some(p => p.includes('答：照建議：自己') && p.includes('答：要，CSV')))
  })
  it('修 bug：有建議的題目照建議回、沒建議的留給局長；SA 切法代同意；叫醒局長後不再代理', async () => {
    let on = true
    const o = await shipped(() => on)
    o.setState('MERGED')
    o.pm.push({ done: false, questions: ['每次都會嗎？（建議：每次）', '在哪一頁？'] }, { done: true, title: '日期差一天', brief: '重現：選 1 號' })
    await (await o.flows.change('p1', 'bug', '日期錯')).done
    const q = (t: string) => o.flow().cards.filter(c => c.text.startsWith(t)).at(-1)!
    await o.until(() => q('每次').status === 'answered')
    expect(q('每次')).toMatchObject({ status: 'answered', answer: '每次', by: 'deputy', deputy: true })
    expect(q('在哪一頁')).toMatchObject({ status: 'open' })
    const tg = itemsOf([o.flow()], [], {} as Actions)
    expect(tg.some(x => x.key === `card:${q('每次').id}`)).toBe(false); expect(tg.some(x => x.key === `card:${q('在哪一頁').id}`)).toBe(true) // 只通知局長要答的
    await o.flows.reply(q('在哪一頁').id, '記帳頁')
    expect(o.asks.find(p => p.includes('的 PM。') && p.includes('答：每次'))).toBeTruthy()
    await o.until(() => o.flow().stage === 'pr' && o.prs.length === 2) // 切法、push 都由副局長同意
    expect(o.flow().cards.filter(c => c.action === 'slices').at(-1)).toMatchObject({ status: 'approved', by: 'deputy' })
    const log = o.flow().deputyLog!.map(x => x.text).join('\n')
    expect(log).toContain('採用 PM 的建議回答：每次都會嗎？ → 每次'); expect(log).toContain('同意 SA 的切法')

    on = false // 叫醒局長
    o.pm.push({ done: false, questions: ['要不要順便改格式？（建議：不用）'] })
    await (await o.flows.change('p1', 'bug', '金額錯')).done
    await new Promise(r => setTimeout(r, 50))
    expect(q('要不要順便改格式')).toMatchObject({ status: 'open' }); expect(q('要不要順便改格式').deputy).toBeFalsy()
  }, 60000)
  it('加功能：PM 的建議不代答', async () => {
    const o = await shipped(true)
    o.setState('MERGED'); o.pm.push({ done: false, questions: ['誰會用？（建議：自己）'] })
    await (await o.flows.change('p1', 'feature', '匯出 CSV')).done
    await new Promise(r => setTimeout(r, 50))
    expect(o.flow().cards.at(-1)).toMatchObject({ status: 'open' })
  }, 60000)
  it('同一件工作卡住最多代同意 2 次，第 3 次交給局長；不清楚要局長回答的不代', () => {
    const base = { flowId: 'p1', dept: '工作', from: 'fe' as const, kind: 'approval' as const, text: '', at: '', round: 'r' }
    const done = (id: string) => ({ ...base, id, action: 'continue' as const, auto: 'b:t1', status: 'approved' as const, by: 'deputy' as const })
    const next = { ...base, id: 'n', action: 'continue' as const, auto: 'b:t1', status: 'open' as const }
    expect(deputyAllows([], next)).toBe(true)
    expect(deputyAllows([done('a')], next)).toBe(true)
    expect(deputyAllows([done('a'), done('b')], next)).toBe(false)
    expect(deputyAllows([done('a'), done('b')], { ...next, auto: 'b:t2' })).toBe(true) // 別件工作重新算
    expect(deputyAllows([], { ...next, auto: undefined })).toBe(false) // 問局長怎麼做的卡片沒有 auto
    expect(deputyAllows([], { ...next, action: 'slices', auto: undefined })).toBe(false) // 第一版、加功能的切法沒有 auto，不代
    expect(deputyAllows([], { ...next, action: 'slices', auto: 'bug:1' })).toBe(true) // 修 bug 的切法代同意一次
    expect(deputyAllows([{ ...done('a'), action: 'slices', auto: 'bug:1' }], { ...next, action: 'slices', auto: 'bug:1' })).toBe(false)
    expect(deputyAllows([], { ...next, action: 'review', auto: 'b' })).toBe(true)
    expect(deputyAllows([{ ...done('a'), action: 'review', auto: 'b' }], { ...next, action: 'review', auto: 'b' })).toBe(false)
  })
})

describe('會議室看的設計稿套上設計規範（2026-12-28）', () => {
  it('<link href="tokens.css"> 換成內嵌樣式；沒有 tokens.css 就原樣', async () => {
    const { inlineTokens } = await import('../src/domain/flow.ts')
    const html = '<head><link rel="stylesheet" href="tokens.css"></head>'
    expect(inlineTokens(html, ':root{--a:1}')).toBe('<head><style>\n:root{--a:1}\n</style></head>')
    expect(inlineTokens('<link href="./tokens.css" rel="stylesheet">', 'x')).toBe('<style>\nx\n</style>')
    expect(inlineTokens(html, '')).toBe(html)
    expect(inlineTokens(html, 'a</style>b')).toContain('a<\\/style>b')
  })
})
