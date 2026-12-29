// 遊戲科整段：玩法說明 → 拆小功能（不問）→ 美術 → 簡單圖形先做 → 換圖 → 測 → 局長試玩 → PR → 科長自己合併
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FLOORS, floorOf, roleName } from '../src/domain/floors.ts'
import { stageText } from '../src/domain/flow.ts'
import type { ChiefReport, Flow, FlowsDoc, Project } from '../src/domain/types.ts'
import { claudeArgs, godotCommand, godotScript } from './coder.ts'
import { createFlows } from './flow.ts'
import { itemsOf, type Actions } from './telegram.ts'
import { noTests } from './verify.ts'
import { createWorkspace } from './workspace.ts'

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t']

function studio(opts: { godot?: boolean; blame?: () => string } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'office-game-')), remote = join(d, 'remote.git'), seed = join(d, 'seed')
  git('init', '-q', '--bare', '-b', 'main', remote); git('clone', '-q', remote, seed)
  writeFileSync(join(seed, 'README.md'), 'hi'); git('-C', seed, 'add', '-A'); git('-C', seed, ...ID, 'commit', '-qm', 'init'); git('-C', seed, 'push', '-q', 'origin', 'main')
  const ws = createWorkspace(join(d, 'data')); git('clone', '-q', remote, ws.mainOf('o/r'))
  let doc: FlowsDoc = { list: [{ id: 'p1', project: '打史萊姆', stage: 'pm-ask', dept: '遊戲', sort: { msgs: [] }, pm: { qa: [] }, sa: { qa: [], feedback: [], rev: 0 },
    cards: [{ id: 'q1', flowId: 'p1', dept: '遊戲', from: 'pm', kind: 'question', text: '在哪裡玩？', status: 'open', at: '', round: 'r' }], beats: [], updatedAt: '' }] }
  const asks: string[] = [], code: { who: string; p: string }[] = [], prs: string[] = []
  let n = 0, plays = 0
  const flows = createFlows({
    getFlows: () => structuredClone(doc), setFlows: x => { doc = structuredClone(x) },
    getProjects: () => [{ id: 'p1', name: '打史萊姆', desc: '砍史萊姆', repo: { full: 'o/r', url: '' } } as unknown as Project], setProjects: () => {}, depts: () => ['遊戲'], config: () => ({}), syncGithub: async () => {},
    dataDir: join(d, 'data'), ws, verify: async (_d, sub) => ({ ok: sub === 'game', out: sub }),
    openPR: async (_f, branch) => { prs.push(branch); return 'https://github.com/o/r/pull/1' }, prState: async () => 'OPEN',
    ask: async <T,>(p: string) => {
      asks.push(p)
      if (p.includes('把需求問清楚')) return { done: true, requirements: `一頁說明 v${asks.filter(x => x.includes('把需求問清楚')).length}` } as T
      if (p.includes('規劃遊戲怎麼做')) return { stack: '網頁', summary: 's', arch: 'flowchart LR', flow: '' } as T
      if (p.includes('規格審查員')) return { fix: [], assume: [] } as T
      if (p.includes('要交給誰修')) return { role: opts.blame?.() || 'fe' } as T
      return { hasUI: true, slices: [{ title: '揮劍', demo: '按 J', accept: ['打得到'], tasks: [{ role: 'fe', title: '揮劍' }, { role: 'be', title: '不該有' }] }] } as T
    },
    coder: async (dir, p) => {
      const who = basename(dir); code.push({ who, p })
      if (who === 'qa') return { ok: true, turns: 1, text: opts.godot ? (++plays === 1 ? '{"ok": false, "summary": "第 2 步按住 J 會一直扣血"}' : '{"ok": true, "summary": "都對"}') : '{"start": [{"dir": "game", "script": "dev", "port": 5173}], "url": "http://localhost:5173/", "steps": [{"do": "按 J", "expect": "怪扣血"}]}' }
      if (p.includes('請只讀程式碼驗收')) return { ok: true, text: '{"ok": true, "summary": ""}', turns: 1 }
      const sub = who === 'spec' ? 'docs' : FLOORS['遊戲'].dirs[who as 'fe']
      mkdirSync(join(dir, sub), { recursive: true }); writeFileSync(join(dir, sub, who === 'spec' ? 'spec.md' : `f${++n}.txt`), String(n))
      if (who === 'fe' && opts.godot) writeFileSync(join(dir, sub, 'project.godot'), '')
      return { ok: true, text: '{"summary": "ok"}', turns: 1 }
    },
  })
  const flow = (): Flow => doc.list[0]
  const card = (action: string) => flow().cards.filter(c => c.status === 'open' && c.action === action).at(-1)
  const until = async (ok: () => unknown) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 25)); if (!ok()) throw new Error('等不到：' + JSON.stringify({ stage: doc.list[0].stage, error: doc.list[0].error, busy: doc.list[0].busy, tasks: doc.list[0].dev?.tasks.map(t => [t.role, t.status, t.note]), cards: doc.list[0].cards.filter(c => c.status === 'open').map(c => [c.action, c.text]) })) }
  const say = async (action: string, text?: string) => { await until(() => card(action)); const c = card(action)!; await (text ? flows.reply(c.id, text) : flows.approve(c.id)) }
  return { flows, flow, card, until, say, asks, code, prs, remote, ws }
}

describe('遊戲科', () => {
  it('局長只停 3 關：玩法說明、美術和動作、試玩；玩過的那一版科長自己合併', async () => {
    const o = studio()
    await o.flows.reply('q1', '手機')
    await o.until(() => o.card('brief'))
    expect(o.flow().stage).toBe('brief'); expect(o.card('brief')!.text).toContain('一頁說明 v1')
    expect(o.asks.at(-1)).toContain('核心循環') // 問的是遊戲的事
    // 對說明有意見：帶著上一版改，再給局長看
    await o.say('brief', '不要計時')
    await o.until(() => o.card('brief'))
    expect(o.asks.at(-1)).toContain('不要計時'); expect(o.asks.at(-1)).toContain('一頁說明 v1'); expect(o.card('brief')!.text).toContain('v2')
    await o.say('brief')

    // 技術規劃和拆小功能都不問
    await o.until(() => o.card('design'))
    expect(o.flow().cards.some(c => c.kind === 'approval' && (!c.action || c.action === 'slices'))).toBe(false)
    expect(o.flow().sa.plan?.stack).toBe('網頁')
    expect(o.flow().dev!.tasks.map(t => t.role).sort()).toEqual(['design', 'fe']) // 沒有後端
    await o.until(() => o.flow().dev!.tasks.find(t => t.role === 'fe')!.status === 'waiting')
    const fe = () => o.code.filter(x => x.who === 'fe').map(x => x.p)
    expect(fe()[0]).toContain('簡單圖形'); expect(fe()[0]).toContain('遊戲程式'); expect(fe()[0]).toContain('只負責 game/')
    expect(o.code.find(x => x.who === 'design')!.p).toContain('MOTION.md')
    await o.say('design')
    await o.until(() => o.card('qa'))
    expect(fe().some(p => p.includes('換成正式的'))).toBe(true)
    expect(o.card('qa')!.text).toContain('game/：npm run dev')
    await o.say('qa')

    // 測過了還不開 PR：等局長玩
    await o.until(() => o.card('play'))
    expect(o.prs).toEqual([]); expect(stageText(o.flow())).toBe('做好了，等你試玩')
    await o.say('play', '揮劍太慢')
    await o.until(() => o.card('qa')) // 改完重新測
    expect(fe().at(-2)).toContain('局長試玩之後說：揮劍太慢')
    await o.say('qa'); await o.say('play')
    await o.until(() => o.flow().stage === 'pr')

    const sha = git('-C', o.remote, 'rev-parse', o.prs[0]), r = { url: 'https://github.com/o/r/pull/1', sha } as ChiefReport
    expect(o.flow().dev!.played).toBe(sha)
    expect(await o.flows.autoMerge(r)).toBe(true)
    expect(await o.flows.autoMerge({ ...r, sha: 'other' })).toBe(false) // 不是局長玩的那一版
    expect(await o.flows.autoMerge({ ...r, url: 'x' })).toBe(false)
  }, 60000)
  it('Godot 版：測試員自己玩，沒過退回遊戲程式；局長說圖不好看就交給美術，同意後重新換上去', async () => {
    let blame = 'fe'
    const o = studio({ godot: true, blame: () => blame })
    await o.flows.reply('q1', 'Steam'); await o.say('brief'); await o.say('design')
    await o.until(() => o.card('play'))
    expect(o.card('qa')).toBeUndefined() // 沒有網頁可以點
    expect(o.code.filter(x => x.who === 'qa').length).toBe(2)
    expect(o.code.some(x => x.who === 'fe' && x.p.includes('按住 J 會一直扣血'))).toBe(true)
    expect(o.card('play')!.text).toContain('用 Godot 打開 game/')
    blame = 'design'
    const before = o.code.length
    await o.say('play', '史萊姆不可愛')
    await o.until(() => o.card('design'))
    expect(o.code.slice(before).map(x => x.who)).toEqual(['design']); expect(o.code.at(-1)!.p).toContain('史萊姆不可愛')
    await o.say('design')
    await o.until(() => o.card('play'))
    const after = o.code.slice(before).map(x => x.who)
    expect(after).toContain('fe'); expect(after.at(-1)).toBe('qa')
    await o.say('play'); await o.until(() => o.flow().stage === 'pr')
  }, 60000)
  it('工作科照舊：職稱、關卡、合併都要局長同意', () => {
    expect(floorOf('工作').gates).toEqual({ brief: false, plan: true, slices: true, play: false, merge: true })
    expect([roleName('工作', 'pm'), roleName('遊戲', 'pm'), roleName('家庭', 'fe'), roleName('遊戲', 'chief')]).toEqual(['PM', '企劃', '前端', '科長'])
  })
  it('手機：科長正在自己合併的不跳請求，合併好才通知；失敗才照舊問', () => {
    const r = { id: 'o/r#1', repo: 'o/r', number: 1, title: 't', dept: '遊戲', url: 'u', sha: 's', base: 'main', state: 'request', verdict: { ok: true, summary: '', issues: [] } } as unknown as ChiefReport
    const of = (x: Partial<ChiefReport>) => itemsOf([], [{ ...r, ...x }], {} as Actions).map(i => i.key.split(':')[0])
    expect(of({ auto: true })).toEqual([]); expect(of({ auto: false })).toEqual(['merge']); expect(of({})).toEqual(['merge'])
    expect(of({ auto: true, state: 'merged' })).toContain('auto')
  })
})

const GODOT = ['Applications/Godot.app/Contents/MacOS/Godot'].map(p => join(process.env.HOME || '', p)).find(existsSync)
describe('Godot 測試', () => {
  const project = (run?: string) => {
    const d = mkdtempSync(join(tmpdir(), 'office-godot-t-')); mkdirSync(join(d, 'game/tests'), { recursive: true })
    writeFileSync(join(d, 'game/project.godot'), 'config_version=5\n[application]\nconfig/name="t"\n')
    if (run) writeFileSync(join(d, 'game/tests/run.gd'), 'extends SceneTree\nfunc _init():\n' + run.split('\n').map(l => '\t' + l).join('\n') + '\n')
    return d
  }
  it('寫程式的 AI 只能用包好的指令，不能直接叫 godot；沒有測試檔就算沒有測試', () => {
    const a = claudeArgs('/x')
    expect(a).toContain(`Bash(${godotCommand()}:*)`); expect(a.some(x => /^Bash\(godot/.test(x))).toBe(false)
    expect(noTests(project(), 'game')).toContain('tests/run.gd'); expect(noTests(project('quit()'), 'game')).toBeNull()
  })
  it.skipIf(!GODOT)('測試腳本：過、失敗、腳本錯誤、沒跑到測試', () => {
    const file = godotScript(mkdtempSync(join(tmpdir(), 'office-sh-')))
    const go = (run: string) => spawnSync('sh', [file, join(project(run), 'game')], { encoding: 'utf8' }).status
    expect(go('print("tests 2")\nquit(0)')).toBe(0)
    expect(go('print("tests 2")\nquit(1)')).toBe(1)
    expect(go('print("tests 2")\nvar x = null\nx.boom()\nquit(0)')).toBe(1)
    expect(go('quit(0)')).toBe(1)
    expect(spawnSync('sh', [file, '/x'], { encoding: 'utf8', env: { HOME: '/nope', PATH: '/bin', OFFICE_GODOT: '' } }).status).toBeGreaterThan(0)
  }, 120000)
})

// 後端是 node 直接跑 .ts，引用少寫 .ts 時 vitest 不會發現，正式的辦公室卻開不起來（2026-12-29）
it('後端的檔案用 node 直接載入得起來', () => {
  const files = ['flow.ts', 'dev.ts', 'telegram.ts', 'chief.ts'].map(f => join(import.meta.dirname, f))
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', files.map(f => `await import(${JSON.stringify(f)})`).join(';')], { encoding: 'utf8' })
  expect(r.stderr).not.toContain('ERR_MODULE_NOT_FOUND'); expect(r.status).toBe(0)
}, 30000)
