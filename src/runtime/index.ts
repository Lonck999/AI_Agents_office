import { ref } from 'vue'
import { api } from './api'

/**
 * 跑在哪裡：
 *   artifact — 在 claude.ai 裡（有 window.claude）
 *   local    — 自己電腦跑（npm run dev / npm start），資料、AI、GitHub 都走本機後端
 *   mock     — 開發時後端沒開，用 localStorage 假資料
 *   snapshot — 某個時間點的快照（scripts/snapshot.mjs），只讀
 */
export const runtimeMode = ref<'artifact' | 'local' | 'mock' | 'snapshot' | null>(null)

// 快照版不能寫進 window.claude（claude.ai 的 artifact 頁面已經有一個、而且改不掉），另外放
let own: import('./types').ClaudeRuntime | undefined
/** 現在用的 runtime：快照版自己的，其他時候是 window.claude */
export const getRuntime = () => own ?? window.claude

export async function ensureRuntime() {
  // 快照版：頁面裡已經包好資料（發布成 artifact 給別台電腦看），不連後端
  if (window.__OFFICE_SNAPSHOT__) {
    const { createSnapshotRuntime } = await import('./snapshot')
    own = createSnapshotRuntime(window.__OFFICE_SNAPSHOT__)
    runtimeMode.value = 'snapshot'
    return
  }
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
