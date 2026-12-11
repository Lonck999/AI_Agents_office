import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createConfig, publicConfig } from './config.ts'
import { createStore } from './store.ts'
import { guessStatus, toStepStatus } from './github.ts'

const dir = () => mkdtempSync(join(tmpdir(), 'office-test-'))

describe('本機後端', () => {
  it('資料庫寫進 JSON 檔、重開讀得回來、會通知變更', () => {
    const d = dir()
    const s = createStore(d)
    const seen: string[] = []
    s.onChange((p, id) => seen.push(p + '/' + id))
    s.set('data/users/local', 'projects', { list: [1] })
    expect(seen).toEqual(['data/users/local/projects'])
    expect(createStore(d).get('data/users/local', 'projects')).toEqual({ list: [1] })
  })
  it('設定檔權限 600，給網頁的版本不露出 API key', () => {
    const d = dir()
    const c = createConfig(d)
    c.update(x => ({ ...x, keys: { anthropic: 'sk-ant-secret-1234' } }))
    expect(statSync(join(d, 'config.json')).mode & 0o777).toBe(0o600)
    const pub = JSON.stringify(publicConfig(c.get()))
    expect(pub).not.toContain('secret')
    expect(pub).toContain('••••1234')
    expect(JSON.parse(readFileSync(join(d, 'config.json'), 'utf8')).keys.anthropic).toBe('sk-ant-secret-1234')
  })
  it('GitHub 狀態欄位中英文都認得', () => {
    expect(guessStatus(['Todo', 'In Progress', 'Done'])).toEqual({ todo: 'Todo', doing: 'In Progress', done: 'Done' })
    expect(guessStatus(['未進行', '進行中', '完成', '已暫停'])).toEqual({ todo: '未進行', doing: '進行中', done: '完成', paused: '已暫停' })
    expect(guessStatus(['A', 'B'])).toBeNull()
    const s = { todo: 'Todo', doing: 'In Progress', done: 'Done' }
    expect(toStepStatus('Done', s)).toBe('完成')
    expect(toStepStatus('In Progress', s)).toBe('進行中')
    expect(toStepStatus(undefined, s)).toBe('未進行')
  })
})
