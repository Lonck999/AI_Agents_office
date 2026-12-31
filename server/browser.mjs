// 工程師用的無頭瀏覽器：node browser.mjs <打包好的網頁資料夾> <步驟檔.mjs> [寬x高]
//   跑在工程師自己的沙盒裡。不開連接埠：網頁檔從資料夾直接餵給瀏覽器，所以沙盒不用放寬，
//   連不到外網、連不到這個 app 的後台，也用不到局長的 Chrome（獨立的瀏覽器，沒有任何登入，每次都是全新的）
//   步驟檔：export default async ({ page, shot, log }) => { … }，page 是 Playwright 的 page
//   截圖存在 <目前資料夾>/.office-shots/（不會 commit），用 Read 看
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const MINUTES = 4, ORIGIN = 'http://app.localhost'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.glb': 'model/gltf-binary' }
const die = (code, s) => { console.error(s); process.exit(code) }

const [dirArg, stepsArg, size = '1280x720'] = process.argv.slice(2)
if (!dirArg || !stepsArg) die(2, '用法：browser.mjs <打包好的網頁資料夾> <步驟檔.mjs> [寬x高]')
const m = /^(\d{3,4})x(\d{3,4})$/.exec(size) || die(2, `大小不合格式：${size}（例如 1280x720、844x390）`)
if (!existsSync(join(dirArg, 'index.html'))) die(2, `${dirArg} 沒有 index.html，要先打包（npm run build）`)
if (!existsSync(stepsArg)) die(2, `找不到步驟檔：${stepsArg}`)
const root = realpathSync(resolve(dirArg)), shots = join(process.cwd(), '.office-shots')

/** 已經裝在這台電腦的 Playwright 無頭瀏覽器，挑最新的 */
function browserPath() {
  const base = process.env.OFFICE_BROWSERS || join(homedir(), 'Library/Caches/ms-playwright')
  const list = existsSync(base) ? readdirSync(base).filter(x => /^chromium_headless_shell-\d+$/.test(x)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : []
  for (const v of list) for (const d of readdirSync(join(base, v))) { const p = join(base, v, d, 'chrome-headless-shell'); if (existsSync(p)) return p }
  return null
}
const executablePath = browserPath() || die(3, '這台電腦沒有無頭瀏覽器，開不了')

// 瀏覽器的暫存放工作資料夾裡：沙盒不一定讓人寫系統的暫存資料夾
mkdirSync(shots, { recursive: true })
const tmp = process.env.TMPDIR = mkdtempSync(join(shots, 'tmp-'))
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }))

const timer = setTimeout(() => die(1, `跑超過 ${MINUTES} 分鐘，停掉`), MINUTES * 60e3)
// single-process：macOS 沙盒不讓瀏覽器開子行程；swiftshader：沙盒裡沒有顯示卡，3D 用軟體畫（看得到畫面，但速度不準）
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--single-process', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
let failed = false, errors = 0
try {
  const page = await browser.newPage({ viewport: { width: Number(m[1]), height: Number(m[2]) }, serviceWorkers: 'block' })
  page.setDefaultTimeout(60e3) // 軟體畫 3D 很慢，30 秒常常不夠
  const seen = new Map() // 同一類訊息只印第一次，最多 20 種，免得洗版
  const say = s => { const k = s.slice(0, 40), n = (seen.get(k) || 0) + 1; seen.set(k, n); if (n === 1 && seen.size <= 20) console.log(s.slice(0, 500)) }
  page.on('pageerror', e => { errors++; say('頁面錯誤：' + e.message) })
  page.on('console', x => {
    if (/GL Driver Message/.test(x.text())) return
    if (x.type() === 'error') errors++
    if (['error', 'warning'].includes(x.type())) say(`主控台 ${x.type()}：${x.text()}`)
  })
  await page.route('**/*', r => {
    const u = new URL(r.request().url())
    if (u.origin !== ORIGIN) { say('擋掉外部連線：' + u.origin); return r.abort() }
    let file = join(root, decodeURIComponent(u.pathname))
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) return extname(u.pathname) ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ body: readFileSync(join(root, 'index.html')), contentType: TYPES['.html'] }) // 前端路由
    if (!realpathSync(file).startsWith(root + sep)) return r.fulfill({ status: 403, body: '' })
    return r.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file).toLowerCase()] || 'application/octet-stream' })
  })
  const steps = (await import(pathToFileURL(resolve(stepsArg)).href)).default
  if (typeof steps !== 'function') throw new Error('步驟檔要 export default 一個函式')
  await page.goto(ORIGIN + '/')
  let n = 0
  await steps({
    page, url: ORIGIN + '/', log: (...a) => console.log(...a),
    shot: async name => {
      const f = join(shots, `${String(name || ++n).replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 60)}.png`)
      await page.screenshot({ path: f, timeout: 60000 }); console.log('截圖：' + f)
    },
  })
} catch (e) { failed = true; console.log('步驟失敗：' + (e?.message || e)) }
clearTimeout(timer)
await Promise.race([browser.close().catch(() => {}), new Promise(r => setTimeout(r, 5000))])
console.log(failed ? '結果：步驟沒跑完' : `結果：步驟跑完，頁面錯誤 ${errors} 個`)
process.exit(failed || errors ? 1 : 0)
