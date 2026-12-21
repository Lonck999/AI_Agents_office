// 樓層表：1F 大廳、2F 局長、每個科室一層、頂樓花園。純資料，不碰 Three.js
import type { Item, Member } from '../domain/types'
import { DEPTS, OTHER_DEPT, activeItems, deptColor, deptOf } from '../domain/rules'

export interface DeptRoom { name: string; items: Item[]; color: number }
export type FloorDef = { t: 'lobby' } | { t: 'boss' } | { t: 'garden' } | { t: 'dept'; r: DeptRoom; i: number }
export interface Plan {
  floors: FloorDef[]
  name: Record<number, string> // 3F
  desc: Record<number, string> // 學習・6 件案子
  short: Record<number, string> // 學習
}

/** 自己看：每個科室一層（「其他」有案件才出現）；朋友看：只有一層承辦區，不洩漏分類 */
/** projects：本機版改成顯示團隊手上的專案數（不顯示承辦人案子）。waiting：這個科室有幾件事在等局長決定（交流區沒回的卡片、科長請求合併），0 件就不顯示 */
export function buildPlan(host: Member, hostMine: boolean, depts: string[] = DEPTS, team?: (dept: string) => number, waiting?: (dept: string) => number, projects?: (dept: string) => number): Plan {
  const items = activeItems(host)
  let rooms: DeptRoom[]
  if (hostMine) {
    const by: Record<string, Item[]> = {}
    items.forEach(a => { (by[deptOf(a.dept, depts)] ||= []).push(a) })
    rooms = depts.filter(k => k !== OTHER_DEPT || by[k]?.length).map(k => ({ name: k, items: by[k] || [], color: deptColor(k) }))
  } else rooms = [{ name: '承辦區', items, color: 0x9aa7a0 }]

  const floors: FloorDef[] = [{ t: 'lobby' }, { t: 'boss' }, ...rooms.map((r, i) => ({ t: 'dept' as const, r, i })), { t: 'garden' }]
  const plan: Plan = { floors, name: {}, desc: {}, short: {} }
  floors.forEach((F, ix) => {
    const f = ix + 1
    plan.name[f] = f + 'F'
    const [desc, short] =
      F.t === 'lobby' ? ['服務大廳・交流區・咖啡廳', '大廳']
      : F.t === 'boss' ? ['局長室・會議室・檔案室', '局長']
      : F.t === 'dept' ? [F.r.name + '・' + (team?.(F.r.name) ? team(F.r.name) + ' 位團隊・' : '') + (projects ? projects(F.r.name) + ' 個專案進行中' : F.r.items.length + ' 件案子') + (waiting?.(F.r.name) ? '・' + waiting(F.r.name) + ' 件事情待你決策' : ''), F.r.name]
      : ['空中花園・秘密花園・健身房', '花園']
    plan.desc[f] = desc
    plan.short[f] = short
  })
  return plan
}
