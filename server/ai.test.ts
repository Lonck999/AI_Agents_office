import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modelFor, ROLE_MODEL, sample } from './ai.ts'
import { asUser, onUse } from './usage.ts'
import type { AiUse } from '../src/domain/usage.ts'

const cfg = { ai: { provider: 'claude-code' as const } }
const path = process.env.PATH
let dir = ''
/** 假的 claude：記下每次的參數；BAD 檔在的時候，有指定模型就回錯誤 */
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
  writeFileSync(join(dir, 'claude'), `#!${process.execPath}
const fs = require('node:fs'), a = process.argv.slice(2), i = a.indexOf('--model'), m = i < 0 ? 'default' : a[i + 1]
fs.appendFileSync(${JSON.stringify(join(dir, 'calls'))}, m + '\\n')
const bad = m !== 'default' && fs.existsSync(${JSON.stringify(join(dir, 'BAD'))})
console.log(JSON.stringify({ type: 'result', is_error: bad, result: bad ? '額度用完' : '好', usage: { input_tokens: 1 }, modelUsage: { [m]: {} } }))
`)
  chmodSync(join(dir, 'claude'), 0o755)
  process.env.PATH = dir + delimiter + path
})
afterEach(() => { process.env.PATH = path; onUse(null); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }) })
const calls = () => existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []

describe('分角色選模型', () => {
  it('只有技術規劃指定模型，其他人用預設', async () => {
    const uses: AiUse[] = []
    onUse((_, u) => uses.push(u))
    expect(await asUser({ who: 'sa' }, () => sample(cfg, '審規格'))).toBe('好')
    for (const who of ['pm', 'chief', 'qa']) await asUser({ who }, () => sample(cfg, '做事'))
    await sample(cfg, '連線測試')
    expect(calls()).toEqual([ROLE_MODEL.sa, 'default', 'default', 'default', 'default'])
    expect(uses[0].model).toBe(ROLE_MODEL.sa)
  })
  it('設定檔可以改，空字串＝跟大家一樣', () => {
    expect(modelFor({ models: { qa: 'm1' } }, 'qa')).toBe('m1')
    expect(modelFor({ models: { sa: '' } }, 'sa')).toBeUndefined()
    expect(modelFor({}, undefined)).toBeUndefined()
  })
  it('指定的模型叫不動就改用預設的，只記一筆', async () => {
    writeFileSync(join(dir, 'BAD'), '')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const uses: AiUse[] = []
    onUse((_, u) => uses.push(u))
    expect(await asUser({ who: 'sa' }, () => sample(cfg, '審規格'))).toBe('好')
    expect(calls()).toEqual([ROLE_MODEL.sa, 'default'])
    expect(uses).toHaveLength(1)
    expect(uses[0]).toMatchObject({ ok: true, model: 'default' })
    expect(log).toHaveBeenCalledOnce()
  })
})
