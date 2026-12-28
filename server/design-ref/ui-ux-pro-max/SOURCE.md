# 設計參考資料庫

取自 [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill)（MIT，見 LICENSE），commit 336a501（2026-12-27），只拿 `src/ui-ux-pro-max/data/` 裡的 9 個表，沒拿 Python 腳本。2026-12-28 放進來前看過內容：外部網址只有 Google Fonts 和文件連結，沒有夾帶指令。

設計師開工時，後端會把這個資料夾複製到工作資料夾的 `design-ref/`，做完、commit 前刪掉（不會進專案的 repo）。

| 檔案 | 內容 | 怎麼用 |
|---|---|---|
| products.csv | 約 190 種產品類型 → 推薦風格、配色方向、重點 | 先用 Grep 找最像的產品類型 |
| ui-reasoning.csv | 同上產品類型 → 決策規則、反模式 | 看這類產品不要做什麼 |
| styles.csv | 約 90 種風格的顏色、效果、適合／不適合、無障礙 | 挑主題 A／B |
| colors.csv | 每種產品類型一組完整配色（主色、強調、背景、邊框、錯誤…） | 當配色起點，再自己調對比 |
| typography.csv | 約 70 組字體搭配和氣質 | 參考氣質；畫面稿只用系統字 |
| ux-guidelines.csv | 約 140 條 UX 規則（Do／Don't、嚴重度） | 畫完自我檢查 |
| app-interface.csv、landing.csv、charts.csv | App 介面、著陸頁、圖表的做法 | 有用到才查 |

更新：重新從上游拿這 9 個檔，看過內容再換，改這份的 commit 和日期。
