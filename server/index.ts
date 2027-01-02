// 專案開發局的本機後端：只聽 127.0.0.1，替代 claude.ai artifact 的資料庫、使用者、AI，另外接使用者自己的 GitHub
//   node server/index.ts          （npm run dev 會一起開；npm start 會順便把 dist/ 當網站）
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.ts'
import { createConfig, KEY_PROVIDERS, publicConfig, type KeyProvider, type Provider } from './config.ts'
import { listSkills, SKILL_ROLES } from './skills.ts'
import type { DevRole } from '../src/domain/types.ts'
import * as ai from './ai.ts'
import * as github from './github.ts'
import { createChief } from './chief.ts'
import { createVerify } from './verify.ts'
import { createFlows } from './flow.ts'
import { createWorkspace } from './workspace.ts'
import { cookDir, createCook } from './cook.ts'
import { createKeeper, ledgerIn, stockDir } from './keeper.ts'
import { createApi, createTelegram, readSettings } from './telegram.ts'
import { deptList, deptNameError, projectError } from '../src/domain/rules.ts'
import type { ChiefReportsDoc, FlowsDoc } from '../src/domain/types.ts'
import type { Project } from '../src/domain/types.ts'
import { onUse } from './usage.ts'
import { addToDoc, type UsageDoc } from '../src/domain/usage.ts'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DATA = process.env.OFFICE_DATA || join(ROOT, 'data')
const PORT = Number(process.env.OFFICE_PORT || 5180)
export const USER_ID = 'local'
const PROJECTS = ['data/users/' + USER_ID, 'projects'] as const

const store = createStore(DATA)
const config = createConfig(DATA)

// ---------- 小工具 ----------
function send(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
async function body(req: IncomingMessage): Promise<any> {
  let size = 0; const chunks: Buffer[] = []
  for await (const c of req) { size += c.length; if (size > 2 << 20) throw new Error('資料太大'); chunks.push(c as Buffer) }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** 只接受本機來的請求：Host 一定要是 localhost／127.0.0.1（擋 DNS rebinding），寫入的請求要帶自訂標頭（擋別的網站偷送） */
function trusted(req: IncomingMessage) {
  const host = (req.headers.host || '').replace(/:\d+$/, '')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return false
  if (req.method === 'GET' && req.url?.startsWith('/api/events')) return true
  return req.headers['x-office'] === '1'
}

// ---------- 即時更新：Server-Sent Events，只通知「哪份文件變了」，內容再用 /api/db 拿 ----------
const clients = new Set<ServerResponse>()
store.onChange((path, id) => { for (const c of clients) c.write(`data: ${JSON.stringify({ path, id })}\n\n`) })

/** 專案建好的 repo 自動綁到它科室的科長（已經歸別的科室就不動） */
function bindProjectRepos(list: Project[]) {
  const doc = (store.get('data/users/' + USER_ID, 'chief') as { repos?: Record<string, string[]> }) || {}
  const repos = { ...(doc.repos || {}) }
  let changed = false
  for (const p of list) {
    if (!p.repo || !p.dept || Object.values(repos).some(l => l?.includes(p.repo!.full))) continue
    repos[p.dept] = [...(repos[p.dept] || []), p.repo.full]; changed = true
  }
  if (changed) store.set('data/users/' + USER_ID, 'chief', { repos, updatedAt: new Date().toISOString() })
}

// ---------- GitHub 同步：同時只跑一個 ----------
let syncing: Promise<unknown> | null = null
async function syncGithub() {
  const gcfg = config.get().github
  if (!gcfg) throw new Error('還沒連上 GitHub，請先到設定完成。')
  if (syncing) return syncing
  syncing = (async () => {
    const doc = (store.get(...PROJECTS) as { list?: Project[] }) || { list: [] }
    const log: string[] = []
    const list = await github.sync(gcfg, structuredClone(doc.list || []), s => log.push(s))
    // 同步期間使用者可能又改了（新建、結案）：以最新的為準，只換掉步驟和 GitHub 狀態
    const latest = ((store.get(...PROJECTS) as { list?: Project[] })?.list) || []
    const merged = latest.map(p => { const s = list.find(x => x.id === p.id); return s ? { ...p, github: s.github, steps: s.steps, ...(s.repo && { repo: s.repo }) } : p })
    store.set(...PROJECTS, { list: merged, updatedAt: new Date().toISOString() })
    bindProjectRepos(merged)
    return { ok: true, log }
  })().finally(() => { syncing = null })
  return syncing
}

// ---------- 路由 ----------
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<unknown>
const routes: Record<string, Handler> = {
  'GET /api/health': async () => ({ ok: true, app: 'ai-agents-office' }),
  'GET /api/state': async () => ({ ...publicConfig(config.get()), userId: USER_ID }),
  'GET /api/db': async () => store.all(),
  'PUT /api/db': async req => {
    const { path, id, data } = await body(req)
    if (typeof path !== 'string' || typeof id !== 'string' || !path || !id) throw new Error('path 和 id 必填')
    store.set(path, id, data)
    return { ok: true }
  },

  // AI
  'GET /api/ai/detect': async () => ({ providers: ai.PROVIDERS, detected: await ai.detect(config.get()), current: config.get().ai || null }),
  'POST /api/ai/key': async req => {
    const { provider, key } = await body(req)
    if (!KEY_PROVIDERS.includes(provider)) throw new Error('不認得的 AI')
    config.update(c => ({ ...c, keys: { ...c.keys, [provider as KeyProvider]: String(key || '').trim() || undefined } }))
    return { ok: true }
  },
  'POST /api/ai/test': async req => {
    const { provider } = await body(req) as { provider: Provider }
    if (!ai.PROVIDERS.some(p => p.id === provider)) throw new Error('不認得的 AI')
    const reply = await ai.test(config.get(), provider)
    config.update(c => ({ ...c, ai: { provider, ok: true, model: c.ai?.provider === provider ? c.ai.model : undefined } }))
    return { ok: true, reply }
  },
  'POST /api/ai/sample': async req => {
    const { prompt } = await body(req)
    if (!config.get().ai?.ok) throw new Error('還沒連上 AI，請先到設定完成。')
    return { text: await ai.sample(config.get(), String(prompt || '').slice(0, 20000)) }
  },

  // GitHub
  'GET /api/github/status': async () => github.status(),
  'GET /api/github/targets': async () => {
    const s = await github.status()
    if (!s.loggedIn || !s.login) throw new Error('gh 還沒登入')
    return { login: s.login, ...(await github.targets(s.login)) }
  },
  'POST /api/github/inspect': async req => {
    const { number } = await body(req)
    const s = await github.status()
    return github.inspect(s.login!, Number(number))
  },
  /** 存設定：project 是 { create: true, title } 或 { number }。步驟建成草稿卡，不需要 repo */
  'POST /api/github/setup': async req => {
    const { project } = await body(req)
    const s = await github.status()
    if (!s.loggedIn || !s.login) throw new Error('gh 還沒登入')
    const owner = s.login
    let number: number, id: string, url: string, status
    if (project?.create) {
      const c = await github.createBoard(owner, project.title || '專案開發局')
      number = c.number; id = c.id; url = c.url; status = { todo: '未進行', doing: '進行中', done: '完成', paused: '已暫停' }
    } else {
      number = Number(project?.number)
      const info = await github.inspect(owner, number)
      if (!info.status) throw new Error(`這個專案的 Status 欄位認不出「未進行／進行中／完成」（目前是：${info.statusOptions.join('、') || '沒有'}），請換一個或建新的。`)
      if (info.missing.length) await github.fixFields(owner, number) // 只補缺的欄位，不動既有的
      id = info.id; url = info.url; status = info.status
    }
    const gcfg = { owner, ownerType: 'User' as const, projectNumber: number, projectId: id, projectUrl: url, field: '專案', status }
    config.update(c => ({ ...c, github: gcfg }))
    return { ok: true, github: gcfg }
  },
  'POST /api/github/sync': async () => syncGithub(),
  /** 科室綁 repo 用：列出自己的 repo */
  'GET /api/github/repos': async () => {
    const s = await github.status()
    if (!s.loggedIn || !s.login) throw new Error('gh 還沒登入')
    return { repos: await github.repos(s.login) }
  },
  // ---------- 科長 ----------
  // ---------- 工作流程（分類 → PM → SA） ----------
  // ---------- skill：每個 skill 適合哪些角色（SA 只能從勾過的指派） ----------
  'GET /api/skills': async () => ({ roles: SKILL_ROLES, skills: listSkills().map(s => ({ name: s.name, description: s.description, roles: config.get().skills?.[s.name] || [] })) }),
  'POST /api/skills': async req => {
    const { name, roles } = await body(req)
    if (!listSkills().some(s => s.name === name)) throw new Error('本機沒有這個 skill')
    const pick = SKILL_ROLES.filter(r => Array.isArray(roles) && roles.includes(r)) as DevRole[]
    config.update(c => { const skills = { ...c.skills }; if (pick.length) skills[String(name)] = pick; else delete skills[String(name)]; return { ...c, skills } })
    return { ok: true }
  },
  'POST /api/flow/start': async () => { flows.startNew(); return { ok: true } },
  'POST /api/flow/seen': async req => { const { id } = await body(req); flows.seen(String(id)); return { ok: true } },
  'POST /api/flow/sort': async req => { const { id, text } = await body(req); flows.sortAnswer(String(id), String(text || '')); return { ok: true } },
  'POST /api/flow/confirm': async req => { const { id, dept, repoName } = await body(req); void flows.confirm(String(id), String(dept), String(repoName)); return { ok: true } },
  'POST /api/flow/reply': async req => { const { cardId, text } = await body(req); void flows.reply(String(cardId), String(text || '')); return { ok: true } },
  'POST /api/flow/round': async req => { const { cardId, answers } = await body(req); const r = flows.answerRound(String(cardId), answers && typeof answers === 'object' ? answers as Record<number, string> : {}); return { ok: true, left: r.left } },
  'POST /api/flow/approve': async req => { const { cardId } = await body(req); flows.approve(String(cardId)); return { ok: true } },
  'POST /api/flow/design': async req => { const { id } = await body(req); return flows.designFiles(String(id)) },
  'POST /api/flow/change': async req => { const { id, kind, text } = await body(req); await flows.change(String(id), String(kind), String(text || '')); return { ok: true } },
  'POST /api/flow/retry': async req => { const { id } = await body(req); void flows.retry(String(id)); return { ok: true } },
  /** 手機：遙控的 Claude Code 把局長的回覆交進來 */
  'POST /api/remote': async req => { if (!telegram) throw new Error('沒有接 Telegram'); return { text: await telegram.command(await body(req)) } },
  'POST /api/chief/check': async () => { void chief.check(); return { ok: true } }, // 在背景跑，進度看 chiefReports 文件
  'POST /api/chief/approve': async req => { const { id, sha } = await body(req); return chief.approve(String(id), String(sha)) },
  'POST /api/chief/rule': async req => { const { repo, kind, hint } = await body(req); return chief.writeRule(String(repo), String(kind), String(hint || '')) },
  'POST /api/chief/rule/dismiss': async req => { const { repo, kind } = await body(req); return chief.dismissRule(String(repo), String(kind)) },
}

// ---------- 科長：每小時看各科室 repo 的 PR ----------
const PRIV = 'data/users/' + USER_ID
let myLogin: string | null = null
const chief = createChief({
  getDoc: id => store.get(PRIV, id),
  setDoc: (id, data) => store.set(PRIV, id, data),
  getProjects: () => ((store.get(...PROJECTS) as { list?: Project[] })?.list) || [],
  setProjects: list => store.set(...PROJECTS, { list, updatedAt: new Date().toISOString() }),
  config: () => config.get(),
  syncGithub,
  login: async () => (myLogin ||= (await github.status()).login),
  onIssues: r => { void flows.prIssues(r) }, // 自己開的 PR 被退：交回開發流程修
  autoMerge: r => flows.autoMerge(r),
  verify: createVerify(DATA), // 沒設 CI 的 repo：科長自己在沙盒跑測試才請求合併（#16）
})

const floors = () => (store.get(PRIV, 'floors') as { depts?: string[]; hidden?: string[] }) || {}
const depts = () => deptList(floors().depts || [], floors().hidden || [])

// ---------- 花費紀錄：每叫一次 AI 記一筆 ----------
onUse((tag, use) => {
  const at = new Date().toISOString()
  // 科長只知道 repo：對回這個 repo 的專案；對不到（別人的 repo）就記在 repo 名下
  const p = tag.repo ? ((store.get(...PROJECTS) as { list?: Project[] })?.list || []).find(x => x.repo?.full === tag.repo) : undefined
  const flow = tag.flow || p?.id || tag.repo || 'other'
  appendFileSync(join(DATA, 'usage.jsonl'), JSON.stringify({ at, ...tag, flow, ...use }) + '\n', { mode: 0o600 })
  store.set(PRIV, 'usage', { ...addToDoc(store.get(PRIV, 'usage') as UsageDoc | undefined, flow, tag.who, use), updatedAt: at })
})

// ---------- 工作流程 ----------
const deputyOn = () => process.env.OFFICE_DEPUTY !== '0' && (store.get(PRIV, 'deputy') as { on?: boolean } | undefined)?.on === true
const flows = createFlows({
  // 副局長：局長室按「是」暫代局長職務才代理、叫醒局長就停（畫面寫 deputy 文件）；OFFICE_DEPUTY=0 強制關掉
  deputy: deputyOn,
  dataDir: DATA, ws: createWorkspace(DATA),
  getFlows: () => store.get(PRIV, 'flows') as FlowsDoc | undefined,
  setFlows: doc => store.set(PRIV, 'flows', doc),
  getProjects: () => ((store.get(...PROJECTS) as { list?: Project[] })?.list) || [],
  setProjects: list => store.set(...PROJECTS, { list, updatedAt: new Date().toISOString() }),
  depts,
  config: () => config.get(),
  syncGithub,
  // push 完馬上請科長看，不用等下一個整點；剛開的 PR 有時還不在 GitHub 清單裡，30 秒後再看一次（看過的同一版不會重審）
  onPush: () => { void chief.check(); setTimeout(() => { void chief.check() }, 30e3).unref() },
})

// ---------- 手機：Telegram（設了 OFFICE_TELEGRAM_ENV、OFFICE_TELEGRAM_USER 才有） ----------
const tg = readSettings(process.env.OFFICE_TELEGRAM_ENV, process.env.OFFICE_TELEGRAM_USER)
const telegram = tg && createTelegram({
  api: createApi(tg.token), user: tg.user, file: join(DATA, 'telegram.json'),
  flows: () => (store.get(PRIV, 'flows') as FlowsDoc | undefined)?.list || [],
  reports: () => (store.get(PRIV, 'chiefReports') as ChiefReportsDoc | undefined)?.list || [],
  patterns: () => chief.patterns(), deputy: deputyOn,
  act: {
    approve: flows.approve, reply: flows.reply, answerRound: flows.answerRound, sortAnswer: flows.sortAnswer, confirm: flows.confirm, retry: flows.retry, change: flows.change, designFiles: flows.designFiles,
    merge: chief.approve, writeRule: chief.writeRule, dismissRule: chief.dismissRule, depts,
    addDept(name) {
      const f = floors(), custom = f.depts || [], hidden = f.hidden || []
      const err = hidden.includes(name) ? '' : deptNameError(name, depts(), custom.length)
      if (err) throw new Error(err)
      store.set(PRIV, 'floors', { ...f, ...(hidden.includes(name) ? { hidden: hidden.filter(x => x !== name) } : { depts: [...custom, name] }), updatedAt: new Date().toISOString() })
    },
    addProject(name, desc) {
      if (!publicConfig(config.get()).ready) throw new Error('AI 或 GitHub 還沒連好，要先在電腦的網頁設定完成。')
      const list = ((store.get(...PROJECTS) as { list?: Project[] })?.list) || [], err = projectError(name, desc, list.map(p => p.name))
      if (err) throw new Error(err)
      store.set(...PROJECTS, { list: [...list, { id: randomUUID(), name, desc, status: 'open', createdAt: new Date().toISOString() }], updatedAt: new Date().toISOString() })
      flows.startNew()
    },
  },
})
if (telegram) store.onChange((path, id) => { if (path === PRIV && (id === 'flows' || id === 'chiefReports')) void telegram.sync() })

// ---------- 倉管：家裡東西放哪、什麼時候到期（有帳本才有） ----------
const keeper = createKeeper({
  ...ledgerIn(stockDir()), save: doc => store.set(PRIV, 'stock', doc),
  ...(tg && { send: (() => { const api = createApi(tg.token); return (text: string) => api('sendMessage', { chat_id: tg.user, text: text.slice(0, 4000) }) })() }),
})

// ---------- 廚師：食譜和每次做菜的檢討（有帳本才有） ----------
const cook = createCook({ ...ledgerIn(cookDir(), 'cook'), save: doc => store.set(PRIV, 'cook', doc) })

// ---------- 正式版：把 dist/ 當網站 ----------
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' }
function serveStatic(req: IncomingMessage, res: ServerResponse) {
  const dist = join(ROOT, 'dist')
  const rel = normalize(decodeURIComponent((req.url || '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '')
  let file = join(dist, rel)
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html')
  if (!existsSync(file)) { res.writeHead(404).end('還沒打包：請先跑 npm run build，或用 npm run dev'); return }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
  res.end(readFileSync(file))
}

const server = createServer(async (req, res) => {
  if (!req.url?.startsWith('/api/')) return serveStatic(req, res)
  if (!trusted(req)) return send(res, 403, { error: '只接受本機的請求' })
  if (req.url.startsWith('/api/events')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    res.write(': hi\n\n'); clients.add(res)
    const ping = setInterval(() => res.write(': ping\n\n'), 25000)
    req.on('close', () => { clearInterval(ping); clients.delete(res) })
    return
  }
  const h = routes[`${req.method} ${req.url.split('?')[0]}`]
  if (!h) return send(res, 404, { error: '沒有這個 API' })
  try { send(res, 200, await h(req, res)) } catch (e) { send(res, 400, { error: msg(e) }) }
})
server.listen(PORT, '127.0.0.1', () => { console.log(`[office] 後端在 http://127.0.0.1:${PORT}（資料：${DATA}）`); chief.start(); flows.recover(); flows.startNew(); telegram?.start(); keeper.start(); cook.start() })
