// 本機版 runtime：資料、使用者、AI 都走本機後端（server/），介面跟 claude.ai 的 window.claude 一樣，
// 所以 store 和畫面不用分兩套。即時更新靠 /api/events（SSE），收到通知就重抓一次資料。
import type { ClaudeRuntime, CollectionRef, Db, DocRef, DocSnap, Sample, User } from './types'
import { api } from './api'

type Data = Record<string, Record<string, unknown>>

export async function createLocalRuntime(): Promise<ClaudeRuntime> {
  const state = await api<{ userId: string; github: { owner: string } | null }>('/state')
  let data: Data = await api('/db')
  const listeners = new Set<() => void>()
  const fireAll = () => listeners.forEach(fn => fn())

  // 後端通知有變更 → 重抓（短時間連續通知只抓一次）
  let t: ReturnType<typeof setTimeout> | null = null
  const es = new EventSource('/api/events')
  es.onmessage = () => {
    if (t) return
    t = setTimeout(async () => { t = null; try { data = await api('/db'); fireAll() } catch { /* 後端關了，等它回來 */ } }, 60)
  }

  const snap = (id: string, d: unknown): DocSnap => ({ id, exists: d !== undefined, data: () => structuredClone(d) })
  function collection(path: string): CollectionRef {
    const doc = (id: string): DocRef => ({
      async set(v) {
        await api('/db', { path, id, data: v }, 'PUT')
        ;(data[path] ??= {})[id] = structuredClone(v)
        fireAll()
      },
      onSnapshot(next) {
        const fire = () => next(snap(id, data[path]?.[id]))
        listeners.add(fire); queueMicrotask(fire)
        return () => listeners.delete(fire)
      },
    })
    return {
      doc,
      onSnapshot(next) {
        const fire = () => next({ docs: Object.entries(data[path] ?? {}).map(([id, d]) => snap(id, d)) })
        listeners.add(fire); queueMicrotask(fire)
        return () => listeners.delete(fire)
      },
    }
  }
  const db: Db = { collection }
  const user: User = {
    async isOwner() { return true },
    async id() { return state.userId },
    async name() { return state.github?.owner || '局長' },
    async profiles(ids) { return Object.fromEntries(ids.map(id => [id, { name: id === state.userId ? state.github?.owner || '局長' : id.slice(0, 6) }])) },
  }
  const sample: Sample = async (prompt, opts) => {
    const { text } = await api<{ text: string }>('/ai/sample', { prompt })
    opts?.onText?.({ text })
    return { text }
  }
  return { async use(cap: string) { return cap === 'db' ? db : cap === 'user' ? user : sample } } as ClaudeRuntime
}
