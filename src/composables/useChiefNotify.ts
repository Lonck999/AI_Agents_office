// 科長請求合併時跳桌面通知（網頁開著才會跳；有問題的報告不通知）
import { ref, watch } from 'vue'
import type { ChiefReport } from '../domain/types'

const KEY = 'office:chief-notified'
const hasApi = typeof Notification !== 'undefined'
export const notifyState = ref<NotificationPermission | 'unsupported'>(hasApi ? Notification.permission : 'unsupported')

/** 請瀏覽器允許通知（要在使用者按按鈕時呼叫） */
export async function askNotify() {
  if (!hasApi || Notification.permission !== 'default') return
  notifyState.value = await Notification.requestPermission()
}

/** 監看報告：新的「請求合併」（同一個 PR 的同一版只通知一次）就跳通知，點通知打開那個科長 */
export function watchChiefRequests(list: () => ChiefReport[], open: (r: ChiefReport) => void) {
  const seen = new Set<string>(JSON.parse(localStorage.getItem(KEY) || '[]'))
  watch(list, rs => {
    const fresh = rs.filter(r => r.state === 'request' && !seen.has(r.id + '@' + r.sha))
    if (!fresh.length) return
    fresh.forEach(r => seen.add(r.id + '@' + r.sha))
    localStorage.setItem(KEY, JSON.stringify([...seen].slice(-200)))
    if (!hasApi || Notification.permission !== 'granted') return
    for (const r of fresh) {
      const n = new Notification(`${r.dept}科長：${r.repo} #${r.number} 可以合併了`, { body: r.title, tag: r.id })
      n.onclick = () => { window.focus(); open(r); n.close() }
    }
  })
}
