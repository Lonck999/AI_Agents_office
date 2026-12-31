// 第 2 階段的工作資料夾：data/work/<repo>/main 是 clone，每個角色一個 git worktree（data/work/<repo>/<角色>）
//   規格先 commit 到整合分支，各角色從整合分支開自己的分支；commit、merge 都由這裡做（AI 不碰 git 寫入）
//   commit 的作者固定用「<科室>科 <角色>」和不存在的信箱，不會用到使用者自己的 git 設定和 email
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DevRole } from '../src/domain/types.ts'
import { run } from './run.ts'

export const ROLE_BRANCH: Record<DevRole, string> = { design: 'feat/design', db: 'feat/db', be: 'feat/api', fe: 'feat/web', qa: 'feat/qa' }
const BOT_EMAIL = 'office-ai@users.noreply.localhost'

/** repo 名稱只留安全字元（當資料夾名稱用） */
export const safeName = (full: string) => full.replace(/[^\w.-]+/g, '_')

export function createWorkspace(dataDir: string) {
  const rootOf = (full: string) => join(dataDir, 'work', safeName(full))
  const mainOf = (full: string) => join(rootOf(full), 'main')
  const dirOf = (full: string, role: DevRole | 'spec') => join(rootOf(full), role)
  const git = (cwd: string, args: string[], timeout = 120000) => run('git', args, { cwd, timeout })
  const must = async (cwd: string, args: string[], timeout?: number) => {
    const r = await git(cwd, args, timeout)
    if (!r.ok) throw new Error(`git ${args[0]} 失敗：` + (r.err || r.out).trim().slice(0, 300))
    return r.out.trim()
  }
  const who = (dept: string, name: string) => ['-c', `user.name=${dept}科 ${name}`, '-c', `user.email=${BOT_EMAIL}`]

  return {
    dirOf, mainOf,
    /** clone（第一次）＋ 從最新的 main 開整合分支（已經有就沿用） */
    async ensure(full: string, integration: string) {
      const main = mainOf(full)
      if (!existsSync(join(main, '.git'))) {
        mkdirSync(rootOf(full), { recursive: true })
        const r = await run('gh', ['repo', 'clone', full, main], { timeout: 300000 })
        if (!r.ok) throw new Error('clone 失敗：' + (r.err || r.out).trim().slice(0, 300))
      }
      // 每個 worktree 都會裝套件：專案就算忘了寫 .gitignore 也不要 commit 進去
      const ex = join(main, '.git', 'info', 'exclude')
      mkdirSync(join(main, '.git', 'info'), { recursive: true })
      const had = existsSync(ex) ? readFileSync(ex, 'utf8').split('\n') : []
      for (const x of ['node_modules/', '.godot/', '.office-shots/']) if (!had.includes(x)) appendFileSync(ex, `\n${x}\n`)
      await must(main, ['fetch', 'origin'])
      const has = (await git(main, ['rev-parse', '--verify', '--quiet', integration])).ok
      if (!has) await must(main, ['branch', integration, 'origin/main'])
      return main
    },
    /** 角色（或訂規格用的 spec）自己的 worktree；分支從整合分支開 */
    async worktree(full: string, role: DevRole | 'spec', integration: string) {
      const dir = dirOf(full, role)
      if (existsSync(join(dir, '.git'))) return dir
      const branch = role === 'spec' ? integration : ROLE_BRANCH[role]
      if (role === 'spec') await must(mainOf(full), ['worktree', 'add', dir, integration])
      else await must(mainOf(full), ['worktree', 'add', '-B', branch, dir, integration])
      return dir
    },
    /** 從整合分支最新版重新開始（測試員用：不留下任何東西） */
    async fresh(full: string, role: DevRole, integration: string) {
      const dir = await this.worktree(full, role, integration)
      await must(dir, ['checkout', '-q', '-f', '-B', ROLE_BRANCH[role], integration])
      await must(dir, ['clean', '-fdq'])
      return dir
    },
    async head(dir: string) { return must(dir, ['rev-parse', '--short', 'HEAD']) },
    async fullHead(dir: string) { return must(dir, ['rev-parse', 'HEAD']) },
    /** 開始新的一批（修 bug、加功能）：所有 worktree 換到新的整合分支，上一批沒 commit 的殘留丟掉 */
    async reset(full: string, integration: string) {
      for (const role of ['spec', 'design', 'db', 'be', 'fe', 'qa'] as const) {
        const dir = dirOf(full, role)
        if (!existsSync(join(dir, '.git'))) continue
        await must(dir, ['checkout', '-q', '-f', ...(role === 'spec' ? [integration] : ['-B', ROLE_BRANCH[role], integration])])
        await must(dir, ['clean', '-fdq'])
      }
    },
    /** AI 改了、還沒 commit 的檔案（改名算刪一個加一個） */
    async pending(dir: string) {
      await must(dir, ['add', '-A'])
      return (await must(dir, ['diff', '--cached', '--name-only', '--no-renames', '-z'])).split('\0').filter(Boolean)
    },
    /** 這幾個檔案還原成上一次 commit 的樣子（新加的就拿掉） */
    async undo(dir: string, files: string[]) {
      if (files.length) await must(dir, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...files])
    },
    /** 把 AI 改的東西 commit 起來；沒改就回 null */
    async commit(dir: string, dept: string, name: string, msg: string) {
      await must(dir, ['add', '-A'])
      if ((await git(dir, ['diff', '--cached', '--quiet'])).ok) return null
      await must(dir, [...who(dept, name), 'commit', '-q', '-m', msg])
      return must(dir, ['rev-parse', '--short', 'HEAD'])
    },
    /** 把別的分支拉進來（串接、合回整合分支）；有衝突就放棄這次 merge，回報衝突的檔案 */
    async merge(dir: string, dept: string, name: string, from: string) {
      const r = await git(dir, [...who(dept, name), 'merge', '--no-edit', from])
      if (r.ok) return { ok: true as const }
      const files = (await git(dir, ['diff', '--name-only', '--diff-filter=U'])).out.trim().split('\n').filter(Boolean)
      await git(dir, ['merge', '--abort'])
      return { ok: false as const, conflicts: files, error: (r.err || r.out).trim().slice(0, 300) }
    },
    /** 把 GitHub 上這個分支的最新版拉進來（可能有人直接推到 PR 上） */
    async pull(full: string, dir: string, dept: string, branch: string) {
      await must(mainOf(full), ['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
      const r = await this.merge(dir, dept, 'SA', `origin/${branch}`)
      if (!r.ok) throw new Error(`拉 GitHub 上的 ${branch} 有衝突：${r.conflicts.join('、') || r.error}`)
    },
    /** 最近一次 commit 改了哪些檔案 */
    async changed(dir: string) {
      return (await git(dir, ['show', '--name-only', '--format=', 'HEAD'])).out.trim().split('\n').filter(Boolean).slice(0, 30)
    },
  }
}
export type Workspace = ReturnType<typeof createWorkspace>
