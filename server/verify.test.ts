import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createVerify, noTests, verifySettings } from './verify.ts'

const dirWith = (pkg?: string) => {
  const d = mkdtempSync(join(tmpdir(), 'office-verify-test-')); mkdirSync(join(d, 'web'))
  if (pkg !== undefined) writeFileSync(join(d, 'web/package.json'), pkg)
  return d
}
const scripts = (test?: string) => JSON.stringify({ scripts: { test } })

describe('後端自己跑測試', () => {
  it('沒有測試就不放行', async () => {
    expect(noTests(dirWith(), 'web')).toContain('沒有 package.json')
    expect(noTests(dirWith('{'), 'web')).toContain('讀不懂')
    expect(noTests(dirWith(scripts()), 'web')).toContain('沒有測試')
    expect(noTests(dirWith(scripts('echo "Error: no test specified" && exit 1')), 'web')).toContain('沒有測試')
    expect(noTests(dirWith(scripts('vitest run --passWithNoTests')), 'web')).toContain('passWithNoTests')
    expect(noTests(dirWith(scripts('vitest run')), 'web')).toBeNull()
    expect(await createVerify('/data')(dirWith(), 'web')).toMatchObject({ ok: false })
  })
  it('沙盒：只能寫工作資料夾和暫存，讀不到憑證和 app 的資料，網路只通 npm', () => {
    const s = verifySettings('/data', '/data/work/r/web', '/tmp/x')
    expect(s.filesystem.allowWrite).toEqual(['/data/work/r/web', '/tmp/x'])
    expect(s.filesystem.denyRead).toContain('/data/config.json')
    expect(s.filesystem.denyRead.some(p => p.endsWith('.ssh'))).toBe(true)
    expect(s.network.allowedDomains).toEqual(['registry.npmjs.org'])
  })
})
