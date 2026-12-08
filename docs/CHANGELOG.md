# v0.6.1 — 2026-12-08

- 新增標準函式庫啟動器 `launch.py`：建立／檢查虛擬環境、依賴套件更新、UTF-8 啟動紀錄。
- 伺服器健康檢查通過後才自動開啟瀏覽器；8000 被占用時選用可用的其他埠。
- 相同版本已在執行時重用既有服務，不強制終止其他程序。
- `startup.log` 保存完整安裝與啟動錯誤，加入 `.gitignore`。
- 保留 `python -m apa7_agent.web.app` 啟動入口。
- 本機 Web 不再要求 Uvicorn 的額外加速套件，減少不必要的原生套件安裝。
- GitHub Actions 增加 Windows／Linux 測試與批次檔啟動冒煙測試。

# v0.6.0 — 2026-12-08

從 GitHub v0.2.0 重建；未恢復 v0.5.0 原始檔。

- 可視化 Ollama／Gemini 設定與測試連線，預設 Ollama + `gemma4:12b`。
- Ollama 不需 API Key；Gemini 欄位依 Provider 切換顯示。
- 分段清單辨識、跨行條目切分、原文行號與 PDF 頁碼。
- 格式狀態與 DOI 查證分開；無 DOI 仍做格式分析。
- 單篇文獻引用產生、資料不足提示、候選匯出。
- Pydantic schema 驗證、格式重試與錯誤說明。
- Windows `start-web.bat` 啟動檔。
- 既有規則 CLI 保留，與 AI 網頁流程獨立。
