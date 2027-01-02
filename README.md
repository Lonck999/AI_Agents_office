# AI_Agents_office（專案開發局）

一棟 3D 的 AI 辦公大樓：每個科室一層樓，你的 AI 對話是承辦人；佈告欄管專案、任務牆照急迫程度發金幣，
專案和步驟會跟你自己的 GitHub Projects 同步。

## 怎麼操作（圖解）

設定好之後，要做的事幾乎都在畫面下方的 **「局長室」**（總控台）：等你決定的事、每個專案做到哪、開新專案、回報 bug／加功能。

![工作科流程：哪些步驟要你決定](docs/guide/flow.png)

| | |
|---|---|
| ![開新專案](docs/guide/guide-1.png) | ![回答問題、看進度](docs/guide/guide-2.png) |
| ![修改做好的專案](docs/guide/guide-3.png) | |

1. **開新專案**：局長室 →「＋ 新建專案」，寫名稱和「要做什麼、做到哪算完成」。分類企鵝決定科室和 repo 名稱，你確認後才建 repo。
2. **回答問題、按同意**：局長室「等你決定」（1F 交流區也看得到）。PM 每題附建議，同一輪可以「全部照建議」。
3. **看架構、設計、進度**：局長室裡每個專案的「架構和設計」「任務牆」「看 PR」。
4. **同意合併**：科長審完沒問題，會出現在「等你決定」。
5. **修 bug／加功能**：PR 合併後，局長室 →「回報 bug／加功能」。


## 倉管（值班角色）

家庭科的倉管不做專案，天天顧一本家裡的帳（東西放哪、什麼時候到期）。帳本在辦公室外面，預設 `~/home-stock/stock.py`（`OFFICE_STOCK` 可以改資料夾），規則只寫在帳本裡；沒有帳本就什麼都不做。每天早上 9 點後把快到期、到期的合成一則傳到 Telegram，點倉管看每個位置有什麼。登記由遙控的 Claude Code 做。要加別的值班角色：`src/domain/floors.ts` 的 `DUTY`。

## 廚師（值班角色）

家庭科的廚師管兩件事：發現的食譜，和每次做菜的檢討（這次吃起來、哪裡可以改進、原因、下次怎麼改）。帳本預設 `~/home-kitchen/cook.py`（`OFFICE_COOK` 可以改資料夾），一樣由遙控的 Claude Code 登記、辦公室只顯示，不發通知。點廚師看食譜，上次說好的「下次這樣改」放在最前面。
## 開始用（本機版）

需要：**Node 22.18 以上**、[GitHub CLI（gh）](https://cli.github.com)，以及下面任一種 AI：

| AI | 怎麼準備 |
|---|---|
| Claude（Claude Code 訂閱） | 裝 [Claude Code](https://claude.com/claude-code)，在終端機跑 `claude` 登入 |
| ChatGPT（Codex CLI 訂閱） | `npm i -g @openai/codex`，跑 `codex login` |
| Gemini（Gemini CLI） | `npm i -g @google/gemini-cli`，跑 `gemini` 登入 |
| API key | Anthropic / OpenAI / Google AI Studio 任一把 key（按用量計費） |

```bash
gh auth login                       # 還沒登入的話；權限要有 project、repo（不夠就 gh auth refresh -s project,repo）
npm install
npm run dev                         # 開 http://localhost:5173
```

第一次打開會先看到「請先到1F 服務大廳 登入自己的AI跟github，否則無法使用。」；到 1F 服務大廳點「服務台」打開設定精靈（沒設定完之前其他功能都不能用，設定好之後就不會再出現）：

1. **連接 AI**：自動偵測 Claude Code／Codex／Gemini CLI 有沒有裝、有沒有登入，也可以貼 API key；按「測試並使用」有回應就連上了。
2. **連接 GitHub**：用 gh 的登入。可以建一個新的 GitHub Project（Status、專案、Start date、Target date 欄位會自動設好），或選現有的（缺欄位會自動補上，只加不改）。

之後在 1F 佈告欄「新建專案」（只填名稱和說明）。打開佈告欄或任務牆會自動把步驟和進度同步回來。設定之後可以在 1F 服務大廳或「局長室」重新打開。

### 工作流程（分類 → PM → SA）

都用你連的 AI 想，要問你的事都在局長室的「等你決定」（也在 1F 交流區最上面）回覆：

1. **分類**（佈告欄旁的企鵝）：新專案貼上後頭上冒 ❗，點牠回答幾個問題，牠決定科室並建議 repo 名稱。你按「確認」才會建私人 repo、在 GitHub Project 加分類和第一張「專案規劃」草稿卡，並把 repo 綁給那個科室的科長。
2. **PM**（柴犬）：走到 1F 交流區問你需求，每題附建議答案，同一輪可以「全部照建議」或只改幾題；問清楚後走去交接給 SA（💬）。
3. **SA**（貓咪）：有疑問頭上冒 ❓ 去找 PM，PM 再到交流區問你、判斷答案清不清楚。規劃好後選技術棧，架構圖和流程圖（Mermaid）放在 2F 會議室；你在交流區的卡片按「同意」或回覆意見讓它修改。

4. **切小功能**：架構同意後，SA 把專案切成小功能，每個都從資料庫、後端做到畫面，能單獨展示、單獨驗證，有驗收條件和展示方式。數量不限（只有 30 個的安全上限），卡片會附預估：幾個小功能、要做幾次瀏覽器測試。你同意切法才開工，回「先做前 N 個」就只做前幾個，也可以回覆意見讓它重切。
5. **開發**：一個小功能做完才做下一個。每個人寫完自我檢查，設計驗收畫面，合回整合分支後再跑一次全部測試；進度在科室的任務牆看。全部做完、測試都過就自動 push 開 PR，交給科長。
6. **科長退件**：科長在這個 PR 找到問題時，照檔案位置分給資料庫／後端／前端去修，修完重新測過就自動 push 更新 PR，科長再看一次。修了 3 輪還被退就先問你。
7. **回報 bug／加功能**：PR 合併後，在任務牆那個專案底下按「回報 bug」或「加功能」。PM 問清楚後交給 SA 切，後面流程一樣，最後開新的 PR。修 bug 時工程師要先寫出能重現問題的測試。上一個 PR 還沒合併時不能送。

測試由後端自己跑（`server/verify.ts`），不採信 AI 回報的結果，沒有測試就不放行。測試是 AI 寫的程式，所以關在 [sandbox-runtime](https://github.com/anthropics/sandbox-runtime) 沙盒裡跑；沙盒開不起來就停下來，不會直接跑。第一次用先跑 `npm run check:sandbox` 確認這台電腦能用。

前端工程師可以自己開無頭瀏覽器看畫面（`server/browser.mjs`）：讀打包好的資料夾、照步驟檔點擊和截圖，不開連接埠、沒有外網。要先裝好 Playwright 的瀏覽器（`npx playwright install chromium-headless-shell`），沒裝就跳過這一步。

目前只有「工作」科有團隊。

### 科長（Code Review＋合併 PR）

每個科室樓層都有一位科長。點科長綁上這個科室的 repo（一個 repo 只歸一個科室），後端開著時每小時看一次新的 PR：

- 用你連的 AI 做 Code Review，報告寫在科長那裡。
- 有問題：在 GitHub PR 留 review（逐行）。自己開的 PR GitHub 不給 Request changes，會留一般 Comment。
- 完全沒問題、沒衝突、CI 全過（沒設 CI 就跳過）、不是草稿 PR：請求合併，標題列會顯示，網頁開著會跳桌面通知。
- 你按「同意合併」才用 merge commit 合併；保留分支並改名為 `(已合併)原名`。你同意前 PR 又有新推送，舊請求作廢、重新 review。
- PR 說明寫一行 `步驟：專案名稱 - 步驟`，合併後那個步驟自動完成、拿金幣、GitHub 卡改成完成。

- 資料和設定都在 `data/`（不進 git）。API key 存在 `data/config.json`（權限 600），不會傳到網頁。
- 後端只聽 `127.0.0.1:5180`，而且只接受本機頁面送來的請求。
- `npm start`：打包後只開後端，網址 http://127.0.0.1:5180。

### 用手機操作（Telegram）

給已經用 Telegram 遙控 Claude Code 的人：共用同一個 bot。後端只送訊息、不收訊息（一個 bot 只能有一個程式收），你的回覆由 Claude Code 收，再交給 `POST /api/remote`。

- 要你決定的事都會傳過來，每件有編號：分類、PM 和 SA 的問題、架構、切法、設計（附可以點的 HTML）、卡住、合併、出錯。回「#12 同意」或「#12 改成藍色」；PM 同一輪的問題合成一則，回「同意」＝全部照建議，「2. 不用」一行一題改其中幾題
- `/api/remote` 收 `{ cmd, target, text }`：`list` 看進度、`ok 編號`、`say 編號 內容`、`new 專案 說明`、`bug 專案 內容`、`feature 專案 內容`
- 編號只認你看到的那一版：處理過的、PR 又有新推送的，舊編號就沒用
- 設定：環境變數 `OFFICE_TELEGRAM_ENV`＝放 `TELEGRAM_BOT_TOKEN=…` 的檔案路徑、`OFFICE_TELEGRAM_USER`＝你的 Telegram 使用者編號。token 不會給網頁、不會傳給寫程式的 AI，錯誤訊息也會遮掉

## 開發

```bash
npm run dev      # 後端（server/）+ Vite；後端沒開時頁面會改用 localStorage 假資料
npm run build    # 輸出 dist/；也可以直接當 claude.ai artifact 發布（base: './'，在 claude.ai 裡用 window.claude）
npm test         # Vitest：domain 規則、樓層表、store、本機後端
```

GitHub 上的寫法：每個專案是 Project 裡「專案」單選欄位的一個選項；
每個步驟是 Project 上一張卡（我們建草稿卡，要寫程式時可以在 GitHub 上轉成某個 repo 的 issue，同步照樣讀得到），標題「專案名稱 - 步驟」，欄位 Status（未進行／進行中／完成／已暫停，英文的 Todo／In Progress／Done 也認得）、Start date、Target date。

## 結構
```
server/                       本機後端（Node 直接跑 TS）：index.ts 路由、store.ts 資料、config.ts 設定、ai.ts、github.ts
scripts/                      dev.mjs（一起開前後端）、github-sync.mjs（artifact 版手動同步）
src/
├─ App.vue                    掛 #stage、啟動引擎、store.connect()、provide 引擎導覽 api
├─ domain/                    純資料規則與型別（無 Vue、無 Three.js），引擎和元件共用
│  ├─ types.ts                Item / Member / Msg / ReqDoc ...
│  └─ rules.ts                waitH、科室、動物、任務等級、金幣計算...
├─ stores/office.ts           Pinia：db 訂閱、所有衍生資料（members/me/未讀/門禁...）、所有寫入
├─ three/                     3D 引擎（TS）：watch store → 重蓋場景；只輸出 view model 和導覽動作
│  ├─ index.ts                mountOffice()：組裝、導覽、開視窗、迴圈、dispose
│  ├─ kit.ts                  尺寸、顏色、材質快取、rbox/put、固定種子亂數
│  ├─ models.ts               員工（各種動物）、辦公桌、家具、植物
│  ├─ plan.ts                 樓層表（純資料）：1F 大廳、2F 局長、每科室一層、頂樓花園
│  ├─ build.ts                一次蓋樓的上下文：zone、會動的物件、招牌、玻璃牆、外殼
│  ├─ floors/                 lobby・boss・dept・garden
│  ├─ rig.ts / input.ts       渲染器與鏡頭運動 / 拖曳、縮放、點擊
│  └─ labels.ts / animate.ts  3D 標籤資料與定位 / 每幀小動作
├─ audio/sound.ts             Web Audio 合成音效
├─ bridge.ts                  引擎 → Vue：view（看哪裡）、labels（3D 標籤）、sheet、toast
├─ composables/useOffice.ts   useOffice()：引擎導覽動作（切樓層、開視窗、音效）
├─ runtime/                   window.claude 型別；local.ts 接本機後端、mock.ts 假資料
├─ composables/useLocal.ts    本機版：設定狀態、GitHub 同步
└─ components/                TopBar・FloorChips・DockBar・LabelLayer/LabelTag・EmptyState・ToastMsg
                              SheetHost + sheets/（8 個彈出視窗）・ReqRow・CoinTag・LinkText
```

## 資料流
```
claude.ai db ──onSnapshot──▶ Pinia store ──computed──▶ Vue 元件（標題列、視窗）
                                  │
                                  └──watch──▶ 3D 引擎重蓋場景 ──▶ bridge（labels/view）──▶ Vue
使用者操作 ──▶ 元件呼叫 store 動作（寫 db）或引擎動作（切樓層、開視窗）
```

## 設計重點
- **資料只有一份**：都在 store。元件用 `computed` / `storeToRefs` 讀，引擎用 `watch` 跟著重蓋。
- **寫 db 前先 `plain()`**：store 讀出來的是 reactive Proxy，不能被 structured clone，直接寫會失敗。
- **3D 標籤**：Vue 畫元素並把 DOM 回填到 `label.el`，引擎每幀直接寫 `transform`，不經過響應式。
- **門禁 30 分鐘自動上鎖**：store 裡有每 30 秒更新的 `now`，讓 `doorState` 會自己變。

- **引擎狀態不散在全域**：每次重蓋都 `new Build()`，舊的整包丟掉；鏡頭狀態在 `Rig`。
- **卸載乾淨**：`office.dispose()` 會停迴圈、拆事件、釋放幾何體（HMR 不會越疊越多）。

## 測試
- `src/domain/rules.test.ts`：等待時間、動物雜湊、任務等級排序、金幣
- `src/three/plan.test.ts`：樓層表（「其他」層何時出現、朋友看不到科室）
- `src/stores/office.test.ts`：接假 runtime 跑真實讀寫路徑——門禁、撤案、公開資料不含標題、送禮上限、任務牆金幣。
  其中「撤案寫得進去」是 `plain()` 的回歸測試：拿掉 `plain()` 這組會紅。
