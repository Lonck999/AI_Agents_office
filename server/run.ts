// 呼叫外部指令（gh、claude、codex、gemini）：一律參數陣列、不經過 shell，有逾時
import { execFile } from 'node:child_process'

export interface RunResult { ok: boolean; out: string; err: string; code: number | null; /** 超過時間被砍掉 */ killed?: boolean }

export function run(cmd: string, args: string[], opts: { timeout?: number; input?: string; cwd?: string; env?: Record<string, string>; doneWhen?: (out: string) => boolean; onData?: (chunk: string) => void } = {}): Promise<RunResult> {
  return new Promise(resolve => {
    let settled = false, buf = ''
    const finish = (r: RunResult) => { if (!settled) { settled = true; resolve(r) } }
    const child = execFile(cmd, args, { timeout: opts.timeout ?? 20000, maxBuffer: 64 << 20, encoding: 'utf8', cwd: opts.cwd, env: { ...process.env, NO_COLOR: '1', ...opts.env } },
      (e, out, err) => finish({ ok: !e, out: String(out || ''), err: String(err || (e && (e as Error).message) || ''), code: e ? ((e as NodeJS.ErrnoException & { code?: number }).code as unknown as number ?? 1) : 0, killed: !!(e as { killed?: boolean } | null)?.killed }))
    // 有些 CLI 印完答案後行程不會自己結束（Claude Code 2.1.354 在 launchd 底下就是這樣）：
    // 給了 doneWhen 的話，輸出一完整就收下結果、把行程關掉，不用等到逾時
    if (opts.doneWhen || opts.onData) child.stdout?.on('data', (d: string) => {
      buf += d
      opts.onData?.(d)
      if (!opts.doneWhen) return
      if (!settled && opts.doneWhen!(buf)) { finish({ ok: true, out: buf, err: '', code: 0 }); child.kill() }
    })
    if (opts.input != null) { child.stdin?.end(opts.input) } else child.stdin?.end()
  })
}

/** Claude Code 的 --output-format json：整段 JSON 收完（type 是 result）就算做完 */
export function claudeJSONDone(out: string): boolean {
  const t = out.trim()
  if (!t.endsWith('}')) return false
  try { return (JSON.parse(t) as { type?: string }).type === 'result' } catch { return false }
}

/** --output-format stream-json：一行一個事件，最後一行是 type 為 result 的結果 */
export function lastStreamResult(out: string): Record<string, unknown> | null {
  const lines = out.trimEnd().split('\n')
  try { const j = JSON.parse(lines[lines.length - 1]); return j?.type === 'result' ? j : null } catch { return null }
}
export const claudeStreamDone = (out: string) => out.endsWith('\n') && lastStreamResult(out) !== null

/** 指令有沒有裝：跑 --version */
export async function version(cmd: string) {
  const r = await run(cmd, ['--version'], { timeout: 8000 })
  return r.ok ? r.out.trim().split('\n')[0] : null
}
