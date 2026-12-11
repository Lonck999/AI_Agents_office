// 上鎖時把畫面上所有的字換成問號：中文／全形字 → 「？」，英數 → 「?」（寬度差不多，版面不會跳）
// 做法：監看 DOM，文字節點和 placeholder 一出現就換掉，原文記在旁邊；解鎖時再換回來。
// Vue 之後改了文字也會被監看到，原文會跟著更新，所以解鎖後看到的永遠是最新的內容。
// 有 data-nomask 的區塊（門禁輸入框那個視窗）不換，不然沒辦法輸入密碼。
export const maskText = (s: string) => s.replace(/\S/g, c => (c.charCodeAt(0) < 128 ? '?' : '？'))

export function createTextMask(root: Element) {
  const text = new Map<Text, string>() // 被換掉的文字節點 → 原文
  const ph = new Map<Element, string>() // 被換掉的 placeholder → 原文
  let mo: MutationObserver | null = null

  const skip = (n: Node) => {
    const el = n.nodeType === 1 ? (n as Element) : n.parentElement
    return !el || !!el.closest('[data-nomask],script,style')
  }
  function maskNode(t: Text) {
    const v = t.nodeValue || ''
    const prev = text.get(t)
    if (prev != null && v === maskText(prev)) return // 是我們自己換上去的
    if (skip(t) || !v.trim()) { if (prev != null) text.delete(t); return }
    text.set(t, v)
    t.nodeValue = maskText(v)
  }
  function maskPh(el: Element) {
    const v = el.getAttribute('placeholder')
    const prev = ph.get(el)
    if (v == null || (prev != null && v === maskText(prev)) || skip(el)) return
    ph.set(el, v)
    el.setAttribute('placeholder', maskText(v))
  }
  function walk(n: Node) {
    if (n.nodeType === 3) return maskNode(n as Text)
    if (n.nodeType !== 1) return
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
    for (let c: Node | null = n; c; c = w.nextNode()) {
      if (c.nodeType === 3) maskNode(c as Text)
      else if ((c as Element).hasAttribute('placeholder')) maskPh(c as Element)
    }
  }
  function on() {
    if (mo) return
    walk(root)
    mo = new MutationObserver(list => {
      for (const r of list) {
        if (r.type === 'characterData') maskNode(r.target as Text)
        else if (r.type === 'attributes') maskPh(r.target as Element)
        else r.addedNodes.forEach(walk)
      }
    })
    mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder'] })
  }
  function off() {
    mo?.disconnect(); mo = null
    text.forEach((v, t) => { if (t.nodeValue === maskText(v)) t.nodeValue = v })
    ph.forEach((v, el) => { if (el.getAttribute('placeholder') === maskText(v)) el.setAttribute('placeholder', v) })
    text.clear(); ph.clear()
  }
  return { on, off }
}
