import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allowedByRole, frontOf, listSkills, pickSkills, skillNote, skillPlugin } from './skills.ts'

describe('局長本機的 skill（2026-12-28）', () => {
  const home = mkdtempSync(join(tmpdir(), 'office-skills-home-'))
  const put = (n: string, md: string) => { mkdirSync(join(home, n), { recursive: true }); writeFileSync(join(home, n, 'SKILL.md'), md) }
  put('vue', '---\nname: vue\ndescription: "Vue 3 Composition API"\n---\n# vue')
  put('game-feel', '---\nname: game-feel\ndescription: 打擊感\n---\n')
  mkdirSync(join(home, 'empty')) // 沒有 SKILL.md
  const real = mkdtempSync(join(tmpdir(), 'office-skill-real-')); writeFileSync(join(real, 'SKILL.md'), '---\nname: linked\ndescription: 連結過來的\n---\n')
  symlinkSync(real, join(home, 'linked'))

  it('讀 SKILL.md 的 name、description', () => {
    expect(frontOf('---\nname: a\ndescription: \'b c\'\n---\nx')).toEqual({ name: 'a', description: 'b c' })
    expect(frontOf('no front')).toEqual({ name: '', description: '' })
    expect(frontOf('---\nname: a\ndescription: >-\n  第一行\n  第二行\nother: x\n---\n')).toEqual({ name: 'a', description: '第一行 第二行' })
  })
  it('列出本機 skill：跳過沒有 SKILL.md 的，symlink 用真實位置', () => {
    const l = listSkills(home)
    expect(l.map(s => s.name)).toEqual(['game-feel', 'linked', 'vue'])
    expect(l.find(s => s.name === 'vue')!.description).toBe('Vue 3 Composition API')
    expect(l.find(s => s.name === 'linked')!.path).not.toContain(home)
    expect(listSkills(join(home, 'nope'))).toEqual([])
  })
  it('角色勾選 → 每個角色可以用的；SA 指派只留可以用的', () => {
    const by = allowedByRole(listSkills(home), { vue: ['fe'], 'game-feel': ['fe', 'design'], gone: ['be'] })
    expect(by.fe.map(s => s.name)).toEqual(['game-feel', 'vue'])
    expect(by.be).toEqual([])
    expect(pickSkills(['office:vue', 'vue', 'x', 3], by.fe)).toEqual(['vue'])
    expect(pickSkills([], by.fe)).toBeUndefined()
  })
  it('暫存 plugin 只放指派的 skill；收尾會刪掉', () => {
    const p = skillPlugin(['vue', 'nope'], listSkills(home))
    expect(p.names).toEqual(['vue'])
    const dir = p.args[1]
    expect(JSON.parse(readFileSync(join(dir, '.claude-plugin/plugin.json'), 'utf8')).name).toBe('office')
    expect(lstatSync(join(dir, 'skills/vue')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(dir, 'skills/game-feel'))).toBe(false)
    expect(p.args).toEqual(['--plugin-dir', dir, '--add-dir', listSkills(home).find(s => s.name === 'vue')!.path])
    p.cleanup(); expect(existsSync(dir)).toBe(false)
    expect(skillPlugin([], listSkills(home)).args).toEqual([])
  })
  it('提示詞明講要載入哪幾個', () => {
    expect(skillNote(['vue'])).toContain('office:vue')
    expect(skillNote(['vue'], listSkills(home))).toContain(`office:vue → ${listSkills(home).find(s => s.name === 'vue')!.path}`)
    expect(skillNote([])).toBe('')
  })
})
