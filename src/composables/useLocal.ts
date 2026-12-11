// 本機版才有的東西：設定狀態（AI、GitHub 連好了沒）、跟 GitHub 同步
import { computed, reactive } from 'vue'
import { api } from '../runtime/api'
import { runtimeMode } from '../runtime'

export interface SetupState {
  ai: { provider: string; ok?: boolean } | null
  keys: Record<string, string>
  github: { owner: string; projectUrl: string; projectNumber: number } | null
  ready: boolean
}
export const setup = reactive<{ state: SetupState | null; open: boolean }>({ state: null, open: false })
export const isLocal = computed(() => runtimeMode.value === 'local')
export const githubReady = computed(() => isLocal.value && !!setup.state?.github)

export async function loadSetup() {
  setup.state = await api<SetupState>('/state')
  if (!setup.state.ready) setup.open = true // 第一次用：直接跳出設定精靈
  return setup.state
}

// ---------- 同步 GitHub：打開佈告欄／任務牆時自動跑，一分鐘內不重跑 ----------
export const syncState = reactive({ busy: false, error: '', at: 0 })
let last = 0
export async function syncNow(force = false) {
  if (!githubReady.value || syncState.busy) return
  if (!force && Date.now() - last < 60e3) return
  last = Date.now()
  syncState.busy = true; syncState.error = ''
  try { await api('/github/sync', {}); syncState.at = Date.now() } catch (e) { syncState.error = (e as Error).message } finally { syncState.busy = false }
}
