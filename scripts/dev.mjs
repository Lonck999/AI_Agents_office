// npm run dev：同時開後端（server/index.ts）和 Vite，任一個結束就一起關
import { spawn } from 'node:child_process'

const procs = [
  spawn(process.execPath, ['--watch-path=server', '--watch-path=src/domain', 'server/index.ts'], { stdio: 'inherit' }),
  spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', ...process.argv.slice(2)], { stdio: 'inherit' }),
]
const stop = () => procs.forEach(p => p.kill())
procs.forEach(p => p.on('exit', code => { stop(); process.exit(code ?? 0) }))
process.on('SIGINT', stop); process.on('SIGTERM', stop)
