# AI_Agents_office（專案開發局）

```bash
npm install
npm run dev      # 本機開發：自動掛假 runtime，資料存 localStorage（key: bear-office:mockdb）
npm run build    # 輸出 dist/，可直接當 claude.ai artifact 發布（base: './'）
npm test         # Vitest：domain 規則、樓層表、store（接假 runtime）
```

## 結構
```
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
├─ runtime/                   window.claude 型別、本機假 runtime、假資料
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
