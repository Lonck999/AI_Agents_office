import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Beat, ChiefReport, Flow, FlowCard, Project, QaPlan } from '../src/domain/types.ts'
import type { CodeResult } from './coder.ts'
import { createDev, createSlots, firstN, slopCheck, styleDrift, keepFirst, lastJSON, normalizeSlices, sliceEstimate, parsePlan, qaPassed, ROLE_DIR, slicesText, splitIssues } from './dev.ts'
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
  it('科長的意見照檔案分給人，沒有主人的檔案也不會漏掉', () => {
    const m = splitIssues([{ path: 'server/a.ts', line: 2, body: 'A' }, { path: 'web/b.vue', body: 'B' }, { path: 'db/c.sql', body: 'C' }, { path: '', body: 'D' }, { path: 'serverless.yml', body: 'E' }], ['be', 'fe'])
    expect(m.get('be')).toBe('- server/a.ts:2：A')
    expect([...m.keys()].sort()).toEqual(['be', 'fe'])
    for (const x of ['B', 'C', 'D', 'E']) expect(m.get('fe')).toContain(x)
    expect(m.get('fe')).toContain('這次可以改 serverless.yml')
  })
  it('切壞了直接報錯，不默默丟掉', () => {
    expect(() => normalizeSlices([], true)).toThrow('沒有切出')
    expect(normalizeSlices(Array.from({ length: 12 }, () => raw('a', ['be'])), true).slices).toHaveLength(12) // 不再限 8 個（2026-12-28）
    expect(() => normalizeSlices(Array.from({ length: 31 }, () => raw('a', ['be'])), true)).toThrow('超過上限')
    expect(() => normalizeSlices([raw('a', ['be'], [2]), raw('b', ['be'], [1])], true)).toThrow('互相等')
    expect(() => normalizeSlices([raw('a', ['be'], [7])], true)).toThrow('不存在')
    expect(() => normalizeSlices([raw('a', [])], true)).toThrow('沒有分工')
    expect(() => normalizeSlices([{ ...raw('a', ['be']), accept: [] }], true)).toThrow('沒有驗收條件')
  })
})

/** 假的 AI、假的跑測試、真的本機 git */
function office(opts: { /** 後端工程師在提示有這段字的那一步，第一次先交沒做完的 */ unfinished?: string; /** 假的 AI 寫完自己的檔案後，再多做什麼（用來搗亂） */ extra?: (dir: string, who: string, prompt: string) => void; reject?: boolean; /** 只有一個純後端的小功能 */ one?: boolean; /** 只有一個有畫面的小功能 */ ui?: boolean; /** 修改時先回問一次；answer 是被問的人的回答（沒有＝要問局長） */ ask?: { answer?: string }; /** 設計稿留了 A／B 兩版等局長選 */ choices?: boolean; /** 規格審查有意見 */ specReview?: boolean; /** 這個角色第一次時間用完（幾次） */ limit?: { role: string; times: number }; /** 局長在 1F 勾了 skill */ skills?: boolean } = {}) {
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
  let running = 0, maxRunning = 0, reviews = 0, opened = 0, pushed = 0, broken = false, half = false, limited = 0
  const prompts: string[] = [], full: string[] = [], verified: string[] = [], refSeen: boolean[] = []
  // 假的 AI：在自己的資料夾寫一個檔案，回報測試通過；後端比資料庫早做完自己的部分（要等）
  const coder = async (dir: string, prompt: string): Promise<CodeResult> => {
    full.push(prompt); if (broken) { broken = false; return { ok: false, text: '', turns: 0, error: '斷線' } }
    if (opts.limit && basename(dir) === opts.limit.role && opts.limit.times > 0 && !prompt.includes('請只讀程式碼驗收')) { opts.limit.times--; return { ok: false, text: '', turns: 50, limit: 'time', handoff: `跑過：npm test → 第 ${++limited} 次的結果` } as CodeResult }
    running++; maxRunning = Math.max(maxRunning, running); prompts.push(basename(dir) + ':' + prompt.slice(0, 40))
    const who = basename(dir)
    await sleep(who === 'db' ? 30 : 5)
    if (who === 'design' && !prompt.includes('請只讀程式碼驗收')) refSeen.push(existsSync(join(dir, 'design-ref/ui-ux-pro-max/products.csv')))
    if (who === 'spec') { mkdirSync(join(dir, 'docs'), { recursive: true }); writeFileSync(join(dir, 'docs/spec.md'), '# spec') }
    else if (who === 'design' && opts.choices) { mkdirSync(join(dir, 'docs/design'), { recursive: true }); writeFileSync(join(dir, 'docs/design/README.md'), '# 設計\n\n## 待局長選\n1. 過期怎麼標：A 是整列紅底；B 是只有日期變紅（推薦 B：比較不吵）\n\n## 頁面\n- 首頁\n') }
    else if (prompt.includes('科」的測試員')) { running--; return { ok: true, text: '看完了\n{"start": [{"dir": "server", "script": "dev", "port": 3000}, {"dir": "web", "script": "dev", "port": 5173}], "url": "http://localhost:5173/", "steps": [{"do": "按「新增」", "expect": "看到剛記的那筆"}]}', turns: 1 } }
    else if (opts.ask && prompt.includes('照下面的意見修改') && !prompt.includes('你回去問了')) { running--; return { ok: true, text: '意見前後矛盾\n{"ask": "按鈕要不要停用？"}', turns: 1 } }
    else if (prompt.includes('請只讀程式碼驗收')) { running--; reviews++; return { ok: true, text: reviews === 1 || opts.reject ? '{"ok": false, "summary": "少了空清單提示"}' : '{"ok": true, "summary": ""}', turns: 1 } } // 第一次驗收退回
    else {
      const sub = ROLE_DIR[who as 'db'] || 'x'
      mkdirSync(join(dir, sub), { recursive: true })
      writeFileSync(join(dir, sub, `f${prompts.length}.txt`), prompt.slice(0, 20))
      opts.extra?.(dir, who, prompt)
    }
    running--
    if (opts.unfinished && who === 'be' && prompt.includes(opts.unfinished) && !half) { half = true; return { ok: true, text: '{"tests": "pass", "summary": "寫了一半", "unfinished": "還沒寫匯出"}', turns: 3 } }
    return { ok: true, text: '{"tests": "pass", "summary": "ok"}', turns: 3 }
  }
  const rid = () => Math.random().toString(36).slice(2, 8)
  const dev = createDev({
    get: () => structuredClone(flow), save: f => { flow = structuredClone(f) }, project: () => proj, config: () => ({}),
    beat: (f, b) => { f.beats.push({ id: rid(), at: '', dept: '工作', ...b } as Beat) },
    cards: (f, from, texts, kind = 'question', extra = {}) => { for (const text of texts) f.cards.push({ id: rid(), flowId: f.id, dept: '工作', from, kind, text, status: 'open', at: '', round: 'r', ...extra } as FlowCard) },
    askJSON: async <T,>(p: string) => (p.includes('規格審查員') ? (opts.specReview ? { fix: ['空清單要顯示什麼沒寫'], assume: ['日期一律用台北時間'] } : { fix: [], assume: [] }) : p.includes('回來問你') ? (opts.ask?.answer ? { answer: opts.ask.answer, unsure: false } : { unsure: true, why: '要局長決定按鈕行為' }) : p.includes('要交給誰修') ? { role: 'be' } : opts.ui ? { hasUI: true, slices: [{ title: '記一筆', accept: ['看得到剛記的'], tasks: [{ role: 'be', title: 'API' }, { role: 'fe', title: '畫面' }] }] } : { hasUI: !opts.one, slices: opts.one ? [{ title: 'API', accept: ['會動'], tasks: [{ role: 'be', title: 'API' }] }] : [
      { title: '記一筆', delivers: '可以記帳', demo: '首頁按新增', accept: ['看得到剛記的'], blockedBy: [], tasks: [{ role: 'db', title: '資料表' }, { role: 'be', title: 'API', skills: ['vue'] }, { role: 'fe', title: '畫面', skills: ['office:vue', 'bogus'] }] },
      { title: '月報', delivers: '看總額', demo: '打開月報', accept: ['總額正確'], blockedBy: [1], tasks: [{ role: 'be', title: '月報 API' }, { role: 'fe', title: '月報畫面' }] },
      { title: '匯出', delivers: '下載 CSV', demo: 'GET /export', accept: ['拿到 CSV'], blockedBy: [2], tasks: [{ role: 'be', title: '匯出 API' }] },
    ], skills: { design: ['frontend-design'], qa: ['vue'] } }) as T,
    openPR: async () => { opened++; return 'https://github.com/o/r/pull/1' }, onPush: () => { pushed++ },
    dataDir: join(d, 'data'), ws, coder, skills: () => (opts.skills ? { fe: [{ name: 'vue', description: 'Vue 3', path: '/s/vue' }], design: [{ name: 'frontend-design', description: '設計', path: '/s/fd' }] } : {}),
    verify: async (dir, sub) => {
      const key = `${basename(dir)}:${sub}`; verified.push(key)
      const nth = verified.filter(x => x === key).length
      if (key === 'be:server' && nth === 1) return { ok: false, out: '1 failed' } // AI 說過了，其實沒過
      if (!opts.one && !opts.ui && key === 'spec:server' && nth === 2) return { ok: false, out: '合起來壞了' } // 第 2 個小功能整合時沒過
      if (!opts.ui && key === 'spec:web' && nth === 3) return { ok: false, out: '舊畫面壞了' } // 第 3 個小功能（只有後端）弄壞前面的畫面
      return { ok: true, out: 'ok' }
    },
  })
  return { dev, ws, remote, prompts, full, verified, flow: () => flow, count: () => ({ reviews, maxRunning, opened, pushed, refSeen }), fail: () => { broken = true } }
}

describe('不清楚就回去問給任務的人', () => {
  const report = (sha: string, url: string) => ({ id: 'o/r#1', url, sha, verdict: { ok: false, summary: '有問題', issues: [{ path: 'server/a.js', line: 3, body: '按鈕停用的寫法跟設計稿矛盾' }] } }) as ChiefReport
  const setup = async (ask: { answer?: string }) => {
    const o = office({ one: true, ask })
    const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8' }).trim()
    await o.dev.start('p1'); await o.dev.approveSlices('p1'); await o.dev.push('p1')
    o.dev.receiveReview('p1', report(git('-C', o.remote, 'rev-parse', 'feat/office-1'), o.flow().dev!.pr!))
    await o.dev.fixReview('p1')
    return o
  }
  it('科長的意見不清楚：先問科長，照科長的回答重做，不會跑去問局長', async () => {
    const { flow, full } = await setup({ answer: '照規格，空白時按鈕不停用' })
    const ask = full.find(x => x.includes('回來問你'))
    expect(full.some(x => x.includes('你回去問了科長：按鈕要不要停用？') && x.includes('科長的回答：照規格，空白時按鈕不停用'))).toBe(true)
    expect(ask).toBeUndefined() // askJSON 不經過 coder
    expect(flow().cards.some(c => c.text.includes('不清楚'))).toBe(false)
    expect(flow().stage).toBe('pr')
  })
  it('被問的人也要局長決定：才到交流區問局長，局長回覆後接著修', async () => {
    const { flow } = await setup({})
    const card = flow().cards.find(c => c.text.includes('不清楚'))!
    expect(card).toMatchObject({ action: 'continue', status: 'open' })
    expect(card.text).toContain('按鈕要不要停用？'); expect(card.text).toContain('要局長決定按鈕行為')
    expect(flow().dev!.tasks.find(t => t.id === card.taskId)).toMatchObject({ status: 'failed', asks: 1 })
  })
})

describe('第 2 階段整段（假的 AI、本機 git）', () => {
  it('科長退件：照檔案分給對應的人修、重新測過、重新測過就直接 push；退太多次就先問', async () => {
    const { dev, flow, ws, remote, full, count } = office({ one: true })
    const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8' }).trim()
    const sha = () => git('-C', remote, 'rev-parse', 'feat/office-1')
    await dev.start('p1'); await dev.approveSlices('p1') // 做完直接 push 開 PR
    expect(flow()).toMatchObject({ stage: 'pr', dev: { pr: 'https://github.com/o/r/pull/1' } })
    const report = (body: string) => ({ id: 'o/r#1', url: flow().dev!.pr, sha: sha(), verdict: { ok: false, summary: '有問題', issues: [{ path: 'server/a.js', line: 3, body }, { path: 'README.md', body: '說明過時' }] } }) as ChiefReport

    // 有人直接推到 PR 上：修之前要先拉進來，不然 push 會被拒絕
    const other = mkdtempSync(join(tmpdir(), 'office-other-'))
    git('clone', '-q', '-b', 'feat/office-1', remote, other); writeFileSync(join(other, 'hand.txt'), 'x')
    git('-C', other, 'add', '-A'); git('-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'hand'); git('-C', other, 'push', '-q')

    for (let round = 1; round <= 3; round++) {
      const before = sha()
      expect(dev.receiveReview('p1', report(`沒擋空值${round}`))).toBe(true)
      await dev.fixReview('p1')
      const p = full.filter(x => x.includes(`沒擋空值${round}`))
      expect(p.length).toBe(1)
      expect(p[0]).toContain('後端工程師'); expect(p[0]).toContain('這次可以改 README.md'); expect(p[0]).not.toContain('現在做的小功能')
      expect(flow().stage).toBe('pr') // 測試過了直接 push 更新 PR，不用再問局長（2026-12-28）
      expect(flow().cards.some(c => c.action === 'push')).toBe(false)
      expect(sha()).not.toBe(before)
    }
    expect(git('-C', remote, 'ls-tree', '--name-only', 'feat/office-1')).toContain('hand.txt')
    expect(count()).toMatchObject({ opened: 1, pushed: 4 }) // PR 只開一次，每次 push 都請科長看
    expect(dev.receiveReview('p1', report('還是不行'))).toBe(false)
    expect(flow().cards.at(-1)).toMatchObject({ action: 'review', status: 'open' })
    expect(ws.mainOf('o/r')).toBeTruthy()
  }, 60000)
  it('修到一半卡住：科長的意見還在，繼續時會帶著', async () => {
    const { dev, flow, full, fail: failNext } = office({ one: true })
    await dev.start('p1'); await dev.approveSlices('p1') // 做完直接 push 開 PR
    dev.receiveReview('p1', { sha: 'x', verdict: { ok: false, summary: '漏了權限檢查', issues: [] } } as unknown as ChiefReport)
    failNext()
    await dev.fixReview('p1')
    const card = flow().cards.at(-1)!
    expect(card.action).toBe('continue'); expect(flow().stage).toBe('dev')
    await dev.resume('p1', card.taskId!, '看 middleware')
    expect(full.filter(x => x.includes('漏了權限檢查')).at(-1)).toContain('看 middleware')
    expect(flow().stage).toBe('pr')
    expect(flow().dev!.tasks.some(t => t.fixing)).toBe(false)
  }, 30000)
  it('設計驗收一直沒過：3 次就停下來問局長，不會自己一直重驗或往下做', async () => {
    const { dev, flow, count } = office({ reject: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    await dev.approveDesign('p1', flow().cards.find(c => c.action === 'design')!.taskId!)
    expect(count().reviews).toBe(3)
    expect(flow().cards.filter(c => c.action === 'continue').length).toBe(1)
    expect(flow().dev!.slices!.map(x => x.status)).toEqual(['doing', 'todo', 'todo'])
  }, 30000)
  it('切小功能給局長同意 → 訂規格＋設計 → 一個小功能一輪（寫、串接、自我檢查、驗收、整合測試）→ 直接 push 開 PR', async () => {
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
    expect(full.some(p => p.includes('UI/UX 設計師') && p.includes('各做 A、B 兩種版本'))).toBe(true) // PM 留下的畫面問題，設計師做出版本給局長比
    expect(full.some(p => p.includes('UI/UX 設計師') && p.includes('DESIGN.md（設計規範）') && p.includes('tokens.css'))).toBe(true) // 先定設計規範（2026-12-28）
    expect(sliceStatus()).toEqual(['doing', 'todo', 'todo'])
    expect(full.some(p => p.includes('現在做的小功能：月報'))).toBe(false) // 第 1 個沒做完，不會偷跑第 2 個
    // 後端先做完自己的部分 → 走去跟資料庫說「先等你」；資料庫做完 → 走去通知後端
    const visits = flow().beats.filter(b => b.kind === 'visit').map(b => `${b.actor}>${b.target}`)
    const saTrip = flow().beats.filter(b => b.actor === 'sa' && b.kind === 'visit')
    expect(saTrip.length).toBe(1) // SA 一趟分完，不是每個人來回一次
    expect(saTrip[0].targets).toEqual(['design', 'db', 'be', 'fe'])
    expect(visits).toContain('be>db'); expect(visits).toContain('db>be')

    await dev.approveDesign('p1', designCard.taskId!)
    // 第 1 個小功能有畫面：合起來測過之後，停下來等用瀏覽器測
    const qa1 = flow().cards.find(c => c.action === 'qa')!
    expect(qa1.from).toBe('qa')
    expect(qa1.text).toContain('server/：npm run dev（port 3000）'); expect(qa1.text).toContain('打開：http://localhost:5173/'); expect(qa1.text).toContain('1. 按「新增」 → 看到剛記的那筆')
    expect(sliceStatus()).toEqual(['doing', 'todo', 'todo'])
    expect(full.find(p => p.includes('科」的測試員'))).toContain('現在做的小功能：記一筆')
    await dev.qaResult('p1', qa1.taskId!, true)
    // 第 2 個小功能整合測試沒過：停下來問局長，不會往下做
    expect(sliceStatus()).toEqual(['done', 'doing', 'todo'])
    const stuckCard = flow().cards.find(c => c.action === 'continue')!
    expect(stuckCard.text).toContain('整合測試')
    await dev.resume('p1', stuckCard.taskId!, '看一下日期')
    expect(full.some(p => p.includes('合起來壞了') && p.includes('看一下日期'))).toBe(true)
    // 第 2 個小功能也有畫面：瀏覽器測過才往下
    expect(sliceStatus()).toEqual(['done', 'doing', 'todo'])
    await dev.qaResult('p1', flow().cards.filter(c => c.action === 'qa').at(-1)!.taskId!, true)
    expect(flow().cards.filter(c => c.action === 'qa').length).toBe(2) // 第 3 個沒有畫面，不用瀏覽器測
    // 壞掉的是前一個小功能的前端：請他回來修，修好的東西要真的合進整合分支
    expect(sliceStatus()).toEqual(['done', 'done', 'doing'])
    const again = flow().cards.filter(c => c.action === 'continue').at(-1)!
    expect(flow().dev!.tasks.find(t => t.id === again.taskId)).toMatchObject({ role: 'fe', title: '月報畫面' })
    await dev.resume('p1', again.taskId!)
    expect(sliceStatus()).toEqual(['done', 'done', 'done'])
    expect(flow().cards.filter(c => c.action === 'qa').length).toBe(2)
    expect(() => execFileSync('git', ['-C', ws.mainOf('o/r'), 'merge-base', '--is-ancestor', 'feat/web', 'feat/office-1'])).not.toThrow()
    expect(flow().dev!.tasks.every(t => t.status === 'done')).toBe(true)
    expect(flow().stage).toBe('pr')
    expect(count().opened).toBe(1) // 只收尾一次，直接開 PR
    expect(flow().cards.some(c => c.action === 'push')).toBe(false)
    // AI 每次都說 pass，但後端自己跑沒過 → 帶著測試輸出退回去改
    expect(verified.filter(x => x === 'be:server').length).toBeGreaterThanOrEqual(2)
    expect(full.some(p => p.includes('1 failed'))).toBe(true)
    expect(count().maxRunning).toBeLessThanOrEqual(2)
    // 整合分支有規格和每個人的資料夾；前端的提示說設計還沒同意時先不要做畫面
    const files = execFileSync('git', ['-C', ws.mainOf('o/r'), 'ls-tree', '-r', '--name-only', 'feat/office-1'], { encoding: 'utf8' })
    for (const p of ['docs/spec.md', 'db/', 'server/', 'web/', 'docs/design/']) expect(files).toContain(p)
    expect(count().refSeen).toContain(true) // 設計師做稿時查得到設計資料庫
    expect(files).not.toContain('design-ref/') // 參考資料不會進專案 repo
    expect(prompts.find(p => p.startsWith('fe:'))).toBeTruthy()
    // 設計第一次驗收退回 → 前端照意見改 → 第二次驗收通過（以前這裡會卡死）
    expect(count().reviews).toBe(3) // 第 1 個小功能 2 次、第 2 個 1 次、第 3 個沒有畫面不用驗收
    expect(flow().beats.filter(b => b.kind === 'visit' && b.actor === 'design' && b.target === 'fe').length).toBeGreaterThanOrEqual(2)
  }, 30000)
  it('瀏覽器測試沒過：交給負責的人修 → 合起來再測 → 3 次還沒過就問局長', async () => {
    const { dev, flow, full } = office({ ui: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    await dev.approveDesign('p1', flow().cards.find(c => c.action === 'design')!.taskId!)
    const qa = () => flow().cards.filter(c => c.action === 'qa')
    expect(qa().length).toBe(1)
    const id = qa()[0].taskId!
    for (let round = 1; round <= 2; round++) {
      await dev.qaResult('p1', id, false, `第 1 步沒反應${round}`)
      expect(full.filter(p => p.includes(`第 1 步沒反應${round}`) && p.includes('後端工程師')).length).toBe(1) // 交給判斷出來的人修
      expect(full.filter(p => p.includes('科」的測試員')).at(-1)).toContain(`第 1 步沒反應${round}`) // 測試員重寫步驟時會重測那裡
      expect(qa().length).toBe(round + 1)
      expect(qa().at(-1)!.text).toContain(`第 ${round + 1} 次`)
      expect(flow().dev!.slices![0].status).toBe('doing')
    }
    await dev.qaResult('p1', id, false, '還是不行')
    const card = flow().cards.at(-1)!
    expect(card).toMatchObject({ action: 'continue', taskId: id, status: 'open' })
    expect(card.text).toContain('瀏覽器測了 3 次')
    expect(qa().length).toBe(3)
    // 局長給提示繼續：帶著最後一次的回報和提示再修一次、再測
    await dev.resume('p1', id, '看按鈕的 click')
    expect(full.some(p => p.includes('還是不行') && p.includes('看按鈕的 click') && p.includes('後端工程師'))).toBe(true)
    expect(qa().length).toBe(4)
    await dev.qaResult('p1', id, true)
    expect(flow().stage).toBe('pr')
    expect(flow().dev!.tasks.find(t => t.id === id)).toMatchObject({ status: 'done', role: 'qa' })
    await expect(dev.qaResult('p1', id, true)).rejects.toThrow('不是現在要測的')
  }, 30000)
  it('測試員寫的步驟要通過檢查（會交給別人照著跑指令）', () => {
    const plan = (o: object) => parsePlan('說明\n' + JSON.stringify({ start: [{ dir: 'web', script: 'dev', port: 5173 }], url: 'http://localhost:5173/', steps: [{ do: '按', expect: '看到' }], ...o }), 'abc')
    expect(plan({})).toMatchObject({ start: [{ dir: 'web', script: 'dev', port: 5173 }], sha: 'abc' })
    expect(plan({ start: [{ dir: './web/', script: 'dev' }] })).toMatchObject({ start: [{ dir: 'web', script: 'dev' }] })
    const noPort = plan({ start: [{ dir: 'server', script: 'db:seed', port: null }, { dir: 'web', script: 'dev', port: 5173 }] }) as QaPlan
    expect(noPort.start).toEqual([{ dir: 'server', script: 'db:seed' }, { dir: 'web', script: 'dev', port: 5173 }]) // port: null 當成沒寫
    expect(plan({ start: [{ dir: 'web', script: 'dev', port: 80 }] })).toContain('port 不合格式')
    expect(plan({ start: [{ dir: 'web', script: 'dev', port: '5173' }] })).toContain('port 不合格式')
    expect(plan({ start: [{ dir: '../x', script: 'dev' }] })).toContain('資料夾不合格式')
    expect(plan({ start: [{ dir: '/etc', script: 'dev' }] })).toContain('資料夾不合格式')
    expect(plan({ start: [{ dir: '.git', script: 'dev' }] })).toContain('資料夾不合格式')
    expect(plan({ start: [{ dir: 'web', script: 'dev; rm -rf ~' }] })).toContain('script 名稱不合格式')
    expect(plan({ start: [] })).toContain('1～4')
    expect(plan({ url: 'https://evil.example.com/' })).toContain('只能是本機')
    expect(plan({ url: 'http://localhost:5173@evil.com/' })).toContain('只能是本機')
    expect(plan({ steps: [{ do: '按' }] })).toContain('應該看到什麼')
    expect(parsePlan('沒有 JSON', 'abc')).toContain('沒有寫出')
    expect(qaPassed('通過')).toBe(true); expect(qaPassed('全部通過，畫面正常')).toBe(true)
    expect(qaPassed('沒過：第 2 步')).toBe(false); expect(qaPassed('通過了一半，第 3 步失敗')).toBe(false)
  })
})

describe('設計稿有 A／B 兩版等局長選（#14）', () => {
  it('同意設計的卡片列出要選的題目；直接同意＝照設計師推薦，前端不用再問', async () => {
    const { dev, flow, full } = office({ ui: true, choices: true })
    await dev.start('p1')
    await dev.approveSlices('p1')
    const card = flow().cards.find(c => c.action === 'design')!
    expect(card.text).toContain('有 1 題要你選版本')
    expect(card.text).toContain('1. 過期怎麼標：A 是整列紅底')
    expect(card.text).toContain('直接按「同意設計」＝全部照設計師推薦')
    expect(flow().dev!.designChoices).toHaveLength(1)
    await dev.approveDesign('p1', card.taskId!)
    expect(full.some(p => p.includes('前端') && p.includes('照設計師推薦的版本做'))).toBe(true)
  }, 30000)
  it('沒有要選的版本：卡片照舊，前端也不會多那句', async () => {
    const { dev, flow, full } = office({ ui: true })
    await dev.start('p1')
    await dev.approveSlices('p1')
    expect(flow().cards.find(c => c.action === 'design')!.text).not.toContain('要你選版本')
    expect(flow().dev!.designChoices).toBeUndefined()
    expect(full.some(p => p.includes('照設計師推薦的版本做'))).toBe(false)
  }, 30000)
})

describe('開工前審規格、小專案不分資料庫、卡住自動繼續（2026-12-28）', () => {
  it('規格審查有意見：資料庫、後端照意見改一次規格，假設記下來給局長在 PR 確認', async () => {
    const { dev, flow, full } = office({ one: true, specReview: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    const fixes = full.filter(p => p.includes('規格審查員看過你們寫的'))
    expect(fixes.length).toBe(1) // 只改一次，不會一直來回
    expect(fixes[0]).toContain('1. 空清單要顯示什麼沒寫'); expect(fixes[0]).toContain('假設 1：日期一律用台北時間')
    expect(flow().dev!.specNotes).toEqual(['日期一律用台北時間'])
    expect(flow().stage).toBe('pr')
  }, 30000)
  it('規格審查沒意見：不用改，直接開工', async () => {
    const { dev, flow, full } = office({ one: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    expect(full.some(p => p.includes('規格審查員看過'))).toBe(false)
    expect(flow().dev!.specNotes).toBeUndefined()
  }, 30000)
  it('沒有資料庫角色的小專案：後端自己訂規格，資料存取放 server/', async () => {
    const { dev, full } = office({ one: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    const spec = full.find(p => p.includes('請寫 docs/spec.md'))!
    expect(spec).toContain('你是「工作科」的後端工程師'); expect(spec).toContain('資料存取也在這裡，不另外開 db/')
  }, 30000)
  it('時間用完：前 2 次自動接著做，不開卡片；第 3 次才問局長', async () => {
    const a = office({ one: true, limit: { role: 'be', times: 2 } })
    await a.dev.start('p1'); await a.dev.approveSlices('p1')
    for (let i = 0; i < 100 && a.flow().stage !== 'pr'; i++) await sleep(20)
    expect(a.flow().cards.some(c => c.action === 'continue')).toBe(false)
    expect(a.flow().stage).toBe('pr')
    expect(a.full.some(p => p.includes('接著把剩下的做完'))).toBe(true)
    // 交接單：下一輪看得到前面每一輪的結果；做完之後就清掉，不會一直帶著
    const be = a.full.filter(p => p.includes('後端工程師') && p.includes('交接單'))
    expect(be).toHaveLength(2)
    expect(be[0]).toContain('第 1 次的結果'); expect(be[0]).not.toContain('第 2 次的結果')
    expect(be[1]).toContain('第 1 次的結果'); expect(be[1]).toContain('第 2 次的結果')
    expect(a.flow().dev!.tasks.some(t => t.handoff)).toBe(false)
    const b = office({ one: true, limit: { role: 'be', times: 3 } })
    await b.dev.start('p1'); await b.dev.approveSlices('p1')
    for (let i = 0; i < 100 && !b.flow().cards.some(c => c.action === 'continue'); i++) await sleep(20)
    expect(b.flow().cards.filter(c => c.action === 'continue').length).toBe(1)
  }, 30000)
})

describe('工程師不要把時間用在重複測試（2027-01-02）', () => {
  it.each(['這次要做的', '現在自我檢查'])('時間不夠先交：不算做完，帶著還剩什麼接著做（%s）', async step => {
    const o = office({ one: true, unfinished: step })
    await o.dev.start('p1'); await o.dev.approveSlices('p1')
    for (let i = 0; i < 100 && o.flow().stage !== 'pr'; i++) await sleep(20)
    expect(o.flow().stage).toBe('pr')
    const again = o.full.filter(p => p.includes(step) && p.includes('後端工程師') && p.includes('他說還剩：還沒寫匯出'))
    expect(again).toHaveLength(1)
    expect(o.flow().dev!.tasks.find(t => t.role === 'be')!.autoResumes).toBe(1)
  }, 30000)
  it('工程師知道幾點會被結束；自我檢查只跑改到的測試，全套由後端跑', async () => {
    const { dev, full } = office({ one: true })
    await dev.start('p1'); await dev.approveSlices('p1')
    const check = full.find(p => p.includes('現在自我檢查'))!
    expect(check).toMatch(/現在 \d\d:\d\d，到 \d\d:\d\d 會被強制結束/)
    expect(check).toContain('全套由後端跑'); expect(check).not.toContain('npm test --prefix server 都要過')
  }, 30000)
})

describe('只能改自己的資料夾、不能把測試改鬆：後端擋（2026-12-31）', () => {
  const T = (n: number) => Array.from({ length: n }, (_, i) => `it("t${i}", () => { expect(${i}).toBe(${i}) })\n`).join('')
  it('改到別人的資料夾：還原、不會 commit 進去，而且會告訴他', async () => {
    const { dev, flow, ws, full } = office({ ui: true, extra: (dir, who) => { if (who === 'fe') { mkdirSync(join(dir, 'server'), { recursive: true }); writeFileSync(join(dir, 'server/hack.js'), 'x') } } })
    await dev.start('p1'); await dev.approveSlices('p1'); await dev.approveDesign('p1', flow().cards.find(c => c.action === 'design')!.taskId!)
    for (let i = 0; i < 400 && taskDone(flow(), 'fe') !== 'done'; i++) await sleep(20)
    expect(taskDone(flow(), 'fe')).toBe('done')
    const log = execFileSync('git', ['-C', ws.mainOf('o/r'), 'log', '--all', '--name-only', '--format='], { encoding: 'utf8' })
    expect(log).toContain('web/f'); expect(log).not.toContain('hack.js')
    expect(full.some(p => p.includes('後端已經還原（server/hack.js）'))).toBe(true)
  }, 40000)
  it('第二個小功能把測試刪掉：退回；補回來才過', async () => {
    let cut = false
    const o = office({ extra: (dir, who, prompt) => {
      if (who !== 'be') return
      if (prompt.includes('你的工作：月報 API')) cut = true
      if (prompt.includes('你把測試改鬆了')) cut = false
      writeFileSync(join(dir, 'server/a.test.js'), T(cut ? 1 : 3))
    } })
    await o.dev.start('p1'); await o.dev.approveSlices('p1'); await o.dev.approveDesign('p1', o.flow().cards.find(c => c.action === 'design')!.taskId!)
    const qa = o.flow().cards.find(c => c.action === 'qa')
    if (qa) await o.dev.qaResult('p1', qa.taskId!, true, '通過') // 第一個小功能測過，才會做第二個
    for (let i = 0; i < 600 && !o.full.some(p => p.includes('測試從 3 個變 1 個')); i++) await sleep(20)
    expect(o.full.some(p => p.includes('你把測試改鬆了：測試從 3 個變 1 個'))).toBe(true)
    const merged = () => { try { return execFileSync('git', ['-C', o.ws.mainOf('o/r'), 'show', `${o.flow().dev!.branch}:server/a.test.js`], { encoding: 'utf8' }) } catch { return '' } }
    for (let i = 0; i < 600 && o.verified.filter(x => x === 'spec:server').length < 2; i++) await sleep(20)
    expect(o.verified.filter(x => x === 'spec:server').length).toBeGreaterThanOrEqual(2) // 補回來之後過關、合進去了
    expect(merged()).toBe(T(3))
  }, 60000)
  it('一直不補：問局長；沒說可以就還是擋，說「可以改測試」才放行', async () => {
    const o = office({ one: true, extra: (dir, who) => { if (who === 'be') writeFileSync(join(dir, 'server/a.test.js'), T(1)) } })
    const seed = mkdtempSync(join(tmpdir(), 'office-seed-')) // main 上本來就有 3 個測試
    const g = (...a: string[]) => execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a])
    execFileSync('git', ['clone', '-q', o.remote, seed]); mkdirSync(join(seed, 'server')); writeFileSync(join(seed, 'server/a.test.js'), T(3)); g('add', '-A'); g('commit', '-qm', 'tests'); g('push', '-q', 'origin', 'main')
    const card = () => o.flow().cards.filter(c => c.action === 'continue')
    await o.dev.start('p1'); await o.dev.approveSlices('p1')
    for (let i = 0; i < 600 && !card().length; i++) await sleep(20)
    expect(card()[0].text).toContain('測試從 3 個變 1 個'); expect(card()[0].text).toContain('可以改測試')
    await o.dev.resume('p1', card()[0].taskId!, '')
    for (let i = 0; i < 600 && card().length < 2; i++) await sleep(20)
    expect(card()).toHaveLength(2)
    await o.dev.resume('p1', card()[0].taskId!, '可以改測試，舊功能拿掉了')
    for (let i = 0; i < 600 && taskDone(o.flow(), 'be') !== 'done'; i++) await sleep(20)
    expect(taskDone(o.flow(), 'be')).toBe('done')
  }, 60000)
})
const taskDone = (f: Flow, role: string) => f.dev?.tasks.find(t => t.role === role)?.status

describe('小功能不限 8 個：切法卡片附預估，局長可以先做前幾個（2026-12-28）', () => {
  const raw = (title: string, roles: string[], blockedBy: unknown[] = []) => ({ title, accept: ['看得到'], blockedBy, tasks: roles.map(role => ({ role, title: title + role })) })
  it('預估幾個小功能、幾次瀏覽器測試；超過 3 個才提示可以分批', () => {
    const a = normalizeSlices([raw('甲', ['be', 'fe']), raw('乙', ['be'])], true)
    expect(sliceEstimate(a.slices, a.tasks)).toBe('預估：共 2 個小功能，其中 1 個有畫面，要做 1 次瀏覽器測試。')
    const b = normalizeSlices(['一', '二', '三', '四'].map(t => raw(t, ['be'])), false)
    expect(sliceEstimate(b.slices, b.tasks)).toContain('都沒有畫面'); expect(sliceEstimate(b.slices, b.tasks)).toContain('先做前 3 個')
  })
  it('「先做前 N 個」：只留前 N 個和它們的工作，剩下的記起來；留下的沒畫面就不用設計', () => {
    const { slices, tasks } = normalizeSlices([raw('甲', ['be']), raw('乙', ['be', 'fe'], [1]), raw('丙', ['fe'], [2])], true)
    const k = keepFirst(slices, tasks, 1)
    expect(k.slices.map(x => x.title)).toEqual(['甲'])
    expect(k.later).toEqual(['乙', '丙'])
    expect(k.tasks.map(t => t.role)).toEqual(['be'])
    expect(keepFirst(slices, tasks, 2).tasks.some(t => t.role === 'design')).toBe(true)
    expect(keepFirst(slices, tasks, 9).later).toEqual([])
    expect(() => keepFirst(slices, tasks, 0)).toThrow('正整數')
  })
  it('看得懂局長的回覆', () => {
    expect(firstN('先做前 3 個')).toBe(3); expect(firstN('好，先做前5個就好')).toBe(5); expect(firstN('第 3 個再切細')).toBeNull()
  })
  it('整段：回「先做前 1 個」只做第 1 個，PR 說明列出之後再做的', async () => {
    const { dev, flow } = office()
    await dev.start('p1')
    expect(flow().cards.find(c => c.action === 'slices')!.text).toContain('預估：共 3 個小功能')
    await dev.keepSlices('p1', 1)
    expect(flow().dev!.slices!.map(x => x.title)).toEqual(['記一筆'])
    expect(flow().dev!.later).toEqual(['月報', '匯出'])
  }, 30000)
})

describe('設計規範：前端不能寫死樣式（2026-12-28）', () => {
  it('掃 web/ 裡寫死的顏色；tokens 檔、script、註解、測試、node_modules 不算', () => {
    const d = mkdtempSync(join(tmpdir(), 'office-drift-'))
    const put = (p: string, t: string) => { mkdirSync(join(d, p, '..'), { recursive: true }); writeFileSync(join(d, p), t) }
    put('web/src/styles/tokens.css', ':root { --c-primary: #3355ff; }')
    put('web/src/App.vue', '<template><div style="color: var(--c-text)"/></template><script>const x = "#abcdef"</script><style>.a { color: #ff0000; background: rgba(0, 0, 0, .5) } /* #123456 */</style>')
    put('web/src/ok.css', '.b { color: var(--c-primary) }')
    put('web/src/App.test.tsx', 'expect("#fff")')
    put('web/node_modules/x/a.css', '.c { color: #000 }')
    put('web/index.html', '<meta name="viewport" content="width=device-width">')
    expect(styleDrift(d)).toEqual(['web/src/App.vue：#ff0000、rgba(0, 0, 0, .5)'])
    put('web/src/wide.css', '.p { width: 960px; max-width: 1200px; min-width: 300px } .q { min-width: 500px }')
    put('web/index.html', '<title>x</title>')
    expect(styleDrift(d)).toEqual(['web/src/App.vue：#ff0000、rgba(0, 0, 0, .5)', 'web/src/wide.css：寫死寬度 width: 960px、寫死寬度 min-width: 500px', 'web/index.html：沒有 viewport meta，手機會縮成桌機版'])
    expect(styleDrift(join(d, 'nope'))).toEqual([])
  })
  it('impeccable 抓 AI 味：同檔同一種只列一次、路徑相對專案；沒有 web/ 或沒裝就略過', () => {
    const d = mkdtempSync(join(tmpdir(), 'office-slop-'))
    mkdirSync(join(d, 'web', 'node_modules', 'x'), { recursive: true })
    const ugly = '<style>h1{background:linear-gradient(90deg,#a855f7,#ec4899);-webkit-background-clip:text;color:transparent}</style><h1>Hi</h1>'
    writeFileSync(join(d, 'web', 'index.html'), ugly)
    writeFileSync(join(d, 'web', 'node_modules', 'x', 'a.html'), ugly)
    const found = slopCheck(d)
    expect(found.filter(x => x.includes('Gradient text'))).toHaveLength(1)
    expect(found.every(x => x.startsWith('web/index.html'))).toBe(true)
    expect(slopCheck(join(d, 'nope'))).toEqual([])
    expect(slopCheck(d, join(d, 'no-cli.js'))).toEqual([])
  })
})

describe('SA 從局長勾過的 skill 指派（2026-12-28）', () => {
  it('只留角色勾過的；切法卡片列出來；工程師和設計師的提示詞明講要載入哪幾個', async () => {
    const { dev, flow, full } = office({ skills: true })
    await dev.start('p1')
    const t = flow().dev!.tasks
    expect(t.find(x => x.role === 'fe')!.skills).toEqual(['vue']) // office:vue 認得、bogus 丟掉
    expect(t.find(x => x.role === 'be')!.skills).toBeUndefined() // 後端沒勾 vue
    expect(flow().dev!.skills).toEqual({ design: ['frontend-design'] }) // 測試員沒勾任何 skill
    expect(flow().cards.at(-1)!.text).toContain('指派的 skill：前端 vue；設計 frontend-design')
    await dev.approveSlices('p1')
    await sleep(300)
    expect(full.some(p => p.includes('UI/UX 設計師') && p.includes('這次指派給你的 skill：office:frontend-design'))).toBe(true)
  })
  it('沒勾任何 skill：SA 提示詞不提 skill，任務也沒有', async () => {
    const { dev, flow } = office()
    await dev.start('p1')
    expect(flow().dev!.tasks.every(x => !x.skills)).toBe(true)
    expect(flow().dev!.skills).toBeUndefined()
    expect(flow().cards.at(-1)!.text).not.toContain('指派的 skill')
  })
})
