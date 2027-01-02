// 本機設定：選了哪個 AI、API key、GitHub 專案。存在 data/config.json（權限 600，不進 git），key 不會傳到網頁
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DevRole } from '../src/domain/types.ts'

export type Provider = 'claude-code' | 'codex' | 'gemini-cli' | 'anthropic' | 'openai' | 'google'
export const KEY_PROVIDERS = ['anthropic', 'openai', 'google'] as const
export type KeyProvider = typeof KEY_PROVIDERS[number]

/** GitHub 專案裡狀態欄位的選項名稱（每個人的專案可能是中文或英文） */
export interface StatusNames { todo: string; doing: string; done: string; paused?: string }
export interface GithubConfig {
  owner: string; ownerType: 'User' | 'Organization'
  projectNumber: number; projectId: string; projectUrl: string
  /** 舊設定才有：以前步驟開成某個 repo 的 issue；現在改建成 Project 上的草稿卡，不需要 repo */
  repo?: string
  field: string // 分專案的單選欄位，預設「專案」
  status: StatusNames
}
export interface Config {
  ai?: { provider: Provider; model?: string; ok?: boolean }
  /** 哪個角色用哪個模型（角色代號 → Claude 模型），蓋過 ai.ts 的 ROLE_MODEL；填空字串＝跟大家一樣。只有 Claude Code 會用到 */
  models?: Record<string, string>
  keys?: Partial<Record<KeyProvider, string>>
  github?: GithubConfig
  /** 每個 skill 適合哪些角色（1F 服務大廳勾）；SA 只能從勾過的指派 */
  skills?: Record<string, DevRole[]>
}

export function createConfig(dir: string) {
  const file = join(dir, 'config.json')
  let cfg: Config = {}
  try { cfg = JSON.parse(readFileSync(file, 'utf8')) } catch { /* 還沒設定 */ }
  return {
    get: () => cfg,
    update(patch: (c: Config) => Config) {
      cfg = patch(structuredClone(cfg))
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, JSON.stringify(cfg, null, 2), { mode: 0o600 })
      try { chmodSync(file, 0o600) } catch { /* Windows */ }
      return cfg
    },
  }
}
export type ConfigStore = ReturnType<typeof createConfig>

/** 給網頁看的版本：key 只露最後 4 碼 */
export function publicConfig(c: Config) {
  const keys = Object.fromEntries(Object.entries(c.keys || {}).map(([k, v]) => [k, v ? '••••' + v.slice(-4) : '']))
  return { ai: c.ai || null, keys, github: c.github || null, ready: !!(c.ai?.ok && c.github) }
}
