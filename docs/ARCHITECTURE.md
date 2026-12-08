# v0.6.1 架構

本版本從 GitHub v0.2.0 重建，新增獨立的 AI 網頁流程。舊 CLI 透過原本的 pipeline.py 運作，避免把兩種回報格式混用。

## 網頁流程

```mermaid
flowchart TD
    A[上傳文件或貼上文字] --> B[Source 文字與頁碼位置]
    B --> C{功能模式}
    C --> D[分段定位文獻清單]
    D --> E[重疊視窗切分完整條目]
    E --> F[原文 DOI 查詢]
    F --> G[逐筆欄位抽取與 APA 建議]
    C --> H[辨識單篇文獻前段資訊]
    H --> I[DOI metadata 與候選引用]
    G --> J[原文與候選並列]
    I --> J
```

## 模組

| 模組 | 責任 |
|---|---|
| `launch.py` | 本機依賴安裝、UTF-8 啟動紀錄、埠選擇、健康檢查、自動開啟瀏覽器 |
| `llm.py` | Provider 設定、Ollama／Gemini HTTP、結構化輸出、Pydantic 驗證與最多一次格式重試 |
| `ai_workflow.py` | 原文位置、清單偵測、條目切分、欄位抽取、APA 審查、單篇候選引用 |
| `providers/crossref.py` | 書目來源查詢；AI 流程只呼叫 `lookup_doi` |
| `apa.py` | 既有 DOI 格式規則及部分來源 formatter |
| `web/app.py` | 上傳大小限制、暫存檔生命週期、錯誤呈現、匯出 |
| `web/static/` | 可視化 LLM 設定、兩種功能、卡片、篩選、下載 |
| `pipeline.py` / `cli.py` | 保留原 v0.2.0 規則式 CLI |

Ollama 的 chat 使用 `stream=false` 與 JSON Schema 的 `format`。本機 HTTP 不使用系統代理，也不接受 redirect；網址限 loopback，避免誤把文件送到任意遠端。Gemini 僅在明確選取時呼叫固定 Google 網址，Key 放 header、不放 URL。

LLM JSON 與跨欄位範圍都經檢查。模型回傳 JSON／schema 不合法可重試一次；HTTP 錯誤、範圍衝突或可能漏列會直接停止。模型回傳的 confidence 僅是自評。

原文是資料而非指令；prompt 明確要求忽略文件內指令。但模型仍可能判斷錯誤或產生錯誤引用，因此所有候選皆需人工核對。DOI／數字新值檢查只是一道限制，不能保證其他欄位完全不會被模型改錯。

公開部署、跨電腦 Ollama、持久化歷程與即時逐筆進度並未包含於本機 PoC。
