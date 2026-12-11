import { describe, expect, it } from 'vitest'
import { createTextMask, maskText } from './useTextMask'

const tick = () => new Promise(r => setTimeout(r, 0))

describe('上鎖時的字變問號', () => {
  it('中文變全形？、英數變半形?，空白保留', () => {
    expect(maskText('局長室 14 位')).toBe('？？？ ?? ？')
  })
  it('遮住、之後新增或改掉的字也遮，解鎖後還原成最新的內容；data-nomask 不遮', async () => {
    document.body.innerHTML = '<div id="app"><p>工作 3 位</p><input placeholder="科室名稱"><section data-nomask><p>輸入密碼</p></section></div>'
    const app = document.getElementById('app')!
    const m = createTextMask(app)
    m.on()
    const p = app.querySelector('p')!
    expect(p.textContent).toBe('？？ ? ？')
    expect(app.querySelector('input')!.getAttribute('placeholder')).toBe('？？？？')
    expect(app.querySelector('section')!.textContent).toBe('輸入密碼')

    p.firstChild!.nodeValue = '副業 2 位' // 像 Vue 更新文字
    const span = document.createElement('span'); span.textContent = '新的'; app.append(span)
    await tick()
    expect(p.textContent).toBe('？？ ? ？')
    expect(span.textContent).toBe('？？')

    m.off()
    expect(p.textContent).toBe('副業 2 位')
    expect(span.textContent).toBe('新的')
    expect(app.querySelector('input')!.getAttribute('placeholder')).toBe('科室名稱')
  })
})
