// 快照版 runtime：把某個時間點的資料（server 的 data/db.json）包進頁面，發布成 claude.ai artifact 給別台電腦看。
//   只讀：在頁面上改的東西只留在這個分頁，重新整理就回到快照；AI 不會動
import type { ClaudeRuntime, CollectionRef, Db, DocRef, DocSnap, Sample, User } from './types'

export interface Snapshot { at: string; userId: string; name: string; data: Record<string, Record<string, unknown>> }

export function createSnapshotRuntime(s: Snapshot): ClaudeRuntime {
  const data = structuredClone(s.data)
  const listeners = new Set<() => void>()
  const snap = (id: string, d: unknown): DocSnap => ({ id, exists: d !== undefined, data: () => structuredClone(d) })
  function collection(path: string): CollectionRef {
    const doc = (id: string): DocRef => ({
      async set(v) { (data[path] ??= {})[id] = structuredClone(v); listeners.forEach(fn => fn()) },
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
    async id() { return s.userId },
    async name() { return s.name },
    async profiles(ids) { return Object.fromEntries(ids.map(id => [id, { name: id === s.userId ? s.name : id.slice(0, 6) }])) },
  }
  const sample: Sample = async () => ({ text: '（快照版不能用 AI）' })
  return { async use(cap: string) { return cap === 'db' ? db : cap === 'user' ? user : sample } } as ClaudeRuntime
}
