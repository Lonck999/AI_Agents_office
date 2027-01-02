import { describe, expect, it } from 'vitest'
import { designChoices, stageText, activeProjects, along, legAt, legsTotal, openCards, sorterAlert, hasTeam, teamSize, currentTask, roleIcon, wallTasks } from './flow'
import { chairOut, legsFor, SEAT, ELEV, LOBBY_SPOT } from '../three/team'
import type { Beat, DevTask, Flow } from './types'

const flow = (over: Partial<Flow>): Flow => ({ id: 'f', project: 'P', stage: 'sort', sort: { msgs: [] }, pm: { qa: [] }, sa: { qa: [], feedback: [], rev: 0 }, cards: [], beats: [], updatedAt: '', ...over })

describe('工作流程', () => {
  it('沿折線走', () => {
    expect(along([[0, 0], [3, 0], [3, 4]], 5)).toMatchObject({ x: 3, z: 2 })
    expect(along([[0, 0], [3, 0]], 99)).toMatchObject({ x: 3, z: 0 })
  })
  it('行程：走 → 停 → 走回來 → 結束', () => {
    const legs = [{ path: [[0, 0], [1.6, 0]] as [number, number][], wait: 2, floor: 'home' as const, talk: true }, { path: [[1.6, 0], [0, 0]] as [number, number][], wait: 0, floor: 'home' as const }]
    expect(legAt(legs, .5)).toMatchObject({ i: 0, walking: true })
    expect(legAt(legs, 2)).toMatchObject({ i: 0, walking: false, x: 1.6 })
    expect(legAt(legs, 3.5)).toMatchObject({ i: 1, walking: true })
    expect(legAt(legs, legsTotal(legs) + .1)).toBeNull()
  })
  it('PM 下樓到交流區：先在自己樓層走到電梯，再出現在 1F', () => {
    const b: Beat = { id: 'b', at: '', dept: '工作', actor: 'pm', kind: 'lounge' }
    const legs = legsFor(b)
    expect(legs.map(l => l.floor)).toEqual(['home', 'home', 'home', 'lobby', 'lobby', 'home', 'home', 'home'])
    expect(legs[2].path[0]).toEqual(SEAT.pm)
    expect(legs[2].path.at(-1)).toEqual(ELEV)
    expect(legs[3].path.at(-1)).toEqual(LOBBY_SPOT.pm)
    expect(legs.at(-1)!.path.at(-1)).toEqual(SEAT.pm)
  })
  it('起身：坐著連人帶椅慢慢往後滑 → 站到椅子前面才走；回來時坐回去再滑回桌前', () => {
    const legs = legsFor({ id: 'b', at: '', dept: '工作', actor: 'pm', kind: 'visit', target: 'sa' })
    expect(legs[0]).toMatchObject({ chair: 'move', path: [SEAT.pm, chairOut('pm')] })
    expect(legs[0].speed).toBeLessThan(1)
    expect(legs[1]).toMatchObject({ chair: 'out', path: [SEAT.pm] })
    expect(legs[2]).toMatchObject({ talk: true, chair: 'out' })
    expect(legs.at(-2)).toMatchObject({ chair: 'out', path: [chairOut('pm')] })
    expect(legs.at(-1)).toMatchObject({ chair: 'move', path: [chairOut('pm'), SEAT.pm] })
    expect(chairOut('pm')[1]).toBeGreaterThan(SEAT.pm[1]) // 往後（+z）拉
    expect(teamSize('工作')).toBe(8); expect(teamSize('家庭')).toBe(3); expect(teamSize('副業')).toBe(0); expect(teamSize('遊戲')).toBe(6)
  })
  it('同一排找人：站起來直接斜走過去，不先繞到隔間中間', () => {
    const talk = legsFor({ id: 'b', at: '', dept: '工作', actor: 'sa', kind: 'visit', target: 'pm' }).find(l => l.talk)!
    expect(talk.path).toHaveLength(2)
    expect(talk.path[0]).toEqual(SEAT.sa)
  })
  it('SA 有疑問去找 PM：先冒問號再走過去講話', () => {
    const legs = legsFor({ id: 'b', at: '', dept: '工作', actor: 'sa', kind: 'visit', target: 'pm', ask: true })
    expect(legs[0].path).toEqual([SEAT.sa])
    expect(legs[3].talk).toBe(true)
  })
  it('交流區卡片和企鵝的驚嘆號', () => {
    const c = (id: string, status: 'open' | 'answered', at: string) => ({ id, flowId: 'f', dept: '工作', from: 'pm' as const, kind: 'question' as const, text: id, status, at, round: 'r' })
    expect(openCards([flow({ cards: [c('b', 'open', '2'), c('a', 'open', '1'), c('x', 'answered', '0')] })]).map(x => x.id)).toEqual(['a', 'b'])
    expect(sorterAlert([flow({})])).toBe(true)
    expect(sorterAlert([flow({ sort: { msgs: [], seen: true } })])).toBe(false)
    expect(sorterAlert([flow({ stage: 'pm-ask' })])).toBe(false)
    expect(hasTeam('工作')).toBe(true); expect(hasTeam('家庭')).toBe(false)
  })
  it('第 2 階段：頭上圖示和任務牆', () => {
    const t = (id: string, role: 'db' | 'be' | 'fe', status: DevTask['status']): DevTask => ({ id, role, title: id, detail: '', status })
    const f = flow({ dept: '工作', stage: 'dev', dev: { branch: 'feat/p', tasks: [t('a', 'db', 'done'), t('b', 'be', 'waiting'), t('c', 'be', 'todo'), t('d', 'fe', 'coding'), t('e', 'db', 'queued')] } })
    expect(roleIcon([f], '工作', 'fe')).toBe('⌨️')
    expect(roleIcon([f], '工作', 'be')).toBe('⏳') // 等別人的優先於待做
    expect(roleIcon([f], '工作', 'db')).toBe('💤')
    expect(roleIcon([f], '工作', 'pm')).toBe('')
    expect(currentTask([f], '工作', 'be')?.task.id).toBe('b')
    expect(wallTasks([f], '工作').map(x => x.id).at(-1)).toBe('a') // 做完的排最後
    expect(wallTasks([{ ...f, stage: 'pr' }], '工作')).toEqual([])
  })
})

describe('一趟找好幾位', () => {
  it('SA 起身一次，依序跟每個人講話，最後才走回座位坐下', () => {
    const legs = legsFor({ id: 'b', at: '', dept: '工作', actor: 'sa', kind: 'visit', target: 'design', targets: ['design', 'db', 'be', 'fe'] })
    expect(legs.filter(l => l.talk).map(l => l.face)).toEqual(['design', 'db', 'be', 'fe'])
    expect(legs.filter(l => l.chair === 'move').length).toBe(2) // 只起身、坐下各一次
    const end = legs[legs.length - 1].path.at(-1)!
    expect(end).toEqual(SEAT.sa)
    // 走路的每一段接著上一段的終點走（不會瞬移）；起身／坐下那兩段本來就是站在椅子前、坐回拉開的椅子
    const walk = legs.filter(l => l.talk || l === legs[legs.length - 3])
    for (let i = 1; i < walk.length; i++) expect(walk[i].path[0]).toEqual(walk[i - 1].path.at(-1))
  })
})

describe('activeProjects', () => {
  it('只算這個科室、佈告欄還沒關的專案', () => {
    const fl = (id: string, dept?: string) => ({ id, dept }) as unknown as Flow
    const flows = [fl('a', '工作'), fl('b', '工作'), fl('c', '家庭'), fl('d')]
    expect(activeProjects(flows, [{ id: 'a', status: 'open' }, { id: 'b', status: 'closed' }], '工作')).toBe(1)
    expect(activeProjects(flows, [], '家庭')).toBe(1)
  })
})

describe('designChoices：設計稿等局長選的題目（#14）', () => {
  it('只取「## 待局長選」那一節、編號開頭的行', () => {
    const md = '# 設計\n\n## 待局長選\n說明文字\n1. 標題：A 是…；B 是…（推薦 A）\n2、按鈕：A／B\n\n## 已選定\n1. 顏色：局長選 B\n'
    expect(designChoices(md)).toEqual(['1. 標題：A 是…；B 是…（推薦 A）', '2、按鈕：A／B'])
  })
  it('在最後一節也抓得到；沒有這一節回空陣列', () => {
    expect(designChoices('## 頁面\n- 首頁\n## 待局長選\n1. X：A／B')).toEqual(['1. X：A／B'])
    expect(designChoices('# 設計\n## 頁面\n1. 首頁')).toEqual([])
  })
})

describe('stageText：PR 合併後不要一直寫「交給科長」', () => {
  const f = { stage: 'pr', dev: { pr: 'https://github.com/o/r/pull/3' } } as never
  it('看科長的報告', () => {
    expect(stageText(f)).toBe('PR 已開，交給科長')
    expect(stageText(f, [{ url: 'https://github.com/o/r/pull/3', state: 'reviewing' }])).toBe('PR 已開，交給科長')
    expect(stageText(f, [{ url: 'https://github.com/o/r/pull/3', state: 'merged' }])).toMatch(/^PR 已合併/)
    expect(stageText(f, [{ url: 'https://github.com/o/r/pull/9', state: 'merged' }])).toBe('PR 已開，交給科長')
    expect(stageText({ stage: 'dev' } as never, [])).toBe('開發中')
  })
})
