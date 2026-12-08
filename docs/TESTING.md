# v0.6.1 驗證紀錄

日期：2026-12-08。

- `python -m unittest discover -s tests -v`：35 項通過。
- `node --check src/apa7_agent/web/static/app.js`：通過。
- JavaScript DOM 互動檢查：Ollama／Gemini 欄位切換、Ollama 無 Key 請求、測試連線、檢查結果呈現與篩選、單篇模式結果呈現通過。API 回應為測試用資料。
- `git diff --check`：通過。
- 啟動器實際啟動 Uvicorn、健康檢查回傳 HTTP 200、產生 READY 網址、正常停止：通過（Linux）。
- 已新增 Windows／Linux GitHub Actions；本次尚未在 GitHub 執行其 Windows job。

## 已涵蓋

- 真實 PDF 文字擷取與頁碼位置。
- 真實 DOCX 段落順序。
- 模擬 30 筆跨行文獻。
- 無標題的中英文清單、沒有 DOI 的格式分析。
- 沒有清單、範圍衝突、疑似漏列、低信心的處理。
- DOI 查證與格式狀態分離。
- 單篇引用優先使用查得的 metadata。
- 不從單獨網址虛構完整引用。
- JSON schema 驗證與最多一次格式重試。
- 真實 HTTP 請求至模擬 Ollama 服務，確認 `/api/chat`、`stream=false`、JSON Schema、模型名稱及無 Authorization header。
- Web 檔案上傳與單篇／清單兩條端點處理路徑。

## 尚未驗證

- 使用者 Windows 電腦上的 `gemma4:12b`、GPU／RAM 用量、辨識品質及速度。
- 真實 Gemini 帳號或真實 Crossref 線上查詢；服務證據以測試資料驗證流程。
- Chromium 視覺截圖檢查：環境缺少瀏覽器執行檔，瀏覽器下載受到 403 限制，未完成。DOM 檢查不能取代真實瀏覽器的版面驗證。
- Windows 啟動批次檔尚未在 Windows 執行；其 Python 啟動命令與後端已於 Linux 驗證。

## 建議本機驗收順序

1. 先用網頁測試連線。
2. 貼上 2–3 筆中英文文獻，包含跨行與無 DOI 條目。
3. 將一份已知筆數的清單貼入，核對切分筆數。
4. 上傳同份清單的 PDF，核對是否因版面造成錯誤。
5. 測試單篇文獻與 DOI 輸入。
6. 確認後再上傳完整論文；保留原文、JSON 與實際錯誤訊息供修正。
