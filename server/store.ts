// 本機資料庫：一個 JSON 檔，結構跟 claude.ai artifact 的 db 一樣（collection 路徑 → 文件 id → 內容）
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Data = Record<string, Record<string, unknown>>

export function createStore(dir: string) {
  const file = join(dir, 'db.json')
  let data: Data = {}
  try { data = JSON.parse(readFileSync(file, 'utf8')) } catch { /* 第一次用：空的 */ }
  const listeners = new Set<(path: string, id: string) => void>()

  function save() {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file + '.tmp', JSON.stringify(data, null, 1)) // 先寫暫存再換名，寫到一半當掉也不會壞檔
    renameSync(file + '.tmp', file)
  }
  return {
    all: () => data,
    get: (path: string, id: string) => data[path]?.[id],
    set(path: string, id: string, value: unknown) {
      (data[path] ??= {})[id] = value
      save()
      listeners.forEach(fn => fn(path, id))
    },
    onChange(fn: (path: string, id: string) => void) { listeners.add(fn); return () => listeners.delete(fn) },
  }
}
export type Store = ReturnType<typeof createStore>
