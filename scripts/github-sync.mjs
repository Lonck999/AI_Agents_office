#!/usr/bin/env node
// 佈告欄專案 ⇄ GitHub 專案「工作任務時間表」同步（Claude 在本機用 gh 跑，artifact 本身連不到 GitHub）
//
//   node scripts/github-sync.mjs projects.json            只讀 GitHub：更新步驟，列出「要建的」但不建
//   node scripts/github-sync.mjs projects.json --apply    真的去 GitHub 建（專案選項、label、第一張規劃 issue）
//
// projects.json 是 artifact 私人資料 data/users/<id>/projects 的內容（{ list: [...] }），結果印到 stdout，
// 再由 Claude 用 db_write 寫回。GitHub 上的寫法照 projects/24：
//   - 每個專案 = 「專案」單選欄位的一個選項 + repo 裡同名 label
//   - 每個步驟 = 一張 issue，標題「專案名稱 - 步驟」，欄位 Status（未進行／進行中／完成／已暫停）、Start date、Target date
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { todayStr, urgencyGrade } from '../src/domain/rules.ts' // 跟頁面用同一套急迫等級（Node 直接讀 TS）

const OWNER = 'Lonck999'
const NUMBER = 24
const REPO = 'Lonck999/petty-cash-system'
const FIELD = '專案'

const [file, ...flags] = process.argv.slice(2)
if (!file) { console.error('用法：node scripts/github-sync.mjs projects.json [--apply]'); process.exit(1) }
const APPLY = flags.includes('--apply')
const log = (...a) => console.error('[sync]', ...a)

// 一律用參數陣列呼叫 gh，不經過 shell：專案名稱是使用者輸入的
const gh = args => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 << 20 })
const gql = (query, variables = {}) => {
  const r = JSON.parse(execFileSync('gh', ['api', 'graphql', '--input', '-'], { encoding: 'utf8', maxBuffer: 64 << 20, input: JSON.stringify({ query, variables }) }))
  if (r.errors) throw new Error(JSON.stringify(r.errors))
  return r.data
}

function loadProject() {
  const d = gql(`query($o:String!,$n:Int!){ user(login:$o){ projectV2(number:$n){ id url
    fields(first:50){ nodes{ ... on ProjectV2SingleSelectField{ id name options{ id name color description } }
                             ... on ProjectV2Field{ id name dataType } } } } } }`, { o: OWNER, n: NUMBER })
  const p = d.user.projectV2
  const f = name => p.fields.nodes.find(x => x?.name === name)
  return { id: p.id, url: p.url, proj: f(FIELD), status: f('Status') }
}

function loadItems(pid) {
  const out = []
  let after = null
  do {
    const d = gql(`query($id:ID!${after ? ',$a:String!' : ''}){ node(id:$id){ ... on ProjectV2{ items(first:100${after ? ',after:$a' : ''}){
      pageInfo{ hasNextPage endCursor }
      nodes{ id content{ ... on Issue{ title url } ... on DraftIssue{ title } ... on PullRequest{ title url } }
        fieldValues(first:30){ nodes{
          ... on ProjectV2ItemFieldSingleSelectValue{ name field{ ... on ProjectV2FieldCommon{ name } } }
          ... on ProjectV2ItemFieldDateValue{ date field{ ... on ProjectV2FieldCommon{ name } } } } } } } } } }`,
    after ? { id: pid, a: after } : { id: pid })
    const it = d.node.items
    for (const n of it.nodes) {
      const v = {}
      for (const fv of n.fieldValues.nodes) if (fv?.field?.name) v[fv.field.name] = fv.name ?? fv.date
      out.push({ id: n.id, title: n.content?.title || '', url: n.content?.url, v })
    }
    after = it.pageInfo.hasNextPage ? it.pageInfo.endCursor : null
  } while (after)
  return out
}

const filterUrl = (base, name) => `${base}?filterQuery=${encodeURIComponent(`${FIELD}:"${name}"`)}`

function createOnGithub(P, p) {
  // 1. label（已經有就跳過）
  const labels = JSON.parse(gh(['label', 'list', '--repo', REPO, '--limit', '500', '--json', 'name'])).map(x => x.name)
  if (!labels.includes(p.name)) gh(['label', 'create', p.name, '--repo', REPO, '--color', 'ededed', '--description', p.desc.slice(0, 100)])
  // 2. 「專案」欄位加選項：現有選項要連同 id 一起送，不然會被重建、既有卡片的值會掉
  let opt = P.proj.options.find(o => o.name === p.name)
  if (!opt) {
    const options = [...P.proj.options.map(o => ({ id: o.id, name: o.name, color: o.color, description: o.description || '' })),
      { name: p.name, color: 'GRAY', description: p.desc.slice(0, 100) }]
    const d = gql(`mutation($f:ID!,$o:[ProjectV2SingleSelectFieldOptionInput!]!){ updateProjectV2Field(input:{fieldId:$f,singleSelectOptions:$o}){
      projectV2Field{ ... on ProjectV2SingleSelectField{ options{ id name color description } } } } }`, { f: P.proj.id, o: options })
    const after = d.updateProjectV2Field.projectV2Field.options
    // 保險：舊選項的 id 一個都不能變
    for (const o of P.proj.options) if (!after.some(x => x.id === o.id)) throw new Error(`選項「${o.name}」的 id 變了，停下來`)
    P.proj.options = after
    opt = after.find(o => o.name === p.name)
  }
  // 3. 第一張 issue：「專案名稱 - 專案規劃」，內文是專案說明，放進專案、狀態未進行
  const url = gh(['issue', 'create', '--repo', REPO, '--title', `${p.name} - 專案規劃`, '--body', p.desc, '--label', p.name]).trim().split('\n').pop()
  const item = JSON.parse(gh(['project', 'item-add', String(NUMBER), '--owner', OWNER, '--url', url, '--format', 'json']))
  gh(['project', 'item-edit', '--project-id', P.id, '--id', item.id, '--field-id', P.proj.id, '--single-select-option-id', opt.id])
  const todo = P.status.options.find(o => o.name === '未進行')
  if (todo) gh(['project', 'item-edit', '--project-id', P.id, '--id', item.id, '--field-id', P.status.id, '--single-select-option-id', todo.id])
  log(`建好「${p.name}」：${url}`)
}

/**
 * GitHub 上屬於這個專案的卡片 → 佈告欄的步驟，照開始日排（沒排日期的放最後）。
 * 跟上次同步的步驟對起來（用 issue 網址，沒有就用標題），帶過完成時間和金幣：
 *   - GitHub 這次才變完成 → 記完成時間，照目標日有多急算金幣（SS 300 … C 10）
 *   - 任務牆按了完成（push）但 GitHub 還沒 → --apply 時把 GitHub 的 Status 改成完成；沒 apply 就先保留頁面上的完成
 */
function stepsOf(P, items, name, old = []) {
  const pre = name + ' - ', now = new Date().toISOString(), today = todayStr()
  const done = P.status.options.find(o => o.name === '完成')
  return items.filter(i => i.v[FIELD] === name).map(i => {
    const s = { title: i.title.startsWith(pre) ? i.title.slice(pre.length) : i.title, status: i.v.Status || '未進行',
      ...(i.v['Start date'] && { start: i.v['Start date'] }), ...(i.v['Target date'] && { target: i.v['Target date'] }), ...(i.url && { url: i.url }) }
    const o = old.find(x => (s.url && x.url === s.url) || x.title === s.title)
    if (o?.doneAt) Object.assign(s, { doneAt: o.doneAt, coins: o.coins || 0 })
    if (o?.push && o.status === '完成' && s.status !== '完成') {
      if (APPLY && done) {
        gh(['project', 'item-edit', '--project-id', P.id, '--id', i.id, '--field-id', P.status.id, '--single-select-option-id', done.id])
        log(`GitHub 改成完成：${name} - ${s.title}`)
        s.status = '完成'
      } else Object.assign(s, { status: '完成', push: true })
    } else if (s.status === '完成' && o && o.status !== '完成' && !s.doneAt) {
      Object.assign(s, { doneAt: now, coins: urgencyGrade(s.target, today).c })
    }
    return s
  }).sort((a, b) => (a.start || a.target || '9').localeCompare(b.start || b.target || '9'))
}

const doc = JSON.parse(readFileSync(file, 'utf8'))
const list = Array.isArray(doc.list) ? doc.list : []
const P = loadProject()
const now = new Date().toISOString()
const want = list.filter(p => p.github?.state === 'requested')
if (want.length && !APPLY) log('要在 GitHub 建的（加 --apply 才會真的建）：' + want.map(p => p.name).join('、'))
for (const p of want) {
  if (!APPLY) continue
  createOnGithub(P, p)
  p.github = { state: 'linked', url: filterUrl(P.url, p.name) }
}
const items = loadItems(P.id)
for (const p of list) {
  if (p.github?.state !== 'linked') continue
  p.steps = stepsOf(P, items, p.name, p.steps)
  p.github = { ...p.github, url: p.github.url || filterUrl(P.url, p.name), syncedAt: now }
  log(`「${p.name}」${p.steps.length} 個步驟`)
}
process.stdout.write(JSON.stringify({ ...doc, list, updatedAt: now }, null, 2) + '\n')
