import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Beat, Flow, FlowCard, Project } from '../src/domain/types.ts'
import type { CodeResult } from './coder.ts'
import { createDev, createSlots, lastJSON, normalizeSlices, ROLE_DIR, slicesText } from './dev.ts'
import { createWorkspace } from './workspace.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('第 2 階段的小工具', () => {
  it('同時最多 2 個在跑，其他排隊', async () => {
    const s = createSlots(2); let now = 0, max = 0, queued = 0
    await Promise.all([1, 2, 3, 4, 5].map(() => s.run(() => queued++, async () => { now++; max = Math.max(max, now); await sleep(5); now-- })))
    expect(max).toBe(2); expect(queued).toBe(3); expect(s.busy).toBe(0)
  })
  it('AI 最後一行的 JSON', () => {
    expect(lastJSON('做完了\n{"tests": "pass", "summary": "加了 API"}')).toEqual({ tests: 'pass', summary: '加了 API' })
    expect(lastJSON('沒有 JSON')).toEqual({})
  })
  const raw = (title: string, roles: string[], blockedBy: unknown[] = []) => ({ title, delivers: 'd', demo: 'x', accept: ['看得到'], blockedBy, tasks: roles.map(role => ({ role, title: title + role, detail: '' })) })
  it('切小功能：照要等誰排順序，沒用到的角色跳過，串接順序固定', () => {
    const { slices, tasks } = normalizeSlices([raw('乙', ['fe', 'hacker', 'db'], [2]), raw('甲', ['be'])], true)
    expect(slices.map(x => x.title)).toEqual(['甲', '乙'])
    expect(slices[1].blockedBy).toEqual([slices[0].id])
    expect(tasks.map(t => t.role)).toEqual(['design', 'be', 'db', 'fe'])
    expect(tasks.map(t => t.waitFor)).toEqual([undefined, undefined, undefined, 'db']) // 這個小功能沒有後端，前端直接等資料庫
    expect(slicesText(slices)).toContain('2. 乙（等第 1 個）')
    expect(normalizeSlices([raw('a', ['be', 'fe'])], false).tasks.map(t => t.role)).toEqual(['be', 'fe'])
    expect(normalizeSlices([raw('a', ['be'])], true).tasks.map(t => t.role)).toEqual(['be']) // 沒有人做畫面就不用設計
  })
  it('切壞了直接報錯，不默默丟掉', () => {
    expect(() => normalizeSlices([], true)).toThrow('沒有切出')
    expect(() => normalizeSlices(Array.from({ length: 9 }, () => raw('a', ['be'])), true)).toThrow('超過上限')
    expect(() => normalizeSlices([raw('a', ['be'], [2]), raw('b', ['be'], [1])], true)).toThrow('互相等')
    expect(() => normalizeSlices([raw('a', ['be'], [7])], true)).toThrow('不存在')
    expect(() => normalizeSlices([raw('a', [])], true)).toThrow('沒有分工')
    expect(() => normalizeSlices([{ ...raw('a', ['be']), accept: [] }], true)).toThrow('沒有驗收條件')
  })
})

/** 假的 AI、假的跑測試、真的本機 git */
function office(opts: { reject?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'office-dev-'))
  const remote = join(d, 'remote.git'), seed = join(d, 'seed')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['clone', '-q', remote, seed]); writeFileSync(join(seed, 'README.md'), 'hi')
  execFileSync('git', ['-C', seed, 'add', '-A']); execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init'])
  execFileSync('git', ['-C', seed, 'push', '-q', 'origin', 'main'])
  const ws = createWorkspace(join(d, 'data'))
  execFileSync('git', ['clone', '-q', remote, ws.mainOf('o/r')])

  let flow: Flow = { id: 'p1', project: '記帳', stage: 'approved', dept: '工作', sort: { msgs: [] }, pm: { qa: [], requirements: '記帳' }, sa: { qa: [], feedback: [], rev: 1, plan: { stack: 'node', summary: 's', arch: 'a', flow: 'f' } }, cards: [], beats: [], updatedAt: '' }
  const proj = { id: 'p1', repo: { full: 'o/r', url: '' } } as unknown as Project
  let running = 0, maxRunning = 0, reviews = 0
  const prompts: string[] = [], full: string[] = [], verified: string[] = []
  // 假的 AI：在自己的資料夾寫一個檔案，回報測試通過；後端比資料庫早做完自己的部分（要等）
  const coder = async (dir: string, prompt: string): Promise<CodeResult> => {
    full.push(prompt); running++; maxRunning = Math.max(maxRunning, running); prompts.push(basename(dir) + ':' + prompt.slice(0, 40))
    const who = basename(dir)
    await sleep(who === 'db' ? 30 : 5)
    if (who === 'spec') { mkdirSync(join(dir, 'docs'), { recursive: true }); writeFileSync(join(dir, 'docs/spec.md'), '# spec') }
    else if (prompt.includes('請只讀程式碼驗收')) { running--; reviews++; return { ok: true, text: reviews === 1 || opts.reject ? '{"ok": false, "summary": "少了空清單提示"}' : '{"ok": true, "summary": ""}', turns: 1 } } // 第一次驗收退回
    else {
      const sub = ROLE_DIR[who as 'db'] || 'x'
      mkdirSync(join(dir, sub), { recursive: true })
      writeFileSync(join(dir, sub, `f${prompts.length}.txt`), prompt.slice(0, 20))
    }
    running--
    return { ok: true, text: '{"tests": "pass", "summary": "ok"}', turns: 3 }
  }
  const rid = () => Math.random().toString(36).slice(2, 8)
  const dev = createDev({
    get: () => structuredClone(flow), save: f => { flow = structuredClone(f) }, project: () => proj, config: () => ({}),
    beat: (f, b) => { f.beats.push({ id: rid(), at: '', dept: '工作', ...b } as Beat) },
    cards: (f, from, texts, kind = 'question', extra = {}) => { for (const text of texts) f.cards.push({ id: rid(), flowId: f.id, dept: '工作', from, kind, text, status: 'open', at: '', round: 'r', ...extra } as FlowCard) },
    askJSON: async <T,>() => ({ hasUI: true, slices: [
      { title: '記一筆', delivers: '可以記帳', demo: '首頁按新增', accept: ['看得到剛記的'], blockedBy: [], tasks: [{ role: 'db', title: '資料表' }, { role: 'be', title: 'API' }, { role: 'fe', title: '畫面' }] },
      { title: '月報', delivers: '看總額', demo: '打開月報', accept: ['總額正確'], blockedBy: [1], tasks: [{ role: 'be', title: '月報 API' }, { role: 'fe', title: '月報畫面' }] },
      { title: '匯出', delivers: '下載 CSV', demo: 'GET /export', accept: ['拿到 CSV'], blockedBy: [2], tasks: [{ role: 'be', title: '匯出 API' }] },
    ] }) as T,
    dataDir: join(d, 'data'), ws, coder, 
    verify: async (dir, sub) => {
      const key = `${basename(dir)}:${sub}`; verified.push(key)
      const nth = verified.filter(x => x === key).length
      if (key === 'be:server' && nth === 1) return { ok: false, out: '1 failed' } // AI 說過了，其實沒過
      if (key === 'spec:server' && nth === 2) return { ok: false, out: '合起來壞了' } // 第 2 個小功能整合時沒過
      if (key === 'spec:web' && nth === 3) return { ok: false, out: '舊畫面壞了' } // 第 3 個小功能（只有後端）弄壞前面的畫面
      return { ok: true, out: 'ok' }
    },
  })
  return { dev, ws, prompts, full, verified, flow: () => flow, count: () => ({ reviews, maxRunning }) }
}

describe('第 2 階段整段（假的 AI、本機 git）', () => {
  it('設計驗收一直沒過：3 次就停下來問局長，不會自己一直重驗或往下做', async () => {
    const { dev, flow, count } = office({ reject: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    await dev.approveDesign('p1', flow().cards.find(c => c.action === 'design')!.taskId!)
    expect(count().reviews).toBe(3)
    expect(flow().cards.filter(c => c.action === 'continue').length).toBe(1)
    expect(flow().dev!.slices!.map(x => x.status)).toEqual(['doing', 'todo', 'todo'])
  }, 30000)
  it('切小功能給局長同意 → 訂規格＋設計 → 一個小功能一輪（寫、串接、自我檢查、驗收、整合測試）→ 請局長同意 push', async () => {
    const { dev, flow, ws, prompts, full, verified, count } = office()
    await dev.start('p1')
    expect(flow().cards.find(c => c.action === 'slices')!.text).toContain('2. 月報（等第 1 個）')
    expect(prompts).toEqual([]) // 局長同意切法之前，誰都不開工
    await dev.approveSlices('p1')
    // 設計等局長同意、前端先做不用畫面的部分後在等
    const designCard = flow().cards.find(c => c.action === 'design')!
    expect(designCard).toBeTruthy()
    expect(flow().dev!.design).toBe('review')
    const byRole = () => Object.fromEntries(flow().dev!.tasks.filter(t => !t.slice || t.slice === flow().dev!.slice).map(t => [t.role, t.status]))
    const sliceStatus = () => flow().dev!.slices!.map(x => x.status)
    expect(byRole()).toMatchObject({ db: 'done', be: 'done', fe: 'waiting', design: 'waiting' })
    expect(sliceStatus()).toEqual(['doing', 'todo', 'todo'])
    expect(full.some(p => p.includes('現在做的小功能：月報'))).toBe(false) // 第 1 個沒做完，不會偷跑第 2 個
    // 後端先做完自己的部分 → 走去跟資料庫說「先等你」；資料庫做完 → 走去通知後端
    const visits = flow().beats.filter(b => b.kind === 'visit').map(b => `${b.actor}>${b.target}`)
    const saTrip = flow().beats.filter(b => b.actor === 'sa' && b.kind === 'visit')
    expect(saTrip.length).toBe(1) // SA 一趟分完，不是每個人來回一次
    expect(saTrip[0].targets).toEqual(['design', 'db', 'be', 'fe'])
    expect(visits).toContain('be>db'); expect(visits).toContain('db>be')

    await dev.approveDesign('p1', designCard.taskId!)
    // 第 2 個小功能整合測試沒過：停下來問局長，不會往下做
    expect(sliceStatus()).toEqual(['done', 'doing', 'todo'])
    const stuckCard = flow().cards.find(c => c.action === 'continue')!
    expect(stuckCard.text).toContain('整合測試')
    await dev.resume('p1', stuckCard.taskId!, '看一下日期')
    expect(full.some(p => p.includes('合起來壞了') && p.includes('看一下日期'))).toBe(true)
    // 壞掉的是前一個小功能的前端：請他回來修，修好的東西要真的合進整合分支
    expect(sliceStatus()).toEqual(['done', 'done', 'doing'])
    const again = flow().cards.filter(c => c.action === 'continue').at(-1)!
    expect(flow().dev!.tasks.find(t => t.id === again.taskId)).toMatchObject({ role: 'fe', title: '月報畫面' })
    await dev.resume('p1', again.taskId!)
    expect(sliceStatus()).toEqual(['done', 'done', 'done'])
    expect(() => execFileSync('git', ['-C', ws.mainOf('o/r'), 'merge-base', '--is-ancestor', 'feat/web', 'feat/office-1'])).not.toThrow()
    expect(flow().dev!.tasks.every(t => t.status === 'done')).toBe(true)
    expect(flow().stage).toBe('pr-ask')
    expect(flow().cards.filter(c => c.action === 'push').length).toBe(1) // 只收尾一次
    // AI 每次都說 pass，但後端自己跑沒過 → 帶著測試輸出退回去改
    expect(verified.filter(x => x === 'be:server').length).toBeGreaterThanOrEqual(2)
    expect(full.some(p => p.includes('1 failed'))).toBe(true)
    expect(count().maxRunning).toBeLessThanOrEqual(2)
    // 整合分支有規格和每個人的資料夾；前端的提示說設計還沒同意時先不要做畫面
    const files = execFileSync('git', ['-C', ws.mainOf('o/r'), 'ls-tree', '-r', '--name-only', 'feat/office-1'], { encoding: 'utf8' })
    for (const p of ['docs/spec.md', 'db/', 'server/', 'web/', 'docs/design/']) expect(files).toContain(p)
    expect(prompts.find(p => p.startsWith('fe:'))).toBeTruthy()
    // 設計第一次驗收退回 → 前端照意見改 → 第二次驗收通過（以前這裡會卡死）
    expect(count().reviews).toBe(3) // 第 1 個小功能 2 次、第 2 個 1 次、第 3 個沒有畫面不用驗收
    expect(flow().beats.filter(b => b.kind === 'visit' && b.actor === 'design' && b.target === 'fe').length).toBeGreaterThanOrEqual(2)
  }, 30000)
})
