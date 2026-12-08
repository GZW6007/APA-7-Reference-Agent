# APA 7 Reference Agent

以 LLM 協助辨識參考文獻、檢查 APA 7 與產生候選引用的 Python / FastAPI 應用。

**v0.6.1 是以 GitHub v0.2.0 為基底重建的版本**，整合先前討論的主要網頁流程及 Ollama 支援，並非找回原本 v0.5.0 的逐檔備份。

## 兩個網頁功能

1. **檢查論文參考文獻**：上傳 PDF、DOCX、TXT、Markdown，或貼上文字。先由 AI 分段定位清單，再辨識完整條目的起訖行號，逐筆抽取欄位及檢查格式。
2. **產生單篇文獻引用**：上傳單篇文件，或貼上 DOI／書目資訊，產生待人工核對的 APA 7 候選引用。

預設連接本機 **Ollama**，服務網址 `http://127.0.0.1:11434`、模型名稱 `gemma4:12b`；模型必須已安裝在使用者的 Ollama。可以在介面改成 `ollama list` 中的其他模型名稱。

網頁直接顯示 Provider、Model、服務網址、API Key 與測試連線功能。Ollama 不需 API Key；選 Gemini 後才顯示 Key 欄位。

## Windows 最簡單的啟動方式

1. 解壓縮整份專案。
2. 確認電腦已安裝 Python 3.10 以上版本、Ollama，以及欲使用的模型。
3. 在含 `pyproject.toml` 與 `launch.py` 的資料夾，雙擊 `start-web.bat`。
4. 初次啟動會建立 `.venv` 並安裝套件；保持命令視窗開啟。
5. 伺服器健康檢查通過後會自動開啟瀏覽器，預設 <http://127.0.0.1:8000>。若 8000 被占用，會改用 8001–8010 中可用的埠；請以視窗顯示的 `READY` 網址為準。
6. 保持 Ollama 預設設定，按「測試連線與 JSON 輸出」。成功後上傳文件或貼上文字。

若批次檔無法開啟，在專案資料夾開啟 PowerShell，直接執行：

```powershell
py launch.py
```

若仍失敗，請提供同資料夾的 **`startup-bootstrap.log` 與 `startup.log`**。批次檔會在呼叫 Python 前建立紀錄，保留 Python 找不到或無法執行的錯誤；Python 成功開始執行後，`startup.log` 才會記錄安裝與伺服器輸出。

若兩個紀錄檔都沒有出現，請在此資料夾開啟 PowerShell，執行 `cmd /k call start-web.bat` 並提供畫面截圖；這通常表示批次檔尚未實際執行，或資料夾不可寫入，尚不能據此判斷是哪一個原因。啟動器會在依賴套件已備妥時略過安裝，不必每次重新下載。

也可使用傳統的手動啟動方式：

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[all]"
.\.venv\Scripts\python.exe -m apa7_agent.web.app
```

若 `py` 不存在，第一行改用 `python -m venv .venv`。

### 確認 Ollama

```powershell
ollama list
```

把結果中完整的模型名稱填入網頁。例如確實列有 `gemma4:12b`，才可使用這個名稱。專案不會替你自動下載模型。

若 Ollama 沒有啟動，可以在另一個 PowerShell 執行 `ollama serve`。若顯示埠已被占用，可能是 Ollama 已經在背景執行；先用網頁測試連線。

**本機 Python 後端和 Ollama 必須在同一台電腦。** `127.0.0.1` 指的是後端所在電腦。此 PoC 僅接受本機 Ollama 位址，尚未開放任意遠端網址。放到 GitHub 儲存程式碼不等於部署後端；GitHub Pages 無法執行這個 Python 服務。

## Linux / macOS

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e ".[all]"
.venv/bin/python -m apa7_agent.web.app
```

## Gemini

選 Google Gemini，填入你帳號可用的模型名稱及 Key，然後測試連線。不會永久保存 Key；重新整理頁面後需重新填入。

- 建立 Key：<https://aistudio.google.com/app/apikey>
- 官方資料使用條款：<https://ai.google.dev/gemini-api/terms>

使用雲端模式會把待分析的文字與可用書目資料傳給 Google；免費額度、支援模型及資料政策依供應商當下規定。此版本不支援 OpenAI、OpenRouter 或 Groq，但 LLM 呼叫集中在獨立模組，可後續擴充。

## 分析與查證原則

- 找不到可靠的參考文獻清單就停止，避免把正文當成文獻。
- 不以換行作為一筆文獻；模型只回傳條目行號，原文由程式擷取。
- 分段定位與分段切分採重疊視窗；越界、重疊衝突或明顯漏列會停止，避免靜默產出破碎清單。
- 沒有標題、沒有 DOI 的清單仍可嘗試辨識。無標題的辨識能力取決於實際模型。
- 只查原文中已有的 DOI，不以模糊標題搜尋替換文獻。
- 格式狀態與 DOI 查證分開：`format_passed`、`needs_correction`、`undetermined`，另列 DOI 查證結果。
- DOI 查不到不等於文獻不存在。
- 模型候選若引入原文與外部資料都未提供的 DOI 或數字，會隱藏並要求人工確認。
- 候選引用不自動覆寫原文；可匯出完整 JSON、報告及待核對候選 TXT。
- 模型自評信心不是準確率或經過校準的機率。

## 資料與限制

- Ollama 模式的模型請求僅傳給本機服務，程式不呼叫 Gemini。若使用本機 Ollama 的雲端模型／特殊代理，其路由需自行確認；本專案未驗證模型實際執行位置。
- 啟用 Crossref 只傳送 DOI；不傳整份論文。可在網頁關閉。
- 檔案暫存在本次請求的臨時目錄，分析結束或失敗後移除。Key 不會進報告或快取。
- 這是供個人電腦執行的 PoC，預設只監聽 `127.0.0.1`。尚未加入公開多人服務需要的登入、排程及資源隔離。
- 每檔最多 15 MB、PDF 最多 400 頁、擷取文字最多 600,000 字元、清單最多 300 筆。
- 長篇文件會進行多次模型呼叫；本機模型可能需要數分鐘以上。初次載入模型的單次請求逾時為 300 秒。
- 掃描 PDF 需先 OCR；雙欄版面、複雜表格及 OCR 噪音仍可能辨識失敗。
- 純文字不保留原稿斜體及凸排，不能宣稱完整 APA 7 合規。
- 單篇功能先檢視文件前段。DOI 須在前段原文出現且與模型抽取一致，才查詢；複雜排版仍需人工確認 DOI 屬於本篇。
- 只有非 DOI 網址時不抓取頁面，也不產生無證據的完整引用。請貼書目資訊或上傳文章。
- Crossref formatter 目前僅處理部分期刊與書籍類型；會議論文、章節與特殊來源須人工複核。

## 測試

```bash
.venv/bin/python -m pip install -e ".[all,dev]"
.venv/bin/python -m unittest discover -s tests -v
node --check src/apa7_agent/web/static/app.js
```

測試包含真實 PDF／DOCX 解析、模擬的 30 筆跨行條目、無標題中英文清單、DOI 證據分離、JSON 驗證與重試，以及模擬 Ollama HTTP 服務。**這些測試不代表已在你的硬體上驗證 `gemma4:12b` 的實際辨識品質。**

## 原始 CLI

原 v0.2.0 的規則式 CLI 保留：

```bash
apa7-ref check examples/sample_references.txt --offline
```

CLI 沿用舊格式與查證狀態，**沒有使用本次的 LLM 網頁流程**。欲測試 Ollama，請使用網頁。

## GitHub 備份

先在本機確認新版可用。之後可從 github.com 更新原始碼；保留 `src/`、`tests/`、`docs/`、`.github/` 等結構。不要上傳 `.venv` 或任何 API Key。

若希望先保存完整版本而不逐檔更新，可在 GitHub 的 **Releases → Draft a new release** 建立版本，將專案 ZIP 當作 release asset 上傳；這會保存下載檔，**不會替換 repo 原始碼**。

詳細架構見 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，驗證範圍見 [docs/TESTING.md](docs/TESTING.md)。

## API 參考

- Ollama 本機 API：<https://docs.ollama.com/api/introduction>
- Ollama chat / JSON Schema：<https://docs.ollama.com/api/chat>
- Gemini：<https://ai.google.dev/gemini-api/docs>
- Crossref：<https://www.crossref.org/documentation/retrieve-metadata/rest-api/>
