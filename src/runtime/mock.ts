import type { ClaudeRuntime, CollectionRef, Db, DocRef, DocSnap, Sample, User } from './types'
import { seed } from './seed'

// 本機開發用的假 runtime：資料存在 localStorage，行為模仿 claude.ai 的 db（onSnapshot 即時回呼）
const KEY = 'bear-office:mockdb'
const ME = 'u_local_dev'
type Store = Record<string, Record<string, unknown>> // collectionPath -> docId -> data

function load(): Store {
  try {
    const s = localStorage.getItem(KEY)
    if (s) return JSON.parse(s)
  } catch { /* ignore */ }
  return seed(ME)
}
let store = load()
const listeners = new Set<() => void>()
function commit() {
  localStorage.setItem(KEY, JSON.stringify(store))
  queueMicrotask(() => listeners.forEach(fn => fn()))
}
const snap = (id: string, data: unknown): DocSnap => ({ id, exists: data !== undefined, data: () => structuredClone(data) })

function collection(path: string): CollectionRef {
  const col = () => (store[path] ??= {})
  const doc = (id: string): DocRef => ({
    async set(data) { col()[id] = structuredClone(data); commit() },
    onSnapshot(next) {
      const fire = () => next(snap(id, store[path]?.[id]))
      listeners.add(fire); queueMicrotask(fire)
      return () => listeners.delete(fire)
    },
  })
  return {
    doc,
    onSnapshot(next) {
      const fire = () => next({ docs: Object.entries(store[path] ?? {}).map(([id, d]) => snap(id, d)) })
      listeners.add(fire); queueMicrotask(fire)
      return () => listeners.delete(fire)
    },
  }
}

const db: Db = { collection }
const user: User = {
  async isOwner() { return true },
  async id() { return ME },
  async name() { return '本機局長' },
  async profiles(ids) { return Object.fromEntries(ids.map(id => [id, { name: id.slice(0, 6) }])) },
}
const sample: Sample = async (prompt, opts) => {
  const text = `（本機假草稿）${prompt.slice(0, 40)}⋯`
  opts?.onText?.({ text })
  return { text }
}

export const mockRuntime: ClaudeRuntime = {
  async use(cap: string) {
    return cap === 'db' ? db : cap === 'user' ? user : sample
  },
} as ClaudeRuntime

export function resetMock() { store = seed(ME); commit() }
