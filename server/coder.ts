// 寫程式的 AI（第 2 階段）：在角色自己的 worktree 裡跑 Claude Code，關在兩層沙盒裡
//   1. Claude Code 的 --restricted：不讀使用者自己的設定／CLAUDE.md／MCP，檔案工具只能動工作資料夾
//   2. Bash 指令只開白名單（npm 安裝／測試／build、唯讀的 git），而且跑在作業系統沙盒裡：
//      只能寫工作資料夾、網路只通 npm registry、讀不到帳號憑證和這個 app 的 data/（API key 在那）
//   commit、merge、push、開 PR 都由後端自己做，AI 碰不到
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { Config } from './config.ts'
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { claudeStreamDone, lastStreamResult, run } from './run.ts'
import { skillPlugin } from './skills.ts'
import { claudePartial, claudeUse, report } from './usage.ts'

export const LIMITS = { minutes: 15, turns: 50 }

/** AI 可以用的 Bash 指令（Claude Code 的權限規則語法） */
export const BASH_ALLOW = [
  'npm install', 'npm install:*', 'npm ci', 'npm test', 'npm test:*', 'npm run test', 'npm run test:*', 'npm run build', 'npm run build:*',
  'npm run lint', 'npm run lint:*', 'npx vitest:*', 'npx tsc:*',
  'git status', 'git status:*', 'git diff', 'git diff:*', 'git log', 'git log:*',
  'date', // 看現在幾點（只有不帶參數的）：工程師要知道離時間上限還有多久
  'git rm:*', // 刪檔只能用 git rm（rm 被擋）：只動得到自己的 worktree，後端 commit 前看得到
].map(c => `Bash(${c})`)

/** Godot 的測試指令：這個 app 可能裝在沙盒讀不到的地方（~/.claude），所以每次複製一份到暫存資料夾 */
export function godotScript(to = join(tmpdir(), 'office-godot')): string {
  mkdirSync(to, { recursive: true })
  const file = join(to, 'godot-test.sh')
  copyFileSync(join(import.meta.dirname, 'godot-test.sh'), file)
  return file
}
export const godotCommand = () => `sh ${join(tmpdir(), 'office-godot', 'godot-test.sh')}`

/** 工程師用的無頭瀏覽器（browser.mjs）：跟 Godot 一樣複製到暫存資料夾，連同 playwright-core；資料夾名稱帶版本，升級就換新的一份 */
const PLAYWRIGHT = join(import.meta.dirname, '..', 'node_modules', 'playwright-core')
const browserDir = () => {
  let v = 'none'
  try { v = JSON.parse(readFileSync(join(PLAYWRIGHT, 'package.json'), 'utf8')).version } catch { /* 還沒 npm install */ }
  return join(tmpdir(), `office-browser-${v}`)
}
export function browserScript(to = browserDir()): string {
  const lib = join(to, 'node_modules', 'playwright-core')
  mkdirSync(join(to, 'node_modules'), { recursive: true })
  if (!existsSync(lib) && existsSync(PLAYWRIGHT)) { // 先複製到旁邊再改名：同時有兩個人開工，也不會用到複製一半的
    const part = mkdtempSync(join(to, 'part-'))
    cpSync(PLAYWRIGHT, join(part, 'p'), { recursive: true })
    try { renameSync(join(part, 'p'), lib) } catch (e) { if (!existsSync(lib)) throw e }
    rmSync(part, { recursive: true, force: true })
  }
  const file = join(to, 'browser.mjs')
  copyFileSync(join(import.meta.dirname, 'browser.mjs'), file)
  return file
}
export const browserCommand = () => `node ${join(browserDir(), 'browser.mjs')}`

/** 沙盒裡的指令讀不到的地方：帳號憑證、AI 登入、這個 app 的私人資料 */
export function denyRead(dataDir: string): string[] {
  const h = homedir()
  return [
    ...['.ssh', '.aws', '.gnupg', '.config/gh', '.npmrc', '.netrc', '.git-credentials', '.claude', '.claude.json', '.codex', '.gemini', '.docker', '.kube', 'Library/Keychains']
      .map(p => join(h, p)),
    join(dataDir, 'config.json'), join(dataDir, 'db.json'), join(dataDir, 'users'),
  ]
}

export function sandboxSettings(dataDir: string) {
  return {
    sandbox: {
      enabled: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false,
      network: { allowedDomains: ['registry.npmjs.org'] },
      filesystem: { denyRead: denyRead(resolve(dataDir)) },
    },
  }
}

/** Claude Code 的參數（純函式，方便測試有沒有漏掉沙盒） */
export function claudeArgs(dataDir: string, turns = LIMITS.turns, skillArgs: string[] = []) {
  // 不開 --safe-mode（2026-12-28）：要能用局長本機的 skill。--restricted 已經不讀使用者、專案的設定和 CLAUDE.md、專案裡的 skill，
  // --strict-mcp-config 不接 MCP；skill 只有 skills.ts 包好、用 --plugin-dir 交進來的那幾個
  const skill = skillArgs.length ? ['Skill'] : []
  return [
    '-p', '--restricted', '--strict-mcp-config', '--no-session-persistence', ...skillArgs,
    '--settings', JSON.stringify(sandboxSettings(dataDir)),
    '--tools', ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash', ...skill].join(','),
    '--allowedTools', 'Read', 'Edit', 'Write', 'Glob', 'Grep', ...skill, ...BASH_ALLOW, `Bash(${godotCommand()}:*)`, `Bash(${browserCommand()}:*)`,
    '--disallowedTools', 'WebFetch', 'WebSearch', 'Bash(git push:*)', 'Bash(git commit:*)', 'Bash(git merge:*)', 'Bash(curl:*)', 'Bash(rm:*)',
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--max-turns', String(turns), '--output-format', 'stream-json', '--verbose',
  ]
}

export interface CodeResult {
  ok: boolean; text: string; turns: number
  /** 跑太久（超過 15 分鐘）或步數用完：要到交流區問局長要不要繼續 */
  limit?: 'time' | 'turns'
  error?: string
  /** 沒做完時的交接單：這一輪改了哪些檔、跑過什麼、結果如何，給下一輪接著做 */
  handoff?: string
}

const SLOW = /\b(npm (run )?test|npm run (build|lint)|npx (vitest|tsc))\b|browser\.mjs|godot-test\.sh/
/** 從過程紀錄整理交接單：逾時被砍的人沒辦法自己寫。只列事實，測試之後又改過檔案也要寫出來 */
export function handoffOf(out: string, dir: string): string {
  type Block = { type?: string; id?: string; name?: string; text?: string; input?: { command?: string; file_path?: string }; tool_use_id?: string; content?: unknown }
  const edits: string[] = [], runs: { id: string; cmd: string; result: string; at: number }[] = []
  let said = ''
  for (const line of out.split('\n')) {
    let blocks: Block[]
    try { const c = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content; if (!Array.isArray(c)) continue; blocks = c } catch { continue /* 半行 */ }
    for (const b of blocks) {
      if (b.type === 'text' && b.text?.trim()) said = b.text.trim()
      else if (b.type === 'tool_use' && (b.name === 'Edit' || b.name === 'Write') && b.input?.file_path) edits.push(b.input.file_path.replace(dir + '/', ''))
      else if (b.type === 'tool_use' && b.name === 'Bash' && b.id && SLOW.test(b.input?.command || '')) runs.push({ id: b.id, cmd: b.input!.command!.replaceAll(dir + '/', '').replace(/\S+\/(browser\.mjs|godot-test\.sh)/, '$1').slice(0, 160), result: '', at: edits.length })
      else if (b.type === 'tool_result') {
        const r = runs.find(x => x.id === b.tool_use_id); if (!r) continue
        const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map(x => (x as Block).text || '').join('\n') : ''
        const lines = text.split('\n').map(x => x.trim()).filter(Boolean)
        const key = lines.filter(x => /^(Tests?|Test Files)\s|^(#|ℹ) (tests|pass|fail) |FAIL|AssertionError|built in|[Ee]rror/.test(x))
        r.result = (key.length ? key.slice(0, 5) : lines.slice(-2)).join('；').replaceAll(dir + '/', '').slice(0, 300) || '沒有輸出'
      }
    }
  }
  if (!edits.length && !runs.length) return ''
  const list = (a: string[]) => { const u = [...new Set(a)]; return u.slice(0, 15).join('、') + (u.length > 15 ? ` 等 ${u.length} 個` : '') }
  return [
    `改過的檔案：${edits.length ? list(edits) : '這一輪沒有改'}`,
    ...runs.slice(-10).map(r => { const after = edits.slice(r.at); return `跑過：${r.cmd} → ${r.result || '沒跑完就被中斷'}${after.length ? `（之後又改過 ${list(after)}）` : '（之後沒再改檔案）'}` }),
    ...(said ? [`最後說的：${said.slice(0, 400)}`] : []),
  ].join('\n')
}

/** 在 dir（某個角色的 worktree）裡讓 AI 做一件事 */
export async function code(cfg: Config, dataDir: string, dir: string, prompt: string, lim = LIMITS, skills: string[] = []): Promise<CodeResult> {
  if (cfg.ai?.provider !== 'claude-code') return { ok: false, text: '', turns: 0, error: '寫程式目前只支援 Claude Code（訂閱）。到 1F 服務大廳把 AI 換成 Claude Code。' }
  // 每次執行的過程都寫進 data/logs/ai/：卡住或逾時的時候，才看得到 AI 做到哪一步、哪個指令跑最久
  const logDir = join(dataDir, 'logs', 'ai'), log = join(logDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${basename(dir)}.log`)
  const t0 = Date.now()
  let pending = ''
  try { mkdirSync(logDir, { recursive: true }) } catch { /* 寫不了紀錄不影響工作 */ }
  const note = (s: string) => { try { appendFileSync(log, s) } catch { /* 同上 */ } }
  // npm 的快取放暫存資料夾（沙盒裡寫不進 ~/.npm）
  godotScript()
  try { browserScript() } catch (e) { note(`瀏覽器工具沒準備好：${(e as Error).message}\n`) } // 沒有瀏覽器還是能寫程式
  const plug = skillPlugin(skills)
  const r = await run('claude', claudeArgs(dataDir, lim.turns, plug.args), {
    timeout: lim.minutes * 60e3, cwd: dir, input: prompt, doneWhen: claudeStreamDone,
    onData: d => { // 一行一個事件，前面加上第幾秒，分段收到的半行先留著
      pending += d
      const lines = pending.split('\n'); pending = lines.pop() || ''
      for (const l of lines) if (l) note(`${((Date.now() - t0) / 1000).toFixed(0)}s\t${l}\n`)
    },
    env: { npm_config_cache: join(tmpdir(), 'office-npm-cache') },
  })
  plug.cleanup()
  note(`${pending}${pending ? '\n' : ''}${((Date.now() - t0) / 1000).toFixed(0)}s\t結束：${r.killed ? '逾時被砍' : r.ok ? '完成' : '出錯'}\n`)
  const last = lastStreamResult(r.out)
  report({ ...(last ? claudeUse(last) : claudePartial(r.out)), ok: !r.killed && !!last && !last.is_error, secs: Math.round((Date.now() - t0) / 1000) })
  if (r.killed) return { ok: false, text: '', turns: 0, limit: 'time', handoff: handoffOf(r.out, dir) }
  const j = last as { result?: string; subtype?: string; num_turns?: number; is_error?: boolean } | null
  if (!j) return { ok: false, text: '', turns: 0, error: 'Claude Code 沒有回應：' + (r.err || r.out).trim().slice(-300) }
  if (j.subtype === 'error_max_turns') return { ok: false, text: j.result || '', turns: j.num_turns || lim.turns, limit: 'turns', handoff: handoffOf(r.out, dir) }
  return { ok: !j.is_error, text: (j.result || '').trim(), turns: j.num_turns || 0, error: j.is_error ? (j.result || '出錯了').slice(0, 300) : undefined }
}
