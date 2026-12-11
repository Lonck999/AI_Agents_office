import { ref } from 'vue'
import { api } from './api'

/**
 * 跑在哪裡：
 *   artifact — 在 claude.ai 裡（有 window.claude）
 *   local    — 自己電腦跑（npm run dev / npm start），資料、AI、GitHub 都走本機後端
 *   mock     — 開發時後端沒開，用 localStorage 假資料
 */
export const runtimeMode = ref<'artifact' | 'local' | 'mock' | null>(null)

export async function ensureRuntime() {
  if (window.claude) { runtimeMode.value = 'artifact'; return }
  try {
    await api('/health')
    const { createLocalRuntime } = await import('./local')
    window.claude = await createLocalRuntime()
    runtimeMode.value = 'local'
    return
  } catch { /* 沒有後端 */ }
  if (import.meta.env.DEV) {
    const { mockRuntime } = await import('./mock')
    window.claude = mockRuntime
    runtimeMode.value = 'mock'
    console.info('[office] 沒有後端，使用本機假 runtime（localStorage）')
  }
}
