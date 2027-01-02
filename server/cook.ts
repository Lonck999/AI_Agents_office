// 廚師（家庭科的值班角色）：帳本是外面的程式（預設 ~/home-kitchen/cook.py），有變就把內容放進 cook 文件給畫面看
//   記食譜、記做菜檢討由遙控的 Claude Code 做；這裡只讀，不發通知
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CookDoc, Recipe } from '../src/domain/types.ts'
import type { KeeperDeps } from './keeper.ts'

export const cookDir = () => process.env.OFFICE_COOK || join(homedir(), 'home-kitchen')
export interface CookDeps extends Pick<KeeperDeps, 'run' | 'version' | 'log'> { save(doc: CookDoc): void }

export function createCook(d: CookDeps) {
  const log = d.log || (s => console.log('[cook] ' + s))
  let seen: string | null = null, busy = false
  async function check() {
    if (busy) return
    busy = true
    try {
      const v = d.version()
      if (v === null || v === seen) return
      const { recipes } = JSON.parse(await d.run(['json'])) as { recipes: Recipe[] }
      d.save({ recipes, updatedAt: new Date().toISOString() })
      seen = v
    } catch (e) { log((e as Error).message) } finally { busy = false }
  }
  function start() { void check(); setInterval(() => { void check() }, 60_000).unref() }
  return { check, start }
}
