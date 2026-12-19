// npm run telegram:setup：接上手機用的 Telegram bot（只要做一次）
//   1. 貼 BotFather 給的 token（不會顯示） 2. 在手機把畫面上的配對碼傳給 bot，確認是你本人 → 存到 data/.env（權限 600）
import { randomInt } from 'node:crypto'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { createApi, envFile, readSettings, type Update } from '../server/telegram.ts'

const DATA = process.env.OFFICE_DATA || resolve(import.meta.dirname, '..', 'data')
if (readSettings(DATA) && !process.argv.includes('--force')) { console.log('已經接好了。要換 bot 就加 --force'); process.exit(0) }

const mute = new Writable({ write: (_c, _e, cb) => cb() })
const rl = createInterface({ input: process.stdin, output: mute, terminal: true })
console.log('到 Telegram 找 @BotFather，傳 /newbot 建一個新的 bot（不要用現在遙控的那個）。')
process.stdout.write('貼上它給的 token（不會顯示），按 Enter：')
const token = await new Promise<string>(r => rl.question('', a => { rl.close(); console.log(); r(a.trim()) }))
if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) { console.error('token 格式不對'); process.exit(1) }

const api = createApi(token, fetch, process.env.OFFICE_TELEGRAM_API)
try {
  const me = await api<{ username: string }>('getMe')
  const code = String(randomInt(100000, 1000000))
  console.log(`連上 @${me.username} 了。用手機打開 https://t.me/${me.username} 按「開始」，把這個配對碼傳給它：${code}\n（等 5 分鐘）`)
  let offset = 0, user = 0
  for (const end = Date.now() + 300e3; !user && Date.now() < end;) {
    for (const u of await api<Update[]>('getUpdates', { offset, timeout: 20, allowed_updates: ['message'] }, { timeout: 35000 })) {
      offset = u.update_id + 1
      if (u.message?.chat.type === 'private' && u.message.text?.trim() === code) user = u.message.from!.id
    }
  }
  if (!user) { console.error('等太久沒收到配對碼，再跑一次'); process.exit(1) }
  await api('getUpdates', { offset, timeout: 0 }) // 配對碼收掉，正式啟動時不要再處理一次
  mkdirSync(DATA, { recursive: true })
  writeFileSync(envFile(DATA), `OFFICE_TELEGRAM_TOKEN=${token}\nOFFICE_TELEGRAM_USER=${user}\n`, { mode: 0o600 }); chmodSync(envFile(DATA), 0o600)
  await api('sendMessage', { chat_id: user, text: '配對好了，之後只聽你的。辦公室啟動後傳 /help 看怎麼用。' })
  console.log('接好了。')
} catch (e) { console.error((e as Error).message); process.exit(1) }
