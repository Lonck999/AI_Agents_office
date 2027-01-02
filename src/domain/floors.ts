// 樓層範本：每個有 AI 團隊的科室是一份設定。流程引擎（server/flow.ts、dev.ts）和 3D 樓層都讀這裡，
//   要開新的科室：在這裡加一份，提示詞跟工作科不同的地方寫在 server/floor-prompts.ts，沒寫的就跟工作科一樣。
//   角色代號（pm、sa、design、db、be、fe、qa）是流程裡的位置，不是職稱：fe＝做出使用者看得到的東西的人，等設計同意、給設計驗收、給測試測
import type { DevRole, FlowRole } from './types'

export type Coder = 'db' | 'be' | 'fe'
export interface RoleLook { role: FlowRole; animal: string; kind?: string; fur?: number; beret?: number; scarf?: number; prop?: 'proposal' | 'pencil' | 'headset' | 'gamepad' }
export interface FloorTemplate {
  /** 團隊（不含科長），照這個順序排；look 是外觀 */
  team: RoleLook[]
  /** 這一科的職稱；沒寫就用共通的 */
  names: Partial<Record<FlowRole, string>>
  /** 寫程式的角色，照串接順序；SA 只能分工給他們 */
  coders: Coder[]
  /** 每個角色負責的資料夾 */
  dirs: Record<DevRole, string>
  /** 哪幾關要停下來等局長同意 */
  gates: {
    /** PM 的說明寫好 */ brief: boolean
    /** SA 的架構 */ plan: boolean
    /** SA 切的小功能 */ slices: boolean
    /** 全部做完、開 PR 前，局長自己用過一次 */ play: boolean
    /** 科長看完沒問題之後的合併；不停的話，要局長玩過、測試有過、而且 PR 就是局長玩的那一版 */ merge: boolean
  }
}

const DIRS: Record<DevRole, string> = { design: 'docs/design', db: 'db', be: 'server', fe: 'web', qa: 'docs/qa' }
export const FLOORS: Record<string, FloorTemplate> = {
  工作: {
    team: [
      { role: 'pm', animal: 'shiba' }, { role: 'sa', animal: 'cat' }, { role: 'design', animal: 'fox', beret: 0x8f2b3a },
      { role: 'db', animal: 'bunny', fur: 0xb9b2a6, scarf: 0x3f6fb5 }, { role: 'be', animal: 'bunny', kind: 'codex', fur: 0xf3c48f },
      { role: 'fe', animal: 'bunny', kind: 'code', fur: 0xf7efe4 }, { role: 'qa', animal: 'bear', kind: 'codex', fur: 0xd8c3a5 },
    ],
    names: {}, coders: ['db', 'be', 'fe'], dirs: DIRS,
    gates: { brief: false, plan: true, slices: true, play: false, merge: true },
  },
  // 2026-12-29 局長定案。空著的 3 個位子留給遊戲上線後的維運、資安檢查、規則管理員
  遊戲: {
    team: [
      { role: 'pm', animal: 'shiba', prop: 'proposal' }, { role: 'sa', animal: 'cat' }, { role: 'design', animal: 'fox', beret: 0x8f2b3a, prop: 'pencil' },
      { role: 'fe', animal: 'bunny', fur: 0xf7efe4, prop: 'headset' }, { role: 'qa', animal: 'bunny', fur: 0xf3c48f, prop: 'gamepad' },
    ],
    names: { pm: '企劃', sa: '技術規劃', design: '美術動畫', fe: '遊戲程式', qa: '試玩測試' },
    coders: ['fe'], dirs: { ...DIRS, fe: 'game' },
    gates: { brief: true, plan: false, slices: false, play: true, merge: false },
  },
}
/**
 * 值班角色：不做專案、天天顧同一件事的人（沒有流程，也不吃 AI 額度）。
 *   跟團隊分開：科室有值班角色不代表會開發專案，hasTeam 還是看 FLOORS
 */
export interface DutyRole { id: 'keeper' | 'cook'; name: string; animal: string; fur?: number; scarf?: number; chef?: boolean }
export const DUTY: Record<string, DutyRole[]> = {
  家庭: [{ id: 'keeper', name: '倉管', animal: 'shiba', scarf: 0x6f9a52 }, { id: 'cook', name: '廚師', animal: 'penguin', scarf: 0xc8442f, chef: true }],
}
export const dutyOf = (dept: string | undefined): DutyRole[] => (dept && Object.hasOwn(DUTY, dept) ? DUTY[dept] : [])
export const hasTeam = (dept: string | undefined): dept is string => !!dept && Object.hasOwn(FLOORS, dept)
/** 沒有團隊的科室當成工作科（舊資料、測試） */
export const floorOf = (dept: string | undefined): FloorTemplate => (hasTeam(dept) ? FLOORS[dept] : FLOORS['工作'])
/** 科長＋團隊＋值班角色；都沒有就回 0（不顯示「1 位團隊」，那 1 位只是科長） */
export const teamSize = (dept: string) => {
  const n = (hasTeam(dept) ? FLOORS[dept].team.length : 0) + dutyOf(dept).length
  return n ? n + 1 : 0
}

const COMMON: Record<FlowRole | 'sorter' | 'chief', string> = { sorter: '分類', pm: 'PM', sa: 'SA', design: '設計', db: '資料庫', be: '後端', fe: '前端', qa: '測試', chief: '科長' }
/** 職稱：同一個代號在不同科叫不同名字 */
export const roleName = (dept: string | undefined, role: FlowRole | 'sorter' | 'chief') => (role !== 'sorter' && role !== 'chief' && hasTeam(dept) && FLOORS[dept].names[role]) || COMMON[role]
export const ROLE_NAME = COMMON
