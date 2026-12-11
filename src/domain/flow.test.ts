import { describe, expect, it } from 'vitest'
import { along, legAt, legsTotal, openCards, sorterAlert, hasTeam } from './flow'
import { legsFor, SEAT, ELEV, LOBBY_SPOT } from '../three/team'
import type { Beat, Flow } from './types'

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
    expect(legs.map(l => l.floor)).toEqual(['home', 'lobby', 'lobby', 'home'])
    expect(legs[0].path[0]).toEqual(SEAT.pm)
    expect(legs[0].path.at(-1)).toEqual(ELEV)
    expect(legs[1].path.at(-1)).toEqual(LOBBY_SPOT.pm)
    expect(legs[3].path.at(-1)).toEqual(SEAT.pm)
  })
  it('SA 有疑問去找 PM：先冒問號再走過去講話', () => {
    const legs = legsFor({ id: 'b', at: '', dept: '工作', actor: 'sa', kind: 'visit', target: 'pm', ask: true })
    expect(legs[0].path).toEqual([SEAT.sa])
    expect(legs[1].talk).toBe(true)
  })
  it('交流區卡片和企鵝的驚嘆號', () => {
    const c = (id: string, status: 'open' | 'answered', at: string) => ({ id, flowId: 'f', dept: '工作', from: 'pm' as const, kind: 'question' as const, text: id, status, at, round: 'r' })
    expect(openCards([flow({ cards: [c('b', 'open', '2'), c('a', 'open', '1'), c('x', 'answered', '0')] })]).map(x => x.id)).toEqual(['a', 'b'])
    expect(sorterAlert([flow({})])).toBe(true)
    expect(sorterAlert([flow({ sort: { msgs: [], seen: true } })])).toBe(false)
    expect(sorterAlert([flow({ stage: 'pm-ask' })])).toBe(false)
    expect(hasTeam('工作')).toBe(true); expect(hasTeam('家庭')).toBe(false)
  })
})
