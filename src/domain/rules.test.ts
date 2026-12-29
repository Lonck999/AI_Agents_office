import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item, ReqDoc, ReqItem } from './types'
import { ANIMALS, BASE_DEPTS, DEPTC, HOUR, MAX_CUSTOM_DEPTS, activeItems, deptColor, deptList, deptNameError, deptOf, animalOf, byGrade, coinsOf, gradeOf, openReqItems, projectCoins, projectError, projectStatus, projectTasks, repoNameError, suggestRepoName, urgencyGrade, dueText, wallBuckets, archivedSteps, stepProgress, strHash, waitH, waitLabel } from './rules'

const NOW = new Date('2026-12-11T12:00:00+08:00').getTime()
const item = (p: Partial<Item>): Item => ({ id: 'x', kind: 'chat', status: 'pending', updated: new Date(NOW).toISOString(), ...p })
const req = (p: Partial<ReqItem>): ReqItem => ({ id: 'r', text: 't', at: '2026-12-01T00:00:00Z', status: 'waiting', ...p })

describe('等待時間', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  it('待辦案件算出等了幾小時', () => {
    expect(waitH(item({ updated: new Date(NOW - 30 * HOUR).toISOString() }))).toBeCloseTo(30)
  })
  it('進行中、已結案的不算等待', () => {
    const updated = new Date(NOW - 99 * HOUR).toISOString()
    expect(waitH(item({ status: 'running', updated }))).toBe(0)
    expect(waitH(item({ status: 'confirmed', updated }))).toBe(0)
  })
  it('時間格式壞掉或在未來，回 0 不爆炸', () => {
    expect(waitH(item({ updated: 'not-a-date' }))).toBe(0)
    expect(waitH(item({ updated: new Date(NOW + HOUR).toISOString() }))).toBe(0)
  })
  it('顯示文字：剛剛 / 小時 / 天', () => {
    expect(waitLabel(.5)).toBe('剛剛')
    expect(waitLabel(5.9)).toBe('5 小時')
    expect(waitLabel(23.9)).toBe('23 小時')
    expect(waitLabel(50)).toBe('2 天')
  })
})

describe('案件篩選', () => {
  it('activeItems 拿掉已結案和已撤案', () => {
    const m = { items: [item({ id: 'a' }), item({ id: 'b', status: 'running' }), item({ id: 'c', status: 'confirmed' }), item({ id: 'd', status: 'dismissed' })] }
    expect(activeItems(m).map(x => x.id)).toEqual(['a', 'b'])
  })
  it('沒有 items 也不會爆', () => {
    expect(activeItems({} as { items: Item[] })).toEqual([])
  })
})

describe('員工動物', () => {
  it('strHash 是 FNV-1a 32 位元', () => {
    expect(strHash('')).toBe(2166136261)
    expect(strHash('a')).toBe(0xe40c292c)
  })
  it('同一個 id 永遠是同一種動物', () => {
    expect(animalOf('demo0001')).toEqual(animalOf('demo0001'))
  })
  it('只會抽到現有的動物，毛色 0~2', () => {
    for (let i = 0; i < 200; i++) {
      const a = animalOf('id' + i)
      expect(ANIMALS).toContain(a.animal)
      expect(a.shade).toBeGreaterThanOrEqual(0)
      expect(a.shade).toBeLessThan(3)
    }
  })
  it('大量 id 時五種動物都會出現', () => {
    const seen = new Set(Array.from({ length: 200 }, (_, i) => animalOf('id' + i).animal))
    expect(seen.size).toBe(ANIMALS.length)
  })
})

describe('任務牆', () => {
  it('沒給等級或等級亂填，當作 B', () => {
    expect(gradeOf({}).k).toBe('B')
    expect(gradeOf({ grade: 'ZZ' }).k).toBe('B')
    expect(gradeOf(undefined).k).toBe('B')
    expect(gradeOf({ grade: 'SS' }).c).toBe(300)
  })
  it('排序：等級高的先，同等級未完成先，再依時間', () => {
    const list = [
      req({ id: 'c1', grade: 'C' }),
      req({ id: 'a-done', grade: 'A', status: 'done' }),
      req({ id: 'a-late', grade: 'A', at: '2026-12-05T00:00:00Z' }),
      req({ id: 'a-early', grade: 'A', at: '2026-12-02T00:00:00Z' }),
      req({ id: 'ss', grade: 'SS' }),
    ]
    expect(list.sort(byGrade).map(x => x.id)).toEqual(['ss', 'a-early', 'a-late', 'a-done', 'c1'])
  })
  it('openReqItems 拿掉已結案', () => {
    const d: ReqDoc = { items: [req({ id: '1' }), req({ id: '2', status: 'closed' }), req({ id: '3', status: 'done' })] }
    expect(openReqItems(d).map(x => x.id)).toEqual(['1', '3'])
    expect(openReqItems(undefined)).toEqual([])
  })
  it('金幣只算有 doneAt 的任務，依等級給分', () => {
    const reqs: Record<string, ReqDoc> = {
      u1: { items: [req({ grade: 'S', doneAt: 'x' }), req({ grade: 'S' })] },
      u2: { items: [req({ doneAt: 'x' }), req({ grade: 'SS', doneAt: 'x', status: 'closed' })] },
    }
    expect(coinsOf(reqs)).toBe(120 + 30 + 300)
  })
})

describe('科室清單', () => {
  it('內建六個 + 自己加的，「其他」永遠最後；重複、空白、跟內建撞名的濾掉', () => {
    expect(deptList()).toEqual([...BASE_DEPTS, '其他'])
    expect(deptList(['健康', '工作', '', '健康', '其他', '旅行'])).toEqual([...BASE_DEPTS, '健康', '旅行', '其他'])
  })
  it('刪掉的內建科室不在清單裡', () => {
    expect(deptList(['健康'], ['工作', '財務'])).toEqual(['遊戲', '副業', '家庭', '學習', '知識', '健康', '其他'])
  })
  it('內建科室用固定色，新科室依名字雜湊，同名永遠同色', () => {
    expect(deptColor('工作')).toBe(DEPTC['工作'])
    expect(deptColor('健康')).toBe(deptColor('健康'))
  })
  it('不在清單的案件算「其他」', () => {
    const list = deptList(['健康'])
    expect(deptOf('健康', list)).toBe('健康')
    expect(deptOf('亂寫', list)).toBe('其他')
    expect(deptOf(undefined, list)).toBe('其他')
  })
  it('新科室名稱檢查', () => {
    const list = deptList(['健康'])
    expect(deptNameError('旅行', list, 1)).toBe('')
    expect(deptNameError('', list, 1)).toMatch(/取個名字/)
    expect(deptNameError('一二三四五六七八九', list, 1)).toMatch(/8 個字/)
    expect(deptNameError('健康', list, 1)).toMatch(/已經有了/)
    expect(deptNameError('其他', list, 1)).toMatch(/已經有了/)
    expect(deptNameError('a/b', list, 1)).toMatch(/符號/)
    expect(deptNameError('旅行', list, MAX_CUSTOM_DEPTS)).toMatch(/最多/)
  })
  it('專案進度：已暫停的不算', () => {
    expect(stepProgress([{ status: '完成' }, { status: '進行中' }, { status: '已暫停' }])).toEqual({ done: 1, total: 2 })
    expect(stepProgress()).toEqual({ done: 0, total: 0 })
  })
  it('專案名稱不能有會讓 GitHub 出問題的符號', () => {
    expect(projectError('a/b', 'x', [])).toMatch(/符號/)
    expect(projectError('ok', 'x', [])).toBe('')
  })
  it('動態：現在做到哪、什麼時候完成', () => {
    const st = [
      { title: 'A', status: '完成', target: '2026-12-01' },
      { title: 'B', status: '進行中', target: '2026-12-20' },
      { title: 'C', status: '未進行' },
    ]
    expect(projectStatus(st, '2026-12-11')).toMatchObject({ now: '進行中：B', when: '預計 12/20 完成', done: 1, total: 3, late: false })
    expect(projectStatus(st, '2026-12-25')).toMatchObject({ late: true, when: '原訂 12/20 完成，已超過 5 天' })
    expect(projectStatus([{ title: 'A', status: '完成', target: '2026-12-01' }], '2026-12-25')).toMatchObject({ now: '步驟全部完成', when: '12/1 完成' })
    expect(projectStatus([{ title: 'X', status: '未進行' }])).toMatchObject({ now: '下一步：X', when: '還沒排完成日' })
    expect(projectStatus([])).toMatchObject({ now: '還沒有步驟' })
  })
  it('任務牆：越急等級越高', () => {
    const t = '2026-12-11'
    expect(urgencyGrade('2026-12-10', t).k).toBe('SS')
    expect(urgencyGrade('2026-12-13', t).k).toBe('S')
    expect(urgencyGrade('2026-12-17', t).k).toBe('A')
    expect(urgencyGrade('2026-12-24', t).k).toBe('B')
    expect(urgencyGrade('2026-12-25', t).k).toBe('C')
    expect(urgencyGrade(undefined, t).k).toBe('C')
    expect(dueText('2026-12-09', t)).toBe('超過 2 天')
    expect(dueText('2026-12-11', t)).toBe('今天要完成')
  })
  it('任務牆只抓進行中專案的未完成步驟，急的排前面；金幣照完成時記下的算', () => {
    const P = (id: string, status: 'open' | 'closed', steps: any[]) => ({ id, name: id, desc: '', status, createdAt: '', steps })
    const list = [
      P('a', 'open', [{ title: '慢', status: '未進行', target: '2026-12-30' }, { title: '急', status: '進行中', target: '2026-12-12' },
        { title: '完', status: '完成', coins: 60 }, { title: '停', status: '已暫停', target: '2026-12-01' }]),
      P('b', 'closed', [{ title: '結案的', status: '未進行', target: '2026-12-01', coins: 0 }]),
      P('c', 'open', [{ title: '過期', status: '未進行', target: '2026-12-01' }]),
    ]
    expect(projectTasks(list, '2026-12-11').map(x => x.s.title + x.g.k)).toEqual(['過期SS', '急S', '慢C'])
    expect(projectCoins(list)).toBe(60)
  })
  it('任務牆四欄 + 檔案室：今天完成的掛牆上，之前完成的收進檔案室', () => {
    const today = '2026-12-11'
    const at = (d: string) => new Date(d + 'T10:00:00').toISOString()
    const list = [{ id: 'a', name: 'A', desc: '', status: 'open' as const, createdAt: '', steps: [
      { title: '待做', status: '未進行' as const, target: '2026-12-20' },
      { title: '在做', status: '進行中' as const, target: '2026-12-15' },
      { title: '過期', status: '進行中' as const, target: '2026-12-05' },
      { title: '今天做完', status: '完成' as const, doneAt: at('2026-12-11'), coins: 120 },
      { title: '昨天做完', status: '完成' as const, doneAt: at('2026-12-10'), coins: 60 },
      { title: '早就做完', status: '完成' as const, target: '2026-11-01' },
    ] }]
    const b = wallBuckets(list, today)
    expect(b.todo.map(t => t.s.title)).toEqual(['待做'])
    expect(b.doing.map(t => t.s.title)).toEqual(['在做'])
    expect(b.late.map(t => t.s.title)).toEqual(['過期'])
    expect(b.done.map(t => t.s.title)).toEqual(['今天做完'])
    expect(archivedSteps(list, today).map(t => t.s.title)).toEqual(['昨天做完', '早就做完'])
  })
  it('repo 名稱', () => {
    expect(repoNameError('petty-cash_v2.1')).toBe('')
    expect(repoNameError('')).toMatch(/要有/)
    expect(repoNameError('零用金')).toMatch(/英文/)
    expect(repoNameError('..')).toMatch(/英文/)
    expect(suggestRepoName('SmartIT 語音報表')).toBe('smartit')
    expect(suggestRepoName('Bike Light v2')).toBe('bike-light-v2')
    expect(suggestRepoName('零用金系統')).toBe('')
  })
})
