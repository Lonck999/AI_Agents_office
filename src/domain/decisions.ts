// 會議紀錄：局務會議（局長和 Claude 討論）定下來的規則。新的決定往後加，不改舊的紀錄
export interface Decision { date: string; topic: string; items: string[] }

export const DECISIONS: Decision[] = [
  {
    date: '2026-12-11',
    topic: '專案開發局的定位',
    items: [
      '開放給大家個人使用：每個人下載後，連接自己訂閱的 AI 和自己的 GitHub。',
      '第一次打開先看到「請先到1F 服務大廳 登入自己的AI跟github，否則無法使用。」，AI 和 GitHub 都設定好之後就不再出現。',
      '服務大廳＝使用說明＋連接 AI 與 GitHub，放在同一個視窗。',
      '佈告欄新建專案：建一個私人 repo、在 GitHub Project 加分類和第一張卡（草稿卡），總看板可以一次看所有專案。',
      'AI 要寫進 GitHub 的事，都要先經過局長同意。',
    ],
  },
  {
    date: '2026-12-11',
    topic: '科長的職責',
    items: [
      '每個科室固定有一位科長（之後還會有其他角色），負責 Code Review 和合併 PR。',
      '科室各自綁 repo，一個科室可以綁好幾個；科長只管自己科室的 PR。',
      '後端開著時每 1 小時檢查一次新的 PR；同一個 PR 只看最新推上來的版本。',
      '有問題：報告給局長，並在 GitHub PR 上逐行留 review（自己開的 PR 只能留 Comment）。',
      '有任何一條問題就不請求合併，建議事項也算。',
      '請求合併的條件全部都要過：AI review 沒有任何問題、沒有衝突、CI 全過（沒有 CI 就跳過）、不是草稿 PR。',
      '局長同意前 PR 又有新推送：舊的請求作廢，重新 review 再請示。',
      '局長同意後用 merge commit 合併到 main，保留分支並改名為「(已合併)原名」。',
      '只有「請求合併」才跳桌面通知；科長頭上、標題列、局長室都會顯示件數。',
      'PR 說明寫「步驟：專案名稱 - 步驟」，合併後該步驟自動完成、拿金幣、GitHub 卡改成完成。',
    ],
  },
]
