// 辦公室的 agent 用局長本機裝的 skill（2026-12-28 局長決定）
//   - 掃 ~/.claude/skills（或 CLAUDE_CONFIG_DIR/skills）有哪些 skill；每個 skill 適合哪些角色，局長在 1F 服務大廳勾（存在本機設定）
//   - SA 切小功能時，只能從那個角色勾過的 skill 裡指派
//   - 開工時只把指派到的 skill 交給 agent：暫存一個 plugin 資料夾，裡面 symlink 到那幾個 skill，--plugin-dir 載入，
//     再 --add-dir 每個 skill 的真實位置（--restricted 只讓檔案工具讀工作資料夾和 --add-dir，references/ 才讀得到）
//   - 沒指派的 skill、局長的 CLAUDE.md、外掛、hook、MCP 都不會載入（--restricted＋--strict-mcp-config，2026-12-28 實測）
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DevRole } from '../src/domain/types.ts'

export interface SkillInfo { name: string; description: string; path: string }
/** 角色勾選：skill 名稱 → 適合的角色 */
export type SkillRoles = Record<string, DevRole[]>
export const SKILL_ROLES: DevRole[] = ['design', 'db', 'be', 'fe', 'qa']
/** 交給 agent 時的 plugin 名稱：skill 叫用時是「office:名稱」 */
export const PLUGIN = 'office'

export const skillsHome = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills')

/** SKILL.md 開頭的 name、description（只讀單行的值，夠用了） */
export function frontOf(md: string) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const get = (k: string) => {
    const lines = m?.[1].split(/\r?\n/) || [], i = lines.findIndex(l => l.startsWith(`${k}:`))
    if (i < 0) return ''
    const v = lines[i].slice(k.length + 1).trim()
    if (!/^[>|][+-]?$/.test(v)) return v.replace(/^["']|["']$/g, '')
    // YAML 的 > 或 |：接下來縮排的幾行
    const body: string[] = []
    for (const l of lines.slice(i + 1)) { if (l && !/^\s/.test(l)) break; body.push(l.trim()) }
    return body.join(v[0] === '>' ? ' ' : '\n').trim()
  }
  return { name: get('name'), description: get('description') }
}

/** 本機裝了哪些 skill（資料夾名稱為準；壞掉的 symlink、沒有 SKILL.md 的跳過） */
export function listSkills(home = skillsHome()): SkillInfo[] {
  let names: string[] = []
  try { names = readdirSync(home) } catch { return [] }
  return names.filter(n => !n.startsWith('.') && /^[\w.-]+$/.test(n)).flatMap(n => {
    try {
      const path = realpathSync(join(home, n)), md = readFileSync(join(path, 'SKILL.md'), 'utf8')
      return [{ name: n, description: frontOf(md).description.slice(0, 300), path }]
    } catch { return [] }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

/** 每個角色可以用的 skill（局長勾過、本機也真的有的） */
export function allowedByRole(installed: SkillInfo[], roles: SkillRoles): Record<DevRole, SkillInfo[]> {
  const out = Object.fromEntries(SKILL_ROLES.map(r => [r, [] as SkillInfo[]])) as Record<DevRole, SkillInfo[]>
  for (const s of installed) for (const r of roles[s.name] || []) if (out[r]) out[r].push(s)
  return out
}

/** 只留這個角色可以用的 skill（SA 亂寫的名稱丟掉），最多 5 個 */
export function pickSkills(raw: unknown, allowed: SkillInfo[]): string[] | undefined {
  const ok = new Set(allowed.map(s => s.name))
  const list = [...new Set((Array.isArray(raw) ? raw : []).map(x => (typeof x === 'string' ? x.replace(/^office:/, '').trim() : '')).filter(x => ok.has(x)))].slice(0, 5)
  return list.length ? list : undefined
}

/** 開工前把指派的 skill 包成暫存 plugin；回傳要加的參數和收尾 */
export function skillPlugin(names: string[] = [], installed: SkillInfo[] = listSkills()): { args: string[]; names: string[]; cleanup: () => void } {
  const use = installed.filter(s => names.includes(s.name) && existsSync(join(s.path, 'SKILL.md')))
  if (!use.length) return { args: [], names: [], cleanup: () => {} }
  const dir = mkdtempSync(join(tmpdir(), 'office-skills-'))
  mkdirSync(join(dir, '.claude-plugin')); mkdirSync(join(dir, 'skills'))
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: PLUGIN, version: '0.0.0', description: '這次指派的 skill' }))
  for (const s of use) symlinkSync(s.path, join(dir, 'skills', s.name))
  return {
    args: ['--plugin-dir', dir, ...use.flatMap(s => ['--add-dir', s.path])],
    names: use.map(s => s.name),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/** 加在提示詞最後：明講要用哪幾個（讓 AI 自己決定時，常常不會打開 skill） */
export function skillNote(names: string[], installed: SkillInfo[] = []) {
  if (!names.length) return ''
  const where = names.map(n => installed.find(s => s.name === n)).filter((s): s is SkillInfo => !!s).map(s => `${PLUGIN}:${s.name} → ${s.path}`)
  return `\n\n這次指派給你的 skill：${names.map(n => `${PLUGIN}:${n}`).join('、')}。開工前先用 Skill 工具載入，照裡面的做法做；跟上面的規則衝突時，以上面的規則為準。${where.length ? `skill 提到的附屬檔案（references/ 等）用 Read 讀這些位置：\n${where.join('\n')}` : ''}`
}
