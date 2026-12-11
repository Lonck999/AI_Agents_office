#!/usr/bin/env node
// claude.ai artifact 版用的：佈告欄專案 ⇄ GitHub 同步（artifact 本身連不到 GitHub，由 Claude 在本機跑）
// 本機版（npm run dev）不用這個，後端會自己同步。
//
//   node scripts/github-sync.mjs projects.json [--apply] [--owner X --project N]
//
// projects.json 是 artifact 私人資料 data/users/<id>/projects 的內容（{ list: [...] }），結果印到 stdout，
// 再用 db_write 寫回。沒加 --apply 只讀 GitHub、列出要建的，不會在 GitHub 上建任何東西。
import { readFileSync } from 'node:fs'
import { inspect, sync } from '../server/github.ts'

const args = process.argv.slice(2)
const file = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a) && !args[args.indexOf(a) - 1]?.startsWith('--'))
if (!file) { console.error('用法：node scripts/github-sync.mjs projects.json [--apply]'); process.exit(1) }
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d }
const APPLY = args.includes('--apply')
const owner = opt('owner', 'Lonck999'), number = Number(opt('project', 24))

const info = await inspect(owner, number)
if (!info.status) { console.error('Status 欄位對不上：' + info.statusOptions.join('、')); process.exit(1) }
const cfg = { owner, ownerType: 'User', projectNumber: number, projectId: info.id, projectUrl: info.url, field: '專案', status: info.status }
const doc = JSON.parse(readFileSync(file, 'utf8'))
const list = await sync(cfg, Array.isArray(doc.list) ? doc.list : [], s => console.error('[sync]', s), { write: APPLY })
for (const p of list) if (p.github?.state === 'linked') console.error(`[sync] 「${p.name}」${p.steps?.length || 0} 個步驟`)
process.stdout.write(JSON.stringify({ ...doc, list, updatedAt: new Date().toISOString() }, null, 2) + '\n')
