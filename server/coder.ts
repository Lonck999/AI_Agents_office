// 寫程式的 AI（第 2 階段）：在角色自己的 worktree 裡跑 Claude Code，關在兩層沙盒裡
//   1. Claude Code 的 --restricted：不讀使用者自己的設定／CLAUDE.md／MCP，檔案工具只能動工作資料夾
//   2. Bash 指令只開白名單（npm 安裝／測試／build、唯讀的 git），而且跑在作業系統沙盒裡：
//      只能寫工作資料夾、網路只通 npm registry、讀不到帳號憑證和這個 app 的 data/（API key 在那）
//   commit、merge、push、開 PR 都由後端自己做，AI 碰不到
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Config } from './config.ts'
import { claudeJSONDone, run } from './run.ts'

export const LIMITS = { minutes: 15, turns: 50 }

/** AI 可以用的 Bash 指令（Claude Code 的權限規則語法） */
export const BASH_ALLOW = [
  'npm install', 'npm install:*', 'npm ci', 'npm test', 'npm test:*', 'npm run test', 'npm run test:*', 'npm run build', 'npm run build:*',
  'npm run lint', 'npm run lint:*', 'npx vitest:*', 'npx tsc:*',
  'git status', 'git status:*', 'git diff', 'git diff:*', 'git log', 'git log:*',
  'git rm:*', // 刪檔只能用 git rm（rm 被擋）：只動得到自己的 worktree，後端 commit 前看得到
].map(c => `Bash(${c})`)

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
export function claudeArgs(dataDir: string, turns = LIMITS.turns) {
  return [
    '-p', '--restricted', '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
    '--settings', JSON.stringify(sandboxSettings(dataDir)),
    '--tools', 'Read,Edit,Write,Glob,Grep,Bash',
    '--allowedTools', 'Read', 'Edit', 'Write', 'Glob', 'Grep', ...BASH_ALLOW,
    '--disallowedTools', 'WebFetch', 'WebSearch', 'Bash(git push:*)', 'Bash(git commit:*)', 'Bash(git merge:*)', 'Bash(curl:*)', 'Bash(rm:*)',
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--max-turns', String(turns), '--output-format', 'json',
  ]
}

export interface CodeResult {
  ok: boolean; text: string; turns: number
  /** 跑太久（超過 15 分鐘）或步數用完：要到交流區問局長要不要繼續 */
  limit?: 'time' | 'turns'
  error?: string
}

/** 在 dir（某個角色的 worktree）裡讓 AI 做一件事 */
export async function code(cfg: Config, dataDir: string, dir: string, prompt: string, lim = LIMITS): Promise<CodeResult> {
  if (cfg.ai?.provider !== 'claude-code') return { ok: false, text: '', turns: 0, error: '寫程式目前只支援 Claude Code（訂閱）。到 1F 服務大廳把 AI 換成 Claude Code。' }
  // npm 的快取放暫存資料夾（沙盒裡寫不進 ~/.npm）
  const r = await run('claude', claudeArgs(dataDir, lim.turns), { timeout: lim.minutes * 60e3, cwd: dir, input: prompt, doneWhen: claudeJSONDone, env: { npm_config_cache: join(tmpdir(), 'office-npm-cache') } })
  if (r.killed) return { ok: false, text: '', turns: 0, limit: 'time' }
  let j: { result?: string; subtype?: string; num_turns?: number; is_error?: boolean } = {}
  try { j = JSON.parse(r.out) } catch { return { ok: false, text: '', turns: 0, error: 'Claude Code 沒有回應：' + (r.err || r.out).trim().slice(0, 300) } }
  if (j.subtype === 'error_max_turns') return { ok: false, text: j.result || '', turns: j.num_turns || lim.turns, limit: 'turns' }
  return { ok: !j.is_error, text: (j.result || '').trim(), turns: j.num_turns || 0, error: j.is_error ? (j.result || '出錯了').slice(0, 300) : undefined }
}
