// 本機假資料：每個科室放幾位承辦人，方便看畫面
const DEPTS = ['工作', '副業', '家庭', '學習', '財務', '知識']
const KINDS = ['code', 'chat'] as const

export function seed(me: string) {
  const now = Date.now()
  const items = Array.from({ length: 16 }, (_, i) => {
    const dept = DEPTS[i % DEPTS.length]
    return {
      id: 'demo' + String(i).padStart(4, '0'),
      kind: KINDS[i % 2],
      status: i === 0 ? 'running' : 'pending',
      updated: new Date(now - (i * 13 % 200) * 3600e3).toISOString(),
      title: `${dept}範例案件 ${i + 1}`,
      dept,
    }
  })
  const pub = items.map(({ id, kind, status, updated }) => ({ id, kind, status, updated, manual: false }))
  return {
    members: { host: { nick: '本機局長', joinedAt: new Date(now).toISOString() } },
    desk: { host: { items: pub, updatedAt: new Date(now).toISOString() } },
    lounge: {},
    requests: {},
    [`data/users/${me}`]: { desk: { items, updatedAt: new Date(now).toISOString() } },
  } as Record<string, Record<string, unknown>>
}
