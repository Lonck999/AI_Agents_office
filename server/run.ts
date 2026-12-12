// 呼叫外部指令（gh、claude、codex、gemini）：一律參數陣列、不經過 shell，有逾時
import { execFile } from 'node:child_process'

export interface RunResult { ok: boolean; out: string; err: string; code: number | null; /** 超過時間被砍掉 */ killed?: boolean }

export function run(cmd: string, args: string[], opts: { timeout?: number; input?: string; cwd?: string; env?: Record<string, string> } = {}): Promise<RunResult> {
  return new Promise(resolve => {
    const child = execFile(cmd, args, { timeout: opts.timeout ?? 20000, maxBuffer: 64 << 20, encoding: 'utf8', cwd: opts.cwd, env: { ...process.env, NO_COLOR: '1', ...opts.env } },
      (e, out, err) => resolve({ ok: !e, out: String(out || ''), err: String(err || (e && (e as Error).message) || ''), code: e ? ((e as NodeJS.ErrnoException & { code?: number }).code as unknown as number ?? 1) : 0, killed: !!(e as { killed?: boolean } | null)?.killed }))
    if (opts.input != null) { child.stdin?.end(opts.input) } else child.stdin?.end()
  })
}

/** 指令有沒有裝：跑 --version */
export async function version(cmd: string) {
  const r = await run(cmd, ['--version'], { timeout: 8000 })
  return r.ok ? r.out.trim().split('\n')[0] : null
}
