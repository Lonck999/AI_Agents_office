// 把辦公室現在的樣子打包成 claude.ai artifact（給別台電腦看）：npm run build 之後跑
//   node scripts/snapshot.mjs [輸出資料夾]
//   讀 data/db.json（不含 config.json 的 key），包進 dist/index.html，輸出到 dist-snapshot/
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..'), out = resolve(process.argv[2] || join(root, 'dist-snapshot'))
const data = JSON.parse(readFileSync(process.env.OFFICE_DATA ? join(process.env.OFFICE_DATA, 'db.json') : join(root, 'data', 'db.json'), 'utf8'))
const userId = Object.keys(data).find(k => k.startsWith('data/users/'))?.slice('data/users/'.length) || 'local'
// 只留畫面要用的：成員、專案、流程、科長的報告
const keep = Object.fromEntries(Object.entries(data).filter(([k]) => k === 'members' || k === 'desk' || k === 'lounge' || k.startsWith('data/users/')))
for (const k of Object.keys(keep)) if (k.startsWith('data/users/')) { const { lock: _l, desk: _d, ...rest } = keep[k]; keep[k] = rest } // 門禁密碼、私人桌面不帶
const snap = { at: new Date().toISOString(), userId, name: '局長', data: keep }

if (!existsSync(join(root, 'dist', 'index.html'))) throw new Error('先跑 npm run build')
rmSync(out, { recursive: true, force: true }); cpSync(join(root, 'dist'), out, { recursive: true })
const json = JSON.stringify(snap).replace(/</g, '\\u003c')
const head = `<script>try{localStorage.getItem('x')}catch(e){const m=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}
{const show=m=>{const p=document.createElement('pre');p.style.cssText='position:fixed;left:8px;bottom:8px;z-index:99;max-width:90vw;background:#fff;color:#b00;font:12px monospace;white-space:pre-wrap;padding:6px';p.textContent='快照出錯：'+m;(document.body||document.documentElement).appendChild(p)};addEventListener('error',e=>show(e.message));addEventListener('unhandledrejection',e=>show(e.reason&&(e.reason.stack||e.reason.message)||e.reason))}
window.__OFFICE_SNAPSHOT__=${json}</script>`
let html = readFileSync(join(out, 'index.html'), 'utf8')
html = html.replace(/<title>[^<]*<\/title>/, m => m + '\n' + head)
if (!html.includes('__OFFICE_SNAPSHOT__')) throw new Error('index.html 找不到 <title>')
writeFileSync(join(out, 'index.html'), html)
console.log(`快照：${out}（${snap.at}）`)
