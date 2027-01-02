import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BASH_ALLOW, browserCommand, browserScript, claudeArgs, handoffOf, sandboxSettings } from './coder.ts'
import { createWorkspace } from './workspace.ts'

describe('寫程式的 AI 沙盒', () => {
  const args = claudeArgs('/x/data')
  it('一定開 restricted、不讀使用者設定和 MCP、不會跳權限詢問', () => {
    for (const f of ['--restricted', '--strict-mcp-config', '--no-session-persistence']) expect(args).toContain(f)
    expect(args[args.indexOf('--tools') + 1]).not.toContain('Skill') // 沒指派 skill 就沒有 Skill 工具
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk')
    expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none')
    expect(args).not.toContain('--dangerously-skip-permissions')
    expect(args[args.indexOf('--max-turns') + 1]).toBe('50')
  })
  it('Bash 只開白名單：不能 push／commit／curl／rm', () => {
    expect(BASH_ALLOW.every(x => /^Bash\((npm|npx|date\)$|git (status|diff|log|rm))/.test(x))).toBe(true) // date 只能不帶參數
    expect(BASH_ALLOW.join()).not.toMatch(/push|commit|merge|curl|\(rm/) // 只有 git rm，沒有 rm
  })
  it('作業系統沙盒：只通 npm registry、讀不到憑證和 API key', () => {
    const s = sandboxSettings('/x/data').sandbox
    expect(s.enabled).toBe(true); expect(s.allowUnsandboxedCommands).toBe(false)
    expect(s.network.allowedDomains).toEqual(['registry.npmjs.org'])
    expect(s.filesystem.denyRead).toEqual(expect.arrayContaining(['/x/data/config.json', '/x/data/users', join(homedir(), '.ssh'), join(homedir(), '.config/gh')]))
    expect(JSON.parse(args[args.indexOf('--settings') + 1])).toEqual(sandboxSettings('/x/data'))
  })
})

describe('逾時的交接單', () => {
  const use = (id: string, name: string, input: object) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
  const got = (id: string, content: unknown) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } })
  it('列出改過的檔案、測試結果；測試之後又改過、沒跑完的都寫清楚', () => {
    const h = handoffOf([
      use('1', 'Edit', { file_path: '/w/fe/game/a.js' }), use('2', 'Bash', { command: 'npm test --prefix game' }), got('2', 'RUN\n      Tests  12 passed (12)\n   Duration 3s'),
      use('3', 'Write', { file_path: '/w/fe/game/b.js' }), use('4', 'Bash', { command: 'npx vitest run b' }), got('4', [{ type: 'text', text: ' FAIL  tests/b.test.js > 會倒下' }]),
      use('5', 'Bash', { command: 'git status' }), use('6', 'Bash', { command: 'node /t/browser.mjs game/dist s.mjs' }), '{"type":"assistant","mess',
    ].join('\n'), '/w/fe').split('\n')
    expect(h).toEqual([
      '改過的檔案：game/a.js、game/b.js',
      '跑過：npm test --prefix game → Tests  12 passed (12)（之後又改過 game/b.js）',
      '跑過：npx vitest run b → FAIL  tests/b.test.js > 會倒下（之後沒再改檔案）',
      '跑過：node browser.mjs game/dist s.mjs → 沒跑完就被中斷（之後沒再改檔案）',
    ])
  })
  it('什麼都沒做就不用交接', () => expect(handoffOf('', '/w')).toBe(''))
})

describe('工程師的無頭瀏覽器（2026-12-31）', () => {
  it('只放行這一支指令，沙盒沒有因此放寬', () => {
    const args = claudeArgs('/x/data')
    expect(args).toContain(`Bash(${browserCommand()}:*)`)
    expect(args).not.toContain('Bash(node:*)')
    expect(sandboxSettings('/x/data').sandbox.network).toEqual({ allowedDomains: ['registry.npmjs.org'] }) // 沒開本機連接埠，連不到這個 app 的後台
  })
  it('複製出去的那份自己就能跑；參數不對會說清楚', () => {
    const d = mkdtempSync(join(tmpdir(), 'office-br-')), file = browserScript(join(d, 'b'))
    browserScript(join(d, 'b')) // 再準備一次不會壞
    const go = (...a: string[]) => spawnSync(process.execPath, [file, ...a], { encoding: 'utf8', cwd: d, env: { ...process.env, OFFICE_BROWSERS: join(d, 'none') } })
    expect(go().stderr).toContain('用法')
    expect(go(d, 'x.mjs').stderr).toContain('沒有 index.html')
    writeFileSync(join(d, 'index.html'), 'hi'); writeFileSync(join(d, 's.mjs'), 'export default () => {}')
    expect(go(d, 's.mjs', '10x10').stderr).toContain('大小不合格式')
    const r = go(d, 's.mjs'); expect(r.status).toBe(3); expect(r.stderr).toContain('沒有無頭瀏覽器')
  })
})

describe('工作資料夾（本機 git，不連 GitHub）', () => {
  it('整合分支 → 角色 worktree → commit 用機器人身分 → 串接 merge', async () => {
    const d = mkdtempSync(join(tmpdir(), 'office-ws-'))
    // 假的「遠端」：一個 bare repo，裡面有 main
    const remote = join(d, 'remote.git'), seed = join(d, 'seed')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
    execFileSync('git', ['clone', '-q', remote, seed]); writeFileSync(join(seed, 'README.md'), 'hi')
    execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'init', '--allow-empty'])
    execFileSync('git', ['-C', seed, 'add', '-A']); execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'readme'])
    execFileSync('git', ['-C', seed, 'push', '-q', 'origin', 'main'])
    const ws = createWorkspace(join(d, 'data'))
    // clone 用 gh；測試裡直接先 clone 好
    execFileSync('git', ['clone', '-q', remote, ws.mainOf('o/r')])
    await ws.ensure('o/r', 'feat/office-1')
    const db = await ws.worktree('o/r', 'db', 'feat/office-1'), be = await ws.worktree('o/r', 'be', 'feat/office-1')
    writeFileSync(join(db, 'schema.sql'), 'create table t(id int);')
    expect(await ws.commit(db, '工作', '資料庫', '資料表')).toBeTruthy()
    expect(await ws.commit(db, '工作', '資料庫', '沒改東西')).toBeNull()
    const author = execFileSync('git', ['-C', db, 'log', '-1', '--format=%an <%ae>'], { encoding: 'utf8' }).trim()
    expect(author).toBe('工作科 資料庫 <office-ai@users.noreply.localhost>')
    expect(await ws.changed(db)).toEqual(['schema.sql'])
    // 後端串接資料庫的分支
    expect(await ws.merge(be, '工作', '後端', 'feat/db')).toEqual({ ok: true })
    expect(existsSync(join(be, 'schema.sql'))).toBe(true)
    // 衝突：兩邊改同一行 → 放棄 merge、回報檔案
    writeFileSync(join(db, 'README.md'), 'db'); await ws.commit(db, '工作', '資料庫', 'x')
    writeFileSync(join(be, 'README.md'), 'be'); await ws.commit(be, '工作', '後端', 'y')
    const m = await ws.merge(be, '工作', '後端', 'feat/db')
    expect(m.ok).toBe(false); if (!m.ok) expect(m.conflicts).toEqual(['README.md'])
    expect(readFileSync(join(be, 'README.md'), 'utf8')).toBe('be') // merge 已放棄，沒留下衝突標記
  })
})

describe('指派的 skill 才交給 agent（2026-12-28）', () => {
  it('有指派：多 --plugin-dir、--add-dir 和 Skill 工具；沙盒和 restricted 照舊', () => {
    const a = claudeArgs('/x/data', 50, ['--plugin-dir', '/t/p', '--add-dir', '/s/vue'])
    expect(a.slice(a.indexOf('--plugin-dir'), a.indexOf('--plugin-dir') + 4)).toEqual(['--plugin-dir', '/t/p', '--add-dir', '/s/vue'])
    expect(a[a.indexOf('--tools') + 1]).toBe('Read,Edit,Write,Glob,Grep,Bash,Skill')
    expect(a).toContain('Skill'); expect(a).toContain('--restricted'); expect(a).toContain('--strict-mcp-config')
  })
})
