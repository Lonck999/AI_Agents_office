// 倉管（家庭科的值班角色）：沒有專案流程，天天顧同一本帳。
//   帳本是外面的程式（預設 ~/home-stock/stock.py），規則（到期前 7 天、當天）只寫在那裡，這裡只負責：
//   1. 帳本有變、或換了一天，就把內容放進 stock 文件給畫面看
//   2. 每天早上過了 NOTIFY_H 點，把該告知的合成一則傳給局長；送出成功才標記，沒送成功下次再送
//   登記、看照片、寫行事曆由遙控的 Claude Code 做，兩邊用同一份帳本（帳本自己有鎖）
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { StockDoc, StockItem } from '../src/domain/types.ts'
import { expText } from '../src/domain/stock.ts'

export const NOTIFY_H = 9
export const stockDir = () => process.env.OFFICE_STOCK || join(homedir(), 'home-stock')

export interface Ledger { places: string[]; items: StockItem[]; due: { id: number; which: 'warn' | 'day' }[] }
export interface KeeperDeps {
  /** 跑帳本程式，回傳印出來的字 */
  run(args: string[]): Promise<string>
  /** 帳本的版本（檔案修改時間）；沒有帳本回 null */
  version(): string | null
  /** 沒接 Telegram 就不給：只更新畫面 */
  send?(text: string): Promise<unknown>
  save(doc: StockDoc): void
  now?(): Date
  log?(s: string): void
}

/** 真的帳本：dir 裡的 stock.py 和 stock.json（廚師的是 cook.py、cook.json） */
export function ledgerIn(dir: string, name = 'stock'): Pick<KeeperDeps, 'run' | 'version'> {
  const py = join(dir, name + '.py'), data = join(dir, name + '.json')
  return {
    version: () => (!existsSync(py) ? null : existsSync(data) ? String(statSync(data).mtimeMs) : 'empty'),
    run: args => new Promise((ok, no) => execFile('/usr/bin/python3', ['-I', py, ...args], { timeout: 20000, maxBuffer: 16 << 20 }, (e, out, err) => (e ? no(new Error(err.trim() || e.message)) : ok(out)))),
  }
}

export function noticeOf(l: Ledger): string | null {
  const pick = (w: 'warn' | 'day') => l.due.filter(d => d.which === w).map(d => l.items.find(x => x.id === d.id)).filter((x): x is StockItem => !!x)
  const row = (x: StockItem) => `・${x.name}（${x.place}）${x.exp}，${expText(x.days)}`
  const day = pick('day'), warn = pick('warn')
  if (!day.length && !warn.length) return null
  return ['📦 倉管', day.length ? `🗑️ 過期了，請丟掉：\n${day.map(row).join('\n')}` : '', warn.length ? `⏰ 一週內到期，記得先用：\n${warn.map(row).join('\n')}` : '', '用完或丟掉了跟我說一聲，我從帳本拿掉。'].filter(Boolean).join('\n\n')
}

export function createKeeper(d: KeeperDeps) {
  const log = d.log || (s => console.log('[keeper] ' + s))
  let seen = '', busy = false
  const sent = new Set<string>() // 送過的：萬一標記寫不進帳本，也不會每分鐘重送
  /** 看一次。同時只跑一個 */
  async function check() {
    if (busy) return
    busy = true
    try {
      const v = d.version(), now = d.now?.() ?? new Date(), open = now.getHours() >= NOTIFY_H
      if (v === null) return
      const key = `${v}|${now.toDateString()}|${open}`
      if (key === seen) return
      const l = JSON.parse(await d.run(['json'])) as Ledger
      d.save({ places: l.places, items: l.items, updatedAt: now.toISOString() })
      if (open && d.send && l.due.length) {
        const id = (x: Ledger['due'][number]) => `${x.id}:${x.which}`
        const text = noticeOf({ ...l, due: l.due.filter(x => !sent.has(id(x))) })
        if (text) { await d.send(text); l.due.forEach(x => sent.add(id(x))) }
        for (const x of l.due) await d.run(['told', String(x.id), x.which])
        return // 標記改了帳本，下一次再看
      }
      seen = key
    } catch (e) { log((e as Error).message) } finally { busy = false }
  }
  function start() { void check(); setInterval(() => { void check() }, 60_000).unref() }
  return { check, start }
}
