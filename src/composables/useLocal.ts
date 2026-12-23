// 本機版才有的東西：設定狀態（AI、GitHub 連好了沒）、跟 GitHub 同步
import { computed, reactive } from 'vue'
import { api } from '../runtime/api'
import { runtimeMode } from '../runtime'
import { ui } from '../bridge'

export interface SetupState {
  ai: { provider: string; ok?: boolean } | null
  keys: Record<string, string>
  github: { owner: string; projectUrl: string; projectNumber: number } | null
  ready: boolean
}
export const setup = reactive<{ state: SetupState | null; editing: boolean }>({ state: null, editing: false })
export const isLocal = computed(() => runtimeMode.value === 'local')
/** 畫面上要不要有 AI 團隊、科長、分類員：本機版，或本機版的快照（只看不能動） */
export const hasOffice = computed(() => runtimeMode.value === 'local' || runtimeMode.value === 'snapshot')
export const githubReady = computed(() => isLocal.value && !!setup.state?.github)
/** 本機版還沒登入 AI 和 GitHub：只能去 1F 服務台設定，其他功能都不能用 */
export const needsLogin = computed(() => isLocal.value && !!setup.state && !setup.state.ready)
/** 提示框按了「前往」之後先收起來；想做別的事會再跳出來 */
export const gate = reactive({ hidden: false })
/** 打開 1F 服務大廳：使用說明＋連接 AI 與 GitHub（同一個視窗） */
export function openSetup(edit = false) { gate.hidden = true; if (edit) setup.editing = true; ui.open('guide') }

export async function loadSetup() {
  setup.state = await api<SetupState>('/state')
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
