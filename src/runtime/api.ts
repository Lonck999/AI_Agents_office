// 呼叫本機後端（server/index.ts）。寫入一律帶 x-office 標頭，後端靠這個擋掉別的網站偷送的請求
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch('/api' + path, {
    method, headers: { 'x-office': '1', ...(body !== undefined && { 'content-type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `後端回 ${r.status}`)
  return j as T
}
