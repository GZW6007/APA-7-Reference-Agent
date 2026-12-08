# APA 7 Reference Agent

使用自己的 LLM，在瀏覽器檢查中英文 APA 第七版參考文獻。

## 直接開啟網站

**https://gzw6007.github.io/APA-7-Reference-Agent/**

不需要下載專案、安裝 Python 或啟動本機網頁伺服器。

1. 選擇 API 服務，填入 API 基底網址、金鑰及模型名稱。
2. 可先按「讀取模型清單」或「測試連線」。測試會呼叫指定 API，可能產生少量費用。
3. 上傳 PDF、DOCX、TXT，或貼上文字。
4. 選擇「檢查參考文獻列表」或「產生這份文件的引用」，按「開始分析」。
5. 對照每條原始引用、問題、建議寫法與待確認事項；可匯出 JSON / Markdown。

「看看示範結果」只展示虛構資料，不會呼叫 API。

## 支援的 API

| 選項 | API 基底網址 | 金鑰 |
| --- | --- | --- |
| Ollama 原生 | `http://127.0.0.1:11434` | 本機通常不需 |
| OpenAI Chat Completions / Responses | `https://api.openai.com/v1` | 使用者自己的 Key |
| Gemini generateContent | `https://generativelanguage.googleapis.com/v1beta` | 使用者自己的 Key |
| Groq | `https://api.groq.com/openai/v1` | 使用者自己的 Key |
| OpenRouter | `https://openrouter.ai/api/v1` | 使用者自己的 Key |
| 其他相容服務 | 自訂 HTTPS 基底網址 | 依服務設定 |

模型名稱可以自由輸入，不限制品牌或版本。`gemma4:12b`、Qwen 等 Ollama 模型需已安裝於使用者電腦；「讀取模型清單」會列出實際可用名稱。

服務必須允許瀏覽器跨來源請求（CORS），且模型需能遵循 JSON 結構指令。無法保證所有供應商、模型及瀏覽器皆相容。OpenAI 相容服務若不支援 JSON object，可改選「僅提示詞」；所有模式仍會驗證回覆結構，格式不符最多重試一次。HTTP 錯誤不會自動改協定或重送付費請求。

### Windows Ollama：不用終端機的設定

GitHub Pages 是 HTTPS 網站，Ollama 必須允許網站來源，瀏覽器也可能要求本機網路存取權。

1. 工作列的 Ollama 圖示 → Quit / 結束。
2. 開始功能表搜尋「編輯您帳戶的環境變數」。
3. 在使用者變數新增 `OLLAMA_ORIGINS`，值為 `https://gzw6007.github.io`。
4. 確定儲存後，從開始功能表重新開啟 Ollama。
5. 網站按「讀取模型清單」，並允許瀏覽器詢問的本機／區域網路存取權。

不需要公開 Ollama 到網際網路，不需要設定 `OLLAMA_HOST=0.0.0.0`。其他電腦的 `127.0.0.1` 指向該台電腦，無法直接存取你原本電腦的模型。

官方說明：[Ollama FAQ](https://docs.ollama.com/faq)、[Chrome 本機網路存取](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)。macOS / Linux 設定方式依 Ollama 官方文件。

## 分析流程與限制

- 文件在瀏覽器解析，保留原始行號；PDF 額外保留頁碼。掃描 PDF 沒有 OCR，請先辨識文字。多欄 PDF 的閱讀順序可能需人工調整。
- LLM 逐窗辨識真正的參考文獻列表，排除目錄、正文內引用與附錄；找不到列表就停止。
- LLM 辨識每條引用的起始行，合併續行，保留原文供使用者比對。區塊與切分仍可能受模型能力影響，請先確認完整性。
- 逐條檢查 APA 文字格式，列出問題、建議及不確定之處；低自評信心或 API 失敗會標記人工確認。自評信心不是校準過的正確率。
- 只對原文已有的 DOI 選用查詢 Crossref，不對所有條目進行文獻存在性搜尋。Crossref 無紀錄可能是其他 DOI 註冊機構，不等於文獻不存在。
- 未提供 DOI、未查證、查到 DOI、查證失敗與 APA 格式狀態分開呈現。
- 無法從解析後純文字確認原稿斜體、懸掛縮排、行距。建議中的 `*文字*` 代表需要斜體。
- 不可靠或缺漏資訊交由人工確認，模型仍可能犯錯；不宣稱 APA 認證或保證書目真實性。
- 檔案上限 20 MB、PDF 400 頁、文字 60 萬字元、一次 300 條引用。長文件會多次呼叫 API，可能花費數分鐘與 API 額度；可改貼參考文獻區塊節省用量。每次請求最多等待 4 分鐘，可停止並保留已完成結果。

APA 官方：[References](https://apastyle.apa.org/style-grammar-guidelines/references)。

## 隱私與金鑰

- 沒有應用後端、公開代理、追蹤碼或分析服務。
- API Key 只留在此分頁記憶體，不寫入 localStorage、GitHub 或匯出報告；重新整理後需重填。
- 文件文字直接送到使用者指定的 API。雲端供應商的資料保留規則依其政策；本機 Ollama 請求留在該台電腦。
- 可選的 Crossref 請求只送 DOI，不附帶 LLM 金鑰。
- 解析函式庫與 PDF worker 在建置時封裝，執行時不從第三方 CDN 載入腳本。
- 請勿將 API Key 寫入原始碼、議題、PR 或文件。

## 在 GitHub.com 維護與發布

網站來源在 `browser/`。直接在 GitHub.com 編輯檔案並提交到 `main` 後，Actions 會測試、建置並更新 GitHub Pages。

首次設定：Repository → Settings → Pages → Build and deployment → Source 選 **GitHub Actions**。部署狀況可在 Actions 的 **Browser app and GitHub Pages** 查看。成功後網址顯示於 Settings → Pages 與 github-pages deployment。

| 路徑 | 功能 |
| --- | --- |
| `browser/index.html`、`style.css`、`app.js` | 介面、互動與報告匯出 |
| `browser/providers.js` | 四種 API 協定、模型清單、回覆驗證 |
| `browser/workflow.js` | 區塊辨識、切分、逐條 APA 審查、DOI 證據 |
| `browser/extract.js` | PDF / DOCX / TXT 瀏覽器解析 |
| `browser/test/` | 不需 API Key 的協定與流程測試 |
| `.github/workflows/pages.yml` | 自動測試、建置與 Pages 部署 |

開發者可選擇在 Node.js 24 執行 `npm ci`、`npm test`、`npm run build`；一般使用者不需要執行這些指令。

## 舊版 Python CLI / FastAPI

`src/`、`tests/`、`start-web.bat` 保留舊版 CLI / 本機伺服器實作；GitHub Pages 不依賴這些檔案。新的網站流程以 `browser/` 為準。

## 驗證範圍

自動化測試包含實際 PDF、DOCX、TXT 範例的瀏覽器解析，並使用模擬 API 回覆驗證請求格式、金鑰傳送、結構驗證、跨行中文引用、區塊不存在時停止、DOI 狀態及部分失敗保留。這些測試不代表已測試使用者的金鑰、實體 Ollama 或各模型的 APA 判斷準確率。

## License

MIT，詳見 [LICENSE](LICENSE)。
