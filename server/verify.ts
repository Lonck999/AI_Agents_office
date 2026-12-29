// 後端自己跑測試：不採信 AI 回報的「測試通過」
//   測試是 AI 寫的程式，不能直接用使用者的權限跑：一律關在作業系統沙盒（sandbox-runtime，跟 coder.ts 同樣的限制）。
//   沙盒開不起來就回報 broken，絕對不會改成不進沙盒直接跑。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { denyRead, godotScript } from './coder.ts'
import { runGroup } from './run.ts'

export interface VerifyResult {
  ok: boolean
  out: string
  /** 沙盒開不起來：不是程式的錯，不要叫 AI 修 */
  broken?: boolean
}
export type Verify = (dir: string, sub: string) => Promise<VerifyResult>

const SRT = join(import.meta.dirname, '../node_modules/@anthropic-ai/sandbox-runtime/dist/cli.js')
const MINUTES = 10
/** 測試用不到的帳號金鑰，不要留在環境變數裡 */
const NO_SECRETS = { GH_TOKEN: '', GITHUB_TOKEN: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', GOOGLE_API_KEY: '' }

/** 有沒有真的測試可以跑；沒有就回原因 */
export function noTests(dir: string, sub: string): string | null {
  if (existsSync(join(dir, sub, 'project.godot'))) return existsSync(join(dir, sub, 'tests/run.gd')) ? null : `${sub}/ 沒有測試（缺 tests/run.gd）`
  const p = join(dir, sub, 'package.json')
  if (!existsSync(p)) return `${sub}/ 沒有 package.json，沒辦法跑測試`
  let test: unknown
  try { test = JSON.parse(readFileSync(p, 'utf8')).scripts?.test } catch { return `${sub}/package.json 讀不懂` }
  if (typeof test !== 'string' || !test.trim() || /no test specified/.test(test)) return `${sub}/ 沒有測試（package.json 沒有 test 指令）`
  if (/passWithNoTests/.test(test)) return `${sub}/ 的 test 指令設成沒有測試也算過，請拿掉 passWithNoTests`
  return null
}

export function verifySettings(dataDir: string, dir: string, tmp: string) {
  return {
    network: { allowedDomains: ['registry.npmjs.org'], deniedDomains: [], allowLocalBinding: true }, // 後端的測試會在本機開 port
    filesystem: { denyRead: denyRead(resolve(dataDir)), allowWrite: [resolve(dir), tmp], denyWrite: [] },
  }
}

/** 在 dir/sub 裝套件、build（有的話）、跑測試 */
export function createVerify(dataDir: string): Verify {
  return async (dir, sub) => {
    const none = noTests(dir, sub)
    if (none) return { ok: false, out: none }
    const conf = mkdtempSync(join(tmpdir(), 'office-srt-')) // 設定檔放在沙盒寫不到的地方
    const tmp = join(tmpdir(), 'office-verify'); mkdirSync(tmp, { recursive: true })
    const file = join(conf, 'srt.json')
    writeFileSync(file, JSON.stringify(verifySettings(dataDir, dir, tmp)))
    const srt = (cmd: string, minutes = MINUTES) => runGroup(process.execPath, [SRT, '-s', file, '-c', cmd], {
      cwd: join(dir, sub), timeout: minutes * 60e3, env: { ...NO_SECRETS, CI: '1', TMPDIR: tmp, npm_config_cache: join(tmp, 'npm') },
    })
    try {
      const probe = await srt('true', 1)
      if (!probe.ok) return { ok: false, broken: true, out: '測試沙盒開不起來：' + (probe.err || probe.out).trim().slice(-300) }
      if (existsSync(join(dir, sub, 'project.godot'))) {
        const r = await srt(`sh ${godotScript(conf)} .`), out = `$ godot-test\n${(r.out + '\n' + r.err).trim()}`.slice(-1500)
        if (r.code === 3) return { ok: false, broken: true, out: '這台電腦找不到 Godot，沒辦法跑測試' }
        return { ok: r.ok, out: r.killed ? `測試跑超過 ${MINUTES} 分鐘\n${out}` : out }
      }
      const install = existsSync(join(dir, sub, 'package-lock.json')) ? 'npm ci' : 'npm install --no-package-lock'
      for (const cmd of [install, 'npm run build --if-present', 'npm test']) {
        const r = await srt(cmd)
        const out = `$ ${cmd}\n${(r.out + '\n' + r.err).trim()}`.slice(-1500)
        if (r.killed) return { ok: false, out: `${cmd} 跑超過 ${MINUTES} 分鐘\n${out}` }
        if (!r.ok) return { ok: false, out }
        if (cmd === 'npm test') return /^\s*(#|ℹ) tests 0\b/m.test(r.out) ? { ok: false, out: `一個測試都沒有跑到\n${out}` } : { ok: true, out }
      }
      return { ok: false, out: '測試沒有跑' }
    } finally { rmSync(conf, { recursive: true, force: true }) }
  }
}
