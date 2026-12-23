// claude.ai artifact runtime（window.claude）中，這個專案實際用到的部分
export interface DocSnap { id: string; exists: boolean; data(): any }
export interface QuerySnap { docs: DocSnap[] }
export type Unsub = () => void

export interface DocRef {
  set(data: unknown): Promise<void>
  onSnapshot(next: (d: DocSnap) => void, err?: (e: unknown) => void): Unsub
}
export interface CollectionRef {
  doc(id: string): DocRef
  onSnapshot(next: (s: QuerySnap) => void, err?: (e: unknown) => void): Unsub
}
export interface Db { collection(path: string): CollectionRef }
export interface User {
  isOwner(): Promise<boolean>
  id(): Promise<string>
  name(): Promise<string>
  profiles(ids: string[]): Promise<Record<string, { name?: string }>>
}
export type Sample = (prompt: string, opts?: { onText?: (u: { text: string }) => void } & Record<string, unknown>) => Promise<{ text: string }>

export interface ClaudeRuntime {
  use(cap: 'db'): Promise<Db>
  use(cap: 'user'): Promise<User>
  use(cap: 'sample'): Promise<Sample>
}

declare global {
  interface Window { claude?: ClaudeRuntime; /** 快照版（scripts/snapshot.mjs 包進頁面的資料） */ __OFFICE_SNAPSHOT__?: import('./snapshot').Snapshot }
}
