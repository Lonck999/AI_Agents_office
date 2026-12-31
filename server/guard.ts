// commit 前後由程式檢查的兩條規矩（2026-12-31 局長同意）：以前只寫在提示詞裡，AI 會漏掉
//   1. 只能改自己的資料夾：動到「這次也有人負責」的別人資料夾，後端直接還原，不會 commit 進去
//   2. 不能把測試改鬆：自己資料夾的測試數、檢查數變少，或多了 skip／only，就退回去補；真的該刪的要局長說可以
import type { DevRole } from '../src/domain/types.ts'
import { run } from './run.ts'

const TEST_FILE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.(py|gd)$|_test\.(py|gd)$/
const TESTS = /\b(?:it|test)(?:\.(?:each|concurrent|fails)\b[^(`]*)?\s*[(`]|\b(?:func|def)\s+test_\w+/g
const CHECKS = /\bexpect(?:\.soft)?\s*\(|\bassert(?:\.\w+)*\s*\(|^\s*assert\s/g
const SKIPS = /\b(?:it|test|describe)(?:\.\w+)*\.(?:skip|only|fixme)\b|\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(/g

/** 整理測試時少一兩個檢查很常見（過去的 commit 看過），不算 */
const SLACK = 2

export interface TestCount { tests: number; checks: number; skips: number }
/** 局長回覆裡有這句才放行 */
export const allowsTestChange = (hint: string) => /可以改測試/.test(hint) && !/不可以改測試/.test(hint)

/** `git grep -n` 的輸出（<版本>:<路徑>:<行號>:<內容>）→ 測試、檢查、跳過各幾個；只算測試檔，整行註解不算 */
export function countTests(grep: string): TestCount {
  const n: TestCount = { tests: 0, checks: 0, skips: 0 }
  for (const l of grep.split('\n')) {
    const m = /^[^:]+:(.+?):\d+:(.*)$/.exec(l)
    if (!m || !TEST_FILE.test(m[1]) || /^\s*(\/\/|\*|\/\*|#)/.test(m[2])) continue
    n.skips += m[2].match(SKIPS)?.length || 0
    n.tests += m[2].match(TESTS)?.length || 0
    n.checks += m[2].match(CHECKS)?.length || 0
  }
  return n
}

/** 測試有沒有變鬆；沒有就回 '' */
export function loosened(was: TestCount, now: TestCount): string {
  return [
    now.tests < was.tests && `測試從 ${was.tests} 個變 ${now.tests} 個`,
    now.checks < was.checks - SLACK && `檢查（expect／assert）從 ${was.checks} 個變 ${now.checks} 個`,
    now.skips > was.skips && `多了 ${now.skips - was.skips} 個跳過或只跑部分的測試（skip／only）`,
  ].filter(Boolean).join('；')
}

/** 比兩個版本：base 是 commit 或分支，從分岔點算起 */
export async function testsLoosened(dir: string, sub: string, base: string): Promise<string> {
  const git = (args: string[]) => run('git', args, { cwd: dir, timeout: 60000 })
  const from = await git(['merge-base', base, 'HEAD'])
  if (!from.ok) throw new Error('比對測試失敗：' + from.err.trim().slice(0, 200))
  const count = async (sha: string) => {
    const r = await git(['grep', '-nIE', '(it|test|describe|expect|assert|xit|fit)', sha, '--', sub])
    if (!r.ok && r.code !== 1) throw new Error('比對測試失敗：' + r.err.trim().slice(0, 200))
    return countTests(r.out)
  }
  const [was, now] = [await count(from.out.trim()), await count('HEAD')]
  return loosened(was, now)
}

/** 還沒 commit 的改動裡，動到別人資料夾的檔案；have 是這次有誰。設計稿是文件，工程師照意見同步很正常，不擋 */
export function trespass(files: string[], role: DevRole, dirs: Record<DevRole, string>, have: DevRole[]): string[] {
  const inside = (f: string, d: string) => f === d || f.startsWith(d + '/')
  return files.filter(f => !inside(f, dirs[role]) && have.some(r => r !== role && r !== 'qa' && r !== 'design' && dirs[r] !== dirs[role] && inside(f, dirs[r])))
}
