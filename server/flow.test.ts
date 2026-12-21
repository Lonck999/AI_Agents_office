import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Flow, FlowsDoc, Project } from '../src/domain/types.ts'
import { ROLE_DIR } from './dev.ts'
import { createFlows } from './flow.ts'
import { createWorkspace } from './workspace.ts'

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t']

/** 第一版已經開 PR 的專案；AI、測試、GitHub 是假的，git 是真的 */
async function shipped() {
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
    getFlows: () => structuredClone(doc), setFlows: x => { doc = structuredClone(x) },
    getProjects: () => [{ id: 'p1', name: '記帳', repo: { full: 'o/r', url: '' } } as unknown as Project], setProjects: () => {}, depts: () => ['工作'], config: () => ({}), syncGithub: async () => {},
    dataDir: join(d, 'data'), ws, verify: async () => ({ ok: true, out: 'ok' }),
    openPR: async (_f, branch, title, body) => { prs.push({ branch, title, body }); return `https://github.com/o/r/pull/${prs.length}` }, prState: async () => state,
    ask: async <T,>(p: string) => { asks.push(p); return (p.includes('的 PM。') ? pm.shift() : { hasUI: false, slices: [{ title: prs.length ? '修日期' : 'API', accept: ['會動'], tasks: [{ role: 'be', title: 'x' }] }] }) as T },
    coder: async (dir, prompt) => {
      code.push(prompt); const who = basename(dir), sub = who === 'spec' ? 'docs' : ROLE_DIR[who as 'be']
      mkdirSync(join(dir, sub), { recursive: true }); writeFileSync(join(dir, sub, who === 'spec' ? 'spec.md' : `f${++n}.txt`), String(n))
      return { ok: true, text: '{"summary": "ok"}', turns: 1 }
    },
  })
  const flow = (): Flow => doc.list[0]
  const card = (action?: string) => flow().cards.filter(c => c.status === 'open' && c.action === action).at(-1)!
  const ship = async () => { await flows.approve(card('slices').id); await flows.approve(card('push').id) }
  await flows.approve('arch'); await ship()
  return { d, remote, ws, flows, flow, card, ship, asks, code, prs, pm, setState: (s: string) => { state = s } }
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
