// 連接使用者自己的 GitHub：全部透過本機 gh CLI（token 由 gh 自己保管，我們不碰）
//
// GitHub 上的寫法：
//   - 每個專案 = Project 裡「專案」單選欄位的一個選項
//   - 每個步驟 = Project 上一張卡，標題「專案名稱 - 步驟」，欄位 Status、Start date、Target date
//     我們建的是草稿卡（draft issue），不屬於任何 repo；之後要寫程式可以在 GitHub 上一鍵轉成某個 repo 的 issue，同步照樣讀得到
import type { GithubConfig, StatusNames } from './config.ts'
import { run, version } from './run.ts'
import { todayStr, urgencyGrade } from '../src/domain/rules.ts'
import type { Project, Step, StepStatus } from '../src/domain/types.ts'

function fail(msg: string): never { throw new Error(msg) }
async function gh(args: string[], input?: string) {
  const r = await run('gh', args, { timeout: 60000, input })
  return r.ok ? r.out : fail('gh ' + args.slice(0, 2).join(' ') + ' 失敗：' + (r.err || r.out).trim().slice(0, 400))
}
export async function gql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const r = JSON.parse(await gh(['api', 'graphql', '--input', '-'], JSON.stringify({ query, variables })))
  if (r.errors) fail('GitHub GraphQL：' + r.errors.map((e: { message: string }) => e.message).join('；'))
  return r.data
}

// ---------- 登入狀態 ----------
export async function status() {
  const v = await version('gh')
  if (!v) return { installed: false, loggedIn: false, login: null, scopesOk: false }
  const a = await run('gh', ['auth', 'status'], { timeout: 15000 })
  const text = a.out + a.err
  if (!a.ok) return { installed: true, version: v, loggedIn: false, login: null, scopesOk: false }
  const login = (await run('gh', ['api', 'user', '--jq', '.login'], { timeout: 15000 })).out.trim() || null
  const m = text.match(/Token scopes:\s*(.*)/)
  const scopes = m ? m[1].replace(/'/g, '').split(/,\s*/) : []
  // 細緻權限 token 沒有 scopes 這行，就當作夠，真的不夠時操作會報錯
  const scopesOk = !m || (scopes.includes('project') && scopes.includes('repo')) // 改 Project；建專案的 repo、科長看 PR 要 repo
  return { installed: true, version: v, loggedIn: true, login, scopesOk, scopes }
}

// ---------- 讓使用者挑 Project ----------
export async function repos(owner: string) {
  const r = await gh(['repo', 'list', owner, '--limit', '200', '--no-archived', '--json', 'nameWithOwner,isPrivate'])
  return JSON.parse(r).map((x: any) => ({ name: x.nameWithOwner as string, private: !!x.isPrivate }))
}

export async function targets(owner: string) {
  const p = await gh(['project', 'list', '--owner', owner, '--format', 'json', '--limit', '100'])
  return { projects: (JSON.parse(p).projects || []).filter((x: any) => !x.closed).map((x: any) => ({ number: x.number, title: x.title, url: x.url, id: x.id })) }
}

interface Field { id: string; name: string; dataType?: string; options?: { id: string; name: string; color: string; description: string }[] }
async function loadProject(owner: string, number: number) {
  const q = (k: string) => `query($o:String!,$n:Int!){ ${k}(login:$o){ projectV2(number:$n){ id url title
    fields(first:50){ nodes{ ... on ProjectV2SingleSelectField{ id name dataType options{ id name color description } }
                             ... on ProjectV2Field{ id name dataType } } } } } }`
  let d: any
  try { d = (await gql(q('user'), { o: owner, n: number })).user } catch { d = (await gql(q('organization'), { o: owner, n: number })).organization }
  const p = d?.projectV2 || fail(`找不到 ${owner} 的第 ${number} 號專案。`)
  const fields: Field[] = p.fields.nodes.filter((x: any) => x?.name)
  return { id: p.id as string, url: p.url as string, title: p.title as string, fields }
}

/** 從狀態選項猜出「未進行／進行中／完成／已暫停」各對應哪個（中英文都認） */
export function guessStatus(names: string[]): StatusNames | null {
  const pick = (re: RegExp) => names.find(n => re.test(n))
  const todo = pick(/^(未進行|待辦|未開始|todo|to do|backlog)$/i), doing = pick(/^(進行中|in progress|doing)$/i), done = pick(/^(完成|已完成|done|completed?)$/i)
  const paused = pick(/^(已暫停|暫停|paused|on hold|blocked)$/i)
  return todo && doing && done ? { todo, doing, done, ...(paused && { paused }) } : null
}

/** 檢查一個現有專案能不能用：狀態欄位對得上、有沒有「專案」和日期欄位 */
export async function inspect(owner: string, number: number, fieldName = '專案') {
  const P = await loadProject(owner, number)
  const f = (n: string) => P.fields.find(x => x.name === n)
  const st = f('Status')
  const status = st?.options ? guessStatus(st.options.map(o => o.name)) : null
  const missing = [fieldName, 'Start date', 'Target date'].filter(n => !f(n))
  return { id: P.id, url: P.url, title: P.title, status, missing, statusOptions: st?.options?.map(o => o.name) || [] }
}

const ZH: StatusNames = { todo: '未進行', doing: '進行中', done: '完成', paused: '已暫停' }

/** 建一個全新的 GitHub 專案，欄位一次設好：Status 改成中文四種、加「專案」單選、Start date、Target date */
export async function createBoard(owner: string, title = '專案開發局') {
  const c = JSON.parse(await gh(['project', 'create', '--owner', owner, '--title', title, '--format', 'json']))
  const P = await loadProject(owner, c.number)
  await addMissingFields(P.id, P.fields, '專案')
  const st = P.fields.find(x => x.name === 'Status')
  if (st?.options) {
    // 新專案預設 Todo / In Progress / Done：帶著 id 改名，再加「已暫停」
    const map: Record<string, string> = { Todo: ZH.todo, 'In Progress': ZH.doing, Done: ZH.done }
    const opts = st.options.map(o => ({ id: o.id, name: map[o.name] || o.name, color: o.color, description: o.description || '' }))
    if (!opts.some(o => o.name === ZH.paused)) opts.push({ name: ZH.paused!, color: 'GRAY', description: '' } as any)
    await gql(`mutation($f:ID!,$o:[ProjectV2SingleSelectFieldOptionInput!]!){ updateProjectV2Field(input:{fieldId:$f,singleSelectOptions:$o}){ clientMutationId } }`, { f: st.id, o: opts })
  }
  return { number: c.number as number, id: P.id, url: P.url }
}

/** 補上缺的欄位（只加不改，不會動到既有資料） */
export async function addMissingFields(projectId: string, fields: { name: string }[], fieldName = '專案') {
  const has = (n: string) => fields.some(f => f.name === n)
  const add = (name: string, dataType: string, extra = '') => gql(`mutation($p:ID!,$n:String!){ createProjectV2Field(input:{projectId:$p,dataType:${dataType},name:$n${extra}}){ clientMutationId } }`, { p: projectId, n: name })
  if (!has(fieldName)) await add(fieldName, 'SINGLE_SELECT', ',singleSelectOptions:[{name:"（未分類）",color:GRAY,description:""}]')
  if (!has('Start date')) await add('Start date', 'DATE')
  if (!has('Target date')) await add('Target date', 'DATE')
}
export async function fixFields(owner: string, number: number, fieldName = '專案') {
  const P = await loadProject(owner, number)
  await addMissingFields(P.id, P.fields, fieldName)
}

// ---------- 專案建到 GitHub、同步步驟回來 ----------
const filterUrl = (cfg: GithubConfig, name: string) => `${cfg.projectUrl}?filterQuery=${encodeURIComponent(`${cfg.field}:"${name}"`)}`

/** 在 GitHub 建一個專案：「專案」欄位加選項，在 Project 上建第一張「專案規劃」草稿卡（不需要 repo） */
/** 建專案的 repo（私人、有 README）；已經有同名的就直接用 */
export async function ensureRepo(owner: string, name: string, desc: string) {
  const full = `${owner}/${name}`
  const v = await run('gh', ['repo', 'view', full, '--json', 'url', '--jq', '.url'], { timeout: 30000 })
  if (v.ok && v.out.trim()) return { full, url: v.out.trim(), existed: true }
  await gh(['repo', 'create', full, '--private', '--add-readme', '--description', desc.slice(0, 300)])
  return { full, url: `https://github.com/${full}`, existed: false }
}

export async function createOnGithub(cfg: GithubConfig, p: Pick<Project, 'name' | 'desc' | 'repoName'>) {
  // 0. 專案的 repo（要先建，第一張卡的內文才能附上網址）
  const repo = p.repoName ? await ensureRepo(cfg.owner, p.repoName, p.desc) : undefined
  const P = await loadProject(cfg.owner, cfg.projectNumber)
  const fld = P.fields.find(f => f.name === cfg.field && f.options) || fail(`GitHub 專案裡沒有「${cfg.field}」欄位，請到設定重新檢查。`)
  const st = P.fields.find(f => f.name === 'Status')
  // 1. 單選欄位加選項：現有選項連同 id 一起送，舊選項才不會被重建、既有卡片的值才不會掉
  let opt = fld.options!.find(o => o.name === p.name)
  if (!opt) {
    const before = fld.options!
    const options = [...before.map(o => ({ id: o.id, name: o.name, color: o.color, description: o.description || '' })), { name: p.name, color: 'GRAY', description: p.desc.slice(0, 100) }]
    const d = await gql(`mutation($f:ID!,$o:[ProjectV2SingleSelectFieldOptionInput!]!){ updateProjectV2Field(input:{fieldId:$f,singleSelectOptions:$o}){
      projectV2Field{ ... on ProjectV2SingleSelectField{ options{ id name color description } } } } }`, { f: fld.id, o: options })
    const after = d.updateProjectV2Field.projectV2Field.options
    for (const o of before) if (!after.some((x: any) => x.id === o.id)) fail(`選項「${o.name}」的 id 變了，停下來，請檢查 GitHub 專案。`)
    opt = after.find((o: any) => o.name === p.name)
  }
  // 2. 第一張卡：「專案名稱 - 專案規劃」草稿卡，內文是專案說明，分到這個專案、狀態未進行
  const d = await gql(`mutation($p:ID!,$t:String!,$b:String!){ addProjectV2DraftIssue(input:{projectId:$p,title:$t,body:$b}){ projectItem{ id } } }`,
    { p: P.id, t: `${p.name} - 專案規劃`, b: p.desc + (repo ? `\n\nrepo：${repo.url}` : '') })
  const itemId: string = d.addProjectV2DraftIssue.projectItem.id
  await gh(['project', 'item-edit', '--project-id', P.id, '--id', itemId, '--field-id', fld.id, '--single-select-option-id', opt!.id])
  const todo = st?.options?.find(o => o.name === cfg.status.todo)
  if (st && todo) await gh(['project', 'item-edit', '--project-id', P.id, '--id', itemId, '--field-id', st.id, '--single-select-option-id', todo.id])
  return { github: { state: 'linked' as const, url: filterUrl(cfg, p.name) }, ...(repo && { repo: { full: repo.full, url: repo.url } }) }
}

interface Item { id: string; title: string; url?: string; v: Record<string, string> }
async function loadItems(projectId: string, projectUrl?: string) {
  const out: Item[] = []
  let after: string | null = null
  do {
    const d: any = await gql(`query($id:ID!,$a:String){ node(id:$id){ ... on ProjectV2{ items(first:100,after:$a){
      pageInfo{ hasNextPage endCursor }
      nodes{ id fullDatabaseId content{ ... on Issue{ title url } ... on DraftIssue{ title } ... on PullRequest{ title url } }
        fieldValues(first:30){ nodes{
          ... on ProjectV2ItemFieldSingleSelectValue{ name field{ ... on ProjectV2FieldCommon{ name } } }
          ... on ProjectV2ItemFieldDateValue{ date field{ ... on ProjectV2FieldCommon{ name } } } } } } } } } }`, { id: projectId, a: after })
    const it = d.node.items
    for (const n of it.nodes) {
      const v: Record<string, string> = {}
      for (const fv of n.fieldValues.nodes) if (fv?.field?.name) v[fv.field.name] = fv.name ?? fv.date
      // 草稿卡沒有自己的網址：連到 Project 上打開這張卡
      out.push({ id: n.id, title: n.content?.title || '', url: n.content?.url || (projectUrl && n.fullDatabaseId ? `${projectUrl}?pane=issue&itemId=${n.fullDatabaseId}` : undefined), v })
    }
    after = it.pageInfo.hasNextPage ? it.pageInfo.endCursor : null
  } while (after)
  return out
}

/** GitHub 的狀態名稱 → 頁面用的四種 */
export function toStepStatus(name: string | undefined, s: StatusNames): StepStatus {
  return name === s.done ? '完成' : name === s.doing ? '進行中' : s.paused && name === s.paused ? '已暫停' : '未進行'
}

/**
 * 同步：把每個已連上的專案的步驟從 GitHub 拉回來，跟上次的步驟對起來（issue 網址，沒有就用標題）：
 *   - GitHub 這次才變完成 → 記完成時間，照目標日有多急算金幣
 *   - 任務牆按了完成（push）但 GitHub 還沒 → 把 GitHub 的狀態改成完成
 * 有 requested（佈告欄按了連上 GitHub）的會先建到 GitHub。回傳新的專案清單。
 */
export async function sync(cfg: GithubConfig, list: Project[], log: (s: string) => void = () => {}, opts: { write?: boolean } = { write: true }) {
  const write = opts.write !== false
  const now = new Date().toISOString(), today = todayStr()
  for (const p of list) {
    if (p.github?.state !== 'requested') continue
    if (!write) { log(`要在 GitHub 建：${p.name}`); continue }
    const r = await createOnGithub(cfg, p)
    p.github = r.github
    if (r.repo) p.repo = r.repo
    log(`建好「${p.name}」` + (r.repo ? `，repo ${r.repo.full}` : ''))
  }
  const P = await loadProject(cfg.owner, cfg.projectNumber)
  const st = P.fields.find(f => f.name === 'Status')
  const doneOpt = st?.options?.find(o => o.name === cfg.status.done)
  const items = await loadItems(P.id, P.url)
  for (const p of list) {
    if (p.github?.state !== 'linked') continue
    const pre = p.name + ' - ', old = p.steps || []
    const steps: Step[] = []
    for (const i of items.filter(x => x.v[cfg.field] === p.name)) {
      const s: Step = { title: i.title.startsWith(pre) ? i.title.slice(pre.length) : i.title, status: toStepStatus(i.v.Status, cfg.status),
        ...(i.v['Start date'] && { start: i.v['Start date'] }), ...(i.v['Target date'] && { target: i.v['Target date'] }), ...(i.url && { url: i.url }) }
      const o = old.find(x => (s.url && x.url === s.url) || x.title === s.title)
      if (o?.doneAt) Object.assign(s, { doneAt: o.doneAt, coins: o.coins || 0 })
      if (o?.push && o.status === '完成' && s.status !== '完成') {
        if (write && st && doneOpt) {
          await gh(['project', 'item-edit', '--project-id', P.id, '--id', i.id, '--field-id', st.id, '--single-select-option-id', doneOpt.id])
          log(`GitHub 改成完成：${p.name} - ${s.title}`)
          s.status = '完成'
        } else Object.assign(s, { status: '完成', push: true })
      } else if (s.status === '完成' && o && o.status !== '完成' && !s.doneAt) {
        Object.assign(s, { doneAt: now, coins: urgencyGrade(s.target, today).c })
      }
      steps.push(s)
    }
    p.steps = steps.sort((a, b) => (a.start || a.target || '9').localeCompare(b.start || b.target || '9'))
    p.github = { ...p.github, url: p.github.url || filterUrl(cfg, p.name), syncedAt: now }
  }
  return list
}
