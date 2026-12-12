import { ref, shallowRef } from 'vue'

// 3D 引擎（src/three）跟 Vue 之間的橋：引擎只說「開哪個視窗」「跳什麼提示」，畫面交給元件
export type SheetType = 'item' | 'lounge' | 'board' | 'mine' | 'send' | 'wall' | 'guide' | 'gate' | 'floor' | 'archive' | 'chief' | 'meeting' | 'sort' | 'role'
export interface SheetState { type: SheetType; props: Record<string, any>; key: number }

// shallowRef：props 裡有 Three.js 物件，不能被 Vue 深層 proxy
export const sheet = shallowRef<SheetState | null>(null)
export const toastMsg = ref('')

// HUD 裡跟「現在看哪裡」有關的資料（資料類的計數直接讀 Pinia store），引擎每次重畫就整包換新
// （標題列、樓層 chips、底部按鈕、提示）的資料，引擎每次重畫就整包換新
export interface Chip { id: string; label: string; on: boolean; color?: string | null; floor?: string; desc?: string }
export interface ViewModel {
  roomName: string; sound: 'fx' | 'off'; compact: boolean
  hint: string; chips: Chip[]; sub: Chip[] | null
}
export const view = shallowRef<ViewModel | null>(null)

// 3D 場景上的浮動標籤：Vue 負責畫，el 由元件回填，引擎每幀用它寫 transform
interface LabelBase { key: string; act: () => void; el?: HTMLElement | null }
export interface Wait { text: string; soft: boolean }
export type LabelVM =
  | LabelBase & { type: 'desk'; aria: string; mini: boolean; ic: string; icText: string; status: string; wait: Wait | null; lock: boolean; title: string | null }
  | LabelBase & { type: 'sign'; aria: string; cls: string; floor: boolean; text: string; sub: string; color: string | null; count: string | null; wait: Wait | null }
  | LabelBase & { type: 'bubble'; ai: boolean; text: string }
  | LabelBase & { type: 'door'; aria: string; state: string; text: string }
  | LabelBase & { type: 'role'; aria: string; text: string; icon: string }
  | LabelBase & { type: 'talk' }
  | LabelBase & { type: 'board'; aria: string; title: string; rows: { who: string; title: string; status: string; st: string }[]; more: number }
export const labels = shallowRef<LabelVM[]>([])
// 樓層招牌太擠時的虛線引導線：SVG 由 LabelLayer 放，裡面的線由引擎每幀直接畫
export const leaders: { el: SVGSVGElement | null } = { el: null }

let seq = 0
let toastTimer: ReturnType<typeof setTimeout> | undefined

export const ui = {
  open(type: SheetType, props: Record<string, any> = {}) { sheet.value = { type, props, key: ++seq } },
  close() { sheet.value = null },
  current: () => sheet.value?.type ?? null,
  onToast: undefined as ((msg: string) => void) | undefined, // 引擎掛音效用
  toast(msg: string) {
    ui.onToast?.(msg)
    toastMsg.value = msg
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toastMsg.value = '' }, 2000)
  },
  setView(v: ViewModel) { view.value = v },
  setLabels(l: LabelVM[]) { labels.value = l },
}
