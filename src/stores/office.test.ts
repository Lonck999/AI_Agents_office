// store 整合測試：接本機假 runtime（localStorage 版 db），走跟畫面一樣的讀寫路徑
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { activeItems } from '../domain/rules'

const flush = () => new Promise(r => setTimeout(r, 0))
const mockDb = () => JSON.parse(localStorage.getItem('bear-office:mockdb') || '{}')

async function setup() {
  const { mockRuntime } = await import('../runtime/mock') // 每次測試重新載入，拿到乾淨的 seed 資料
  window.claude = mockRuntime
  const { useOfficeStore } = await import('./office')
  const S = useOfficeStore()
  const { owner } = await S.connect()
  await flush()
  return { S, owner }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.resetModules()
  setActivePinia(createPinia())
})

describe('連線', () => {
  it('擁有者連上後是局長，拿到 seed 的 16 位承辦人', async () => {
    const { S, owner } = await setup()
    expect(owner).toBe(true)
    expect(S.status).toBe('ready')
    expect(S.myKey).toBe('host')
    expect(S.isHost).toBe(true)
    expect(S.hostM.items).toHaveLength(16)
    expect(S.memberName(S.hostM)).toBe('本機局長')
  })
  it('沒有 runtime 時是離線狀態', async () => {
    window.claude = undefined
    const { useOfficeStore } = await import('./office')
    const S = useOfficeStore()
    expect(await S.connect()).toEqual({ owner: false })
    expect(S.status).toBe('offline')
  })
})

describe('門禁', () => {
  it('還沒設密碼：門算開著，看得到案件標題', async () => {
    const { S } = await setup()
    expect(S.doorState).toBe('unset')
    expect(S.isUnlocked).toBe(true)
    expect(S.hostM.items[0].title).toBeTruthy()
  })
  it('設密碼 → 開門；上鎖後標題藏起來；密碼對才開', async () => {
    const { S } = await setup()
    expect(await S.setPin('1234')).toBe('')
    await flush()
    expect(S.doorState).toBe('open')

    S.setUnlocked(false)
    expect(S.doorState).toBe('locked')
    expect(S.hostM.items.every(x => !x.title)).toBe(true)

    expect(await S.checkPin('0000')).toBe('密碼不對。')
    expect(S.doorState).toBe('locked')
    expect(await S.checkPin('1234')).toBe('')
    expect(S.doorState).toBe('open')
    expect(S.hostM.items[0].title).toBeTruthy()
  })
  it('密碼只存雜湊，不存明碼', async () => {
    const { S } = await setup()
    await S.setPin('1234')
    const lock = mockDb()['data/users/u_local_dev'].lock
    expect(lock.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(lock)).not.toContain('1234')
  })
  it('連錯 5 次要冷卻', async () => {
    const { S } = await setup()
    await S.setPin('1234')
    for (let i = 0; i < 5; i++) await S.checkPin('0000')
    expect(await S.checkPin('1234')).toMatch(/30 秒/)
  })
})

describe('案件寫入', () => {
  // 回歸測試：store 讀出來的是 reactive Proxy，沒先轉純物件會在 structuredClone 時寫入失敗
  it('撤案寫得進去，在職人數少一位', async () => {
    const { S } = await setup()
    const before = activeItems(S.hostM).length
    expect(await S.setItemStatus('demo0001', 'dismissed')).toBe(true)
    await flush()
    expect(activeItems(S.hostM)).toHaveLength(before - 1)
  })
  it('公開那份只有 id/種類/狀態，沒有標題和科室', async () => {
    const { S } = await setup()
    await S.setItemStatus('demo0001', 'confirmed')
    const pub = mockDb().desk.host.items
    expect(pub).toHaveLength(16)
    for (const x of pub) {
      expect(x).not.toHaveProperty('title')
      expect(x).not.toHaveProperty('dept')
    }
    const priv = mockDb()['data/users/u_local_dev'].desk.items
    expect(priv.find((x: { id: string }) => x.id === 'demo0001')).toMatchObject({ status: 'confirmed', dept: '副業' })
  })
  it('手動新增案件', async () => {
    const { S } = await setup()
    expect(await S.addItem({ kind: 'chat', title: '新案件', dept: '家庭' })).toBe(true)
    await flush()
    expect(S.hostM.items).toHaveLength(17)
    expect(S.hostM.items.at(-1)).toMatchObject({ title: '新案件', status: 'pending', manual: true })
  })
})

describe('交流區', () => {
  it('留言會出現在 visibleMsgs；靜音的人看不到', async () => {
    const { S } = await setup()
    expect(await S.sendMsg({ to: 'all', as: 'me', text: 'hello' })).toBe(true)
    await flush()
    expect(S.visibleMsgs.map(x => x.text)).toEqual(['hello'])
    S.setMuted('host', true)
    expect(S.visibleMsgs).toEqual([])
  })
  it('每天送禮上限 3 次', async () => {
    const { S } = await setup()
    for (let i = 0; i < 3; i++) { expect(await S.sendEvent('gift', 'host', 'cake')).toBe(true); await flush() }
    expect(await S.sendEvent('gift', 'host', 'cake')).toBe(false)
    expect(S.recentEvents(1).filter(x => x.type === 'gift')).toHaveLength(3)
  })
  it('沒選對象不能互動', async () => {
    const { S } = await setup()
    expect(await S.sendEvent('hello', 'all')).toBe(false)
  })
})

describe('任務牆', () => {
  it('訪客預覽發任務 → 局長看得到 → 完成後賺金幣', async () => {
    const { S } = await setup()
    S.setPreview(true)
    expect(S.isHost).toBe(false)
    expect(S.reqKey).toBe('u_local_dev')
    expect(await S.sendRequest({ nick: '小明', email: '', text: '幫我查資料', grade: 'S' })).toBe(true)
    await flush()
    expect(S.waitingCount).toBe(1)
    const it0 = S.reqs.u_local_dev.items[0]
    expect(it0).toMatchObject({ text: '幫我查資料', grade: 'S', status: 'waiting' })

    S.setPreview(false)
    await S.setReqStatus('u_local_dev', it0.id, { status: 'done', doneAt: new Date().toISOString() })
    await flush()
    expect(S.waitingCount).toBe(0)
    expect(S.coinsEarned).toBe(120)
  })
})

describe('新增樓層', () => {
  it('新增科室：存進私人資料，清單多一個，公開資料沒有', async () => {
    const { S } = await setup()
    expect(await S.addDept('  健康 ')).toBe('')
    await flush()
    expect(S.deptList).toEqual(['工作', '遊戲', '副業', '家庭', '學習', '財務', '知識', '健康', '其他'])
    expect(mockDb()['data/users/u_local_dev'].floors.depts).toEqual(['健康'])
    expect(JSON.stringify(mockDb().desk)).not.toContain('健康')
  })
  it('撞名或空白會擋下來', async () => {
    const { S } = await setup()
    expect(await S.addDept('工作')).toMatch(/已經有了/)
    expect(await S.addDept('   ')).toMatch(/取個名字/)
  })
  it('每層都能刪（內建的也行），承辦人搬到「其他」，加回來就搬回去', async () => {
    const { S } = await setup()
    const n = S.deptStaff('工作')
    expect(n).toBeGreaterThan(0)
    expect(await S.removeDept('工作')).toBe('')
    await flush()
    expect(S.deptList).not.toContain('工作')
    expect(S.deptStaff('其他')).toBe(n)
    expect(S.hostM.items.filter(x => x.dept === '工作')).toHaveLength(n) // 案件本身沒動
    expect(mockDb()['data/users/u_local_dev'].floors.hidden).toEqual(['工作'])

    expect(await S.addDept('工作')).toBe('')
    await flush()
    expect(S.deptList.slice(0, 1)).toEqual(['工作'])
    expect(S.deptStaff('工作')).toBe(n)
  })
  it('自己加的科室刪掉就不見；「其他」不能刪', async () => {
    const { S } = await setup()
    await S.addDept('健康')
    expect(await S.removeDept('健康')).toBe('')
    await flush()
    expect(S.deptList).not.toContain('健康')
    expect(await S.removeDept('其他')).toMatch(/不能刪/)
  })
  it('專案：新建要有名稱和說明、不能重名；結案、重新開啟、連上 GitHub', async () => {
    const { S } = await setup()
    expect(await S.addProject('  ', '說明')).toMatch(/名稱/)
    expect(await S.addProject('熊熊專案', '')).toMatch(/說明/)
    expect(await S.addProject('熊熊專案', '做一個辦公室')).toBe('')
    expect(await S.addProject('熊熊專案', '再一次')).toMatch(/已經有/)
    await flush()
    const p = S.projects[0]
    expect(p).toMatchObject({ name: '熊熊專案', desc: '做一個辦公室', status: 'open' })
    expect(mockDb()['data/users/u_local_dev'].projects.list).toHaveLength(1)

    expect(await S.requestGithub(p.id)).toBe('')
    expect(S.projects[0].github).toEqual({ state: 'requested' })
    expect(await S.closeProject(p.id)).toBe('')
    expect(S.projects[0].status).toBe('closed')
    expect(S.projects[0].closedAt).toBeTruthy()
    expect(await S.reopenProject(p.id)).toBe('')
    expect(S.projects[0].status).toBe('open')
    expect(S.projects[0].closedAt).toBeUndefined()
  })
  it('任務牆按完成：照當下等級入帳、標記要推回 GitHub', async () => {
    const { S } = await setup()
    await S.addProject('熊熊專案', '說明')
    const p = S.projects[0]
    const soon = new Date(Date.now() + 864e5).toISOString().slice(0, 10)
    S.projects[0] = { ...p, steps: [{ title: '做 A', status: '進行中', target: soon }] }
    const before = S.coinsEarned
    expect(await S.completeStep(p.id, 0)).toBe('')
    const s0 = S.projects[0].steps![0]
    expect(s0).toMatchObject({ status: '完成', coins: 120, push: true })
    expect(s0.doneAt).toBeTruthy()
    expect(S.coinsEarned).toBe(before + 120)
  })
})
