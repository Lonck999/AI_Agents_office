import { describe, expect, it } from 'vitest'
import { claudeJSONDone, claudeStreamDone, lastStreamResult, run, runGroup } from './run.ts'

describe('run 的 doneWhen', () => {
  it('印完完整結果但行程不結束時，收下結果並關掉行程，不等到逾時', async () => {
    const script = 'process.stdout.write(JSON.stringify({ type: "result", result: "ok" }) + "\\n"); setInterval(() => {}, 1000)'
    const t0 = Date.now()
    const r = await run(process.execPath, ['-e', script], { timeout: 10000, doneWhen: claudeJSONDone })
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(r.ok).toBe(true)
    expect(JSON.parse(r.out).result).toBe('ok')
  })
  it('沒給 doneWhen 時照舊等到逾時', async () => {
    const r = await run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 500 })
    expect(r.killed).toBe(true)
  })
})

describe('claudeJSONDone', () => {
  it('只在整段 JSON 收完、type 是 result 時才算完成', () => {
    expect(claudeJSONDone('{"type":"result","result":"x"}\n')).toBe(true)
    expect(claudeJSONDone('{"type":"result","res')).toBe(false)
    expect(claudeJSONDone('{"type":"assistant"}')).toBe(false)
    expect(claudeJSONDone('')).toBe(false)
  })
})

describe('stream-json 的結果判斷', () => {
  const stream = '{"type":"system"}\n{"type":"assistant"}\n{"type":"result","result":"做完了","num_turns":3}\n'
  it('最後一行是 result 而且整行收完才算完成', () => {
    expect(claudeStreamDone(stream)).toBe(true)
    expect(claudeStreamDone(stream.slice(0, -1))).toBe(false)
    expect(claudeStreamDone('{"type":"system"}\n{"type":"assistant"}\n')).toBe(false)
  })
  it('取出最後的 result', () => {
    expect(lastStreamResult(stream)).toMatchObject({ result: '做完了', num_turns: 3 })
    expect(lastStreamResult('不是 JSON')).toBeNull()
  })
})

describe('runGroup：逾時或跑完都關掉整個 process group（#15）', () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  const child = (extra = '') => `const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); c.unref(); console.log(c.pid); ${extra}`
  it('逾時時，子程序開的孫程序也會被關掉', async () => {
    const r = await runGroup(process.execPath, ['-e', child('setInterval(() => {}, 1000)')], { timeout: 800, graceMs: 200 })
    expect(r.killed).toBe(true)
    expect(r.ok).toBe(false)
    const pid = Number(r.out.trim())
    await new Promise(res => setTimeout(res, 600))
    expect(alive(pid)).toBe(false)
  })
  it('正常結束時，留在背景的孫程序（例如沒關的 server）也會被關掉', async () => {
    const r = await runGroup(process.execPath, ['-e', child()], { timeout: 10000, graceMs: 200 })
    expect(r.ok).toBe(true)
    const pid = Number(r.out.trim())
    await new Promise(res => setTimeout(res, 600))
    expect(alive(pid)).toBe(false)
  })
  it('結束代碼不是 0 就是失敗，輸出照收', async () => {
    const r = await runGroup(process.execPath, ['-e', 'console.log("hi"); console.error("bad"); process.exit(3)'], { timeout: 5000 })
    expect(r).toMatchObject({ ok: false, code: 3 })
    expect(r.out).toContain('hi')
    expect(r.err).toContain('bad')
  })
})
