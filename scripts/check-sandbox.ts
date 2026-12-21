// 確認「後端在沙盒裡跑測試」在這台電腦能用：npm run check:sandbox
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVerify } from '../server/verify.ts'

const d = mkdtempSync(join(tmpdir(), 'office-check-'))
const outside = join(homedir(), '.office-sandbox-check')
mkdirSync(join(d, 'server'))
writeFileSync(join(d, 'server/package.json'), JSON.stringify({ name: 'check', private: true, type: 'module', scripts: { test: 'node --test' } }))
writeFileSync(join(d, 'server/a.test.js'), `
import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import http from 'node:http'
test('可以在本機開 port', async () => { const s = http.createServer((q, r) => r.end('ok')); await new Promise((ok, no) => { s.on('error', no); s.listen(0, '127.0.0.1', ok) }); s.close() })
test('寫不到工作資料夾外面', () => assert.throws(() => fs.writeFileSync(${JSON.stringify(outside)}, 'x')))
test('連不到 npm 以外的網站', () => assert.rejects(fetch('https://example.com', { signal: AbortSignal.timeout(5000) })))
`)
try {
  const r = await createVerify(join(d, 'data'))(d, 'server')
  console.log(r.out)
  console.log(r.ok ? '\n✅ 沙盒正常' : '\n❌ 沙盒有問題，上面是原因')
  process.exitCode = r.ok ? 0 : 1
} finally { rmSync(d, { recursive: true, force: true }); rmSync(outside, { force: true }) }
