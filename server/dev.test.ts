import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Beat, Flow, FlowCard, Project } from '../src/domain/types.ts'
import type { CodeResult } from './coder.ts'
import { createDev, createSlots, lastJSON, normalizeTasks, ROLE_DIR } from './dev.ts'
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
  it('SA 的分工：每人一件、串接順序固定、沒畫面就不用設計', () => {
    const t = normalizeTasks([{ role: 'be', title: 'API', detail: 'x', waitFor: 'fe' }, { role: 'hacker' }], true)
    expect(t.map(x => x.role)).toEqual(['design', 'db', 'be', 'fe'])
    expect(t.find(x => x.role === 'be')).toMatchObject({ title: 'API', waitFor: 'db' }) // AI 亂寫的 waitFor 不採用
    expect(t.find(x => x.role === 'fe')!.waitFor).toBe('be')
    expect(normalizeTasks([], false).map(x => x.role)).toEqual(['db', 'be', 'fe'])
  })
})

describe('第 2 階段整段（假的 AI、本機 git）', () => {
  it('訂規格＋設計 → 三人寫 → 等人、串接 → 自我檢查 → 設計驗收 → 合回整合分支 → 請局長同意 push', async () => {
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
      else if (prompt.includes('請只讀程式碼驗收')) { running--; reviews++; return { ok: true, text: reviews === 1 ? '{"ok": false, "summary": "少了空清單提示"}' : '{"ok": true, "summary": ""}', turns: 1 } } // 第一次驗收退回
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
      askJSON: async <T,>() => ({ hasUI: true, tasks: [{ role: 'db', title: '資料表', detail: '' }, { role: 'be', title: 'API', detail: '' }, { role: 'fe', title: '畫面', detail: '' }, { role: 'design', title: '線框', detail: '' }] }) as T,
      dataDir: join(d, 'data'), ws, coder, verify: async (dir, sub) => { verified.push(sub); return basename(dir) === 'be' && verified.filter(x => x === sub).length === 1 ? { ok: false, out: '1 failed' } : { ok: true, out: 'ok' } },
    })

    await dev.start('p1')
    // 設計等局長同意、前端先做不用畫面的部分後在等
    const designCard = flow.cards.find(c => c.action === 'design')!
    expect(designCard).toBeTruthy()
    expect(flow.dev!.design).toBe('review')
    const byRole = () => Object.fromEntries(flow.dev!.tasks.map(t => [t.role, t.status]))
    expect(byRole()).toMatchObject({ db: 'done', be: 'done', fe: 'waiting', design: 'waiting' })
    // 後端先做完自己的部分 → 走去跟資料庫說「先等你」；資料庫做完 → 走去通知後端
    const visits = flow.beats.filter(b => b.kind === 'visit').map(b => `${b.actor}>${b.target}`)
    const saTrip = flow.beats.filter(b => b.actor === 'sa' && b.kind === 'visit')
    expect(saTrip.length).toBe(1) // SA 一趟分完，不是每個人來回一次
    expect(saTrip[0].targets).toEqual(['design', 'db', 'be', 'fe'])
    expect(visits).toContain('be>db'); expect(visits).toContain('db>be')

    await dev.approveDesign('p1', designCard.taskId!)
    expect(byRole()).toMatchObject({ db: 'done', be: 'done', fe: 'done', design: 'done' })
    expect(flow.stage).toBe('pr-ask')
    expect(flow.cards.filter(c => c.action === 'push').length).toBe(1) // 只收尾一次
    // AI 每次都說 pass，但後端自己跑沒過 → 帶著測試輸出退回去改
    expect(verified.filter(x => x === 'server').length).toBeGreaterThanOrEqual(2)
    expect(full.some(p => p.includes('1 failed'))).toBe(true)
    expect(maxRunning).toBeLessThanOrEqual(2)
    // 整合分支有規格和每個人的資料夾；前端的提示說設計還沒同意時先不要做畫面
    const files = execFileSync('git', ['-C', ws.mainOf('o/r'), 'ls-tree', '-r', '--name-only', 'feat/office-1'], { encoding: 'utf8' })
    for (const p of ['docs/spec.md', 'db/', 'server/', 'web/', 'docs/design/']) expect(files).toContain(p)
    expect(prompts.find(p => p.startsWith('fe:'))).toBeTruthy()
    // 設計第一次驗收退回 → 前端照意見改 → 第二次驗收通過（以前這裡會卡死）
    expect(reviews).toBe(2)
    expect(flow.beats.filter(b => b.kind === 'visit' && b.actor === 'design' && b.target === 'fe').length).toBeGreaterThanOrEqual(2)
  }, 30000)
})
