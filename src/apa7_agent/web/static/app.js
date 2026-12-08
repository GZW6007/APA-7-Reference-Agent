"use strict";
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const state = { mode: "checker", report: null, busy: false, filter: "all" };
const labels = { format_passed: "格式初檢通過", needs_correction: "需修正／確認", undetermined: "無法確定" };
const models = { ollama: "gemma4:12b", gemini: "gemini-2.5-flash-lite" };
let activeProvider = "ollama";

function node(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = value;
  return item;
}
function errorMessage(message) { $("#errorBox").textContent = message; $("#errorBox").hidden = false; }
function settings(form) {
  const provider = $("#provider").value;
  const model = $("#model").value.trim();
  if (!model) throw new Error("請填入模型名稱；Ollama 可使用 ollama list 確認。");
  if (provider === "gemini" && !$("#apiKey").value.trim()) throw new Error("請先填入 Gemini API Key。");
  form.append("provider", provider); form.append("model", model);
  if (provider === "ollama") form.append("base_url", $("#baseUrl").value.trim());
  else form.append("api_key", $("#apiKey").value.trim());
  return form;
}
function lock(busy) {
  state.busy = busy;
  $$("button, input, select, textarea").forEach((item) => { item.disabled = busy; });
}
$("#provider").addEventListener("change", () => {
  models[activeProvider] = $("#model").value;
  activeProvider = $("#provider").value;
  const local = activeProvider === "ollama";
  $("#model").value = models[activeProvider];
  $("#baseUrlField").hidden = !local; $("#apiKeyField").hidden = local;
  $("#ollamaGuide").hidden = !local; $("#geminiGuide").hidden = local;
  $("#connectionBadge").textContent = local ? "Ollama · 本機執行" : "Gemini · 雲端服務";
  $("#connectionStatus").textContent = "設定已變更，請重新測試連線。";
});
["#model", "#baseUrl", "#apiKey"].forEach((selector) => $(selector).addEventListener("input", () => {
  $("#connectionStatus").textContent = "設定已變更，請重新測試連線。";
}));
async function post(url, form) {
  let response;
  try { response = await fetch(url, { method: "POST", body: form }); }
  catch { throw new Error("無法連線到本機 Python 後端，請確認 PowerShell 的伺服器仍在執行。"); }
  let body;
  try { body = await response.json(); }
  catch { throw new Error(`伺服器未回傳 JSON（HTTP ${response.status}），請檢查後端是否正常。`); }
  if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : `請求格式錯誤（HTTP ${response.status}）。`);
  return body;
}
$("#testConnection").addEventListener("click", async () => {
  if (state.busy) return;
  try {
    const form = settings(new FormData());
    lock(true); $("#connectionStatus").textContent = "正在連線並測試 JSON 輸出；首次載入模型可能需要數分鐘…";
    const data = await post("/api/ai/test", form);
    $("#connectionStatus").textContent = `✓ ${data.model}：${data.message}`;
  } catch (error) { $("#connectionStatus").textContent = error.message; }
  finally { lock(false); }
});
function mode(value) {
  if (state.busy) return;
  state.mode = value;
  const single = value === "generator";
  $("#checkerMode").classList.toggle("active", !single); $("#checkerMode").setAttribute("aria-pressed", String(!single));
  $("#generatorMode").classList.toggle("active", single); $("#generatorMode").setAttribute("aria-pressed", String(single));
  $("#taskTitle").textContent = single ? "產生單篇文獻 APA 7 引用" : "檢查論文參考文獻";
  $("#taskHelp").textContent = single ? "上傳單篇文獻，或貼上 DOI／文章書目資訊。只有網址時，請一併提供內容；目前不抓取網址頁面。" : "上傳論文或貼上參考文獻列表。AI 依書目內容辨識清單，沒有標題也可嘗試；找不到可靠清單就停止。";
  $("#analyzeButton").textContent = single ? "產生候選引用" : "開始檢查參考文獻";
  $("#results").hidden = true; $("#errorBox").hidden = true;
}
$("#checkerMode").addEventListener("click", () => mode("checker"));
$("#generatorMode").addEventListener("click", () => mode("generator"));
// File input and drag-and-drop share the same upload path.
$(".file-picker").addEventListener("dragover", (event) => { event.preventDefault(); });
$(".file-picker").addEventListener("drop", (event) => {
  event.preventDefault();
  if (!state.busy && event.dataTransfer.files.length === 1) $("#fileInput").files = event.dataTransfer.files;
});
$("#analyzeForm").addEventListener("submit", async (event) => {
  event.preventDefault(); if (state.busy) return;
  let ticker;
  $("#errorBox").hidden = true;
  try {
    const form = settings(new FormData());
    const file = $("#fileInput").files[0], text = $("#sourceText").value.trim();
    if (!file && !text) throw new Error("請選擇文件或貼上文字。");
    if (file && text) throw new Error("請使用檔案或貼上文字其中一種方式；可清除另一個輸入再分析。");
    if (file && file.size > 15 * 1024 * 1024) throw new Error("檔案超過 15 MB，請另存部分頁面後上傳。");
    if (file) form.append("file", file); else form.append("text", text);
    form.append("mode", state.mode); form.append("offline", String(!$("#doiLookup").checked));
    lock(true); $("#results").hidden = true; $("#processing").hidden = false;
    const began = Date.now(); $("#elapsed").textContent = "已經過 0 秒";
    ticker = setInterval(() => { $("#elapsed").textContent = `已經過 ${Math.floor((Date.now() - began) / 1000)} 秒`; }, 1000);
    state.report = await post("/api/analyze", form);
    renderReport(state.report);
    $("#results").hidden = false; $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) { errorMessage(error.message); }
  finally { clearInterval(ticker); lock(false); $("#processing").hidden = true; }
});
function block(label, text, className = "") {
  const item = node("div", "detail-block");
  item.append(node("span", "detail-label", label), node("p", className, text));
  return item;
}
function renderReference(item, single = false) {
  const card = node("article", "reference-card"); card.dataset.status = item.status;
  const top = node("button", "reference-top"); top.type = "button";
  top.setAttribute("aria-expanded", String(single)); if (single) card.classList.add("open");
  const preview = node("span", "reference-preview");
  preview.append(node("p", "", item.original || item.metadata.title || "單篇文獻"), node("small", "", item.doi_evidence.reason));
  top.append(node("span", "reference-number", single ? "01" : String(item.index).padStart(2, "0")), preview,
             node("span", `status-badge ${item.status}`, labels[item.status]), node("span", "chevron", "⌄"));
  top.addEventListener("click", () => { const expanded = card.classList.toggle("open"); top.setAttribute("aria-expanded", String(expanded)); });
  const detail = node("div", "reference-detail");
  detail.append(block("候選 APA 7 引用（未自動套用）", item.suggested_reference || "資料不足或無法可靠產生候選；請參考下方問題與原文。", "correction suggested"));
  if (item.suggested_reference) {
    const copy = node("button", "copy-button", "複製候選引用"); copy.type = "button";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(item.suggested_reference); copy.textContent = "已複製"; }
      catch { copy.textContent = "無法存取剪貼簿，請手動選取文字複製"; }
    }); detail.append(copy);
  }
  detail.append(block("類型與模型自評信心", `${item.reference_type} · ${Math.round(item.confidence * 100)}%`));
  if (item.position) detail.append(block("原文位置", `第 ${item.position.start_line}–${item.position.end_line} 行${item.position.start_page ? ` · PDF 第 ${item.position.start_page}–${item.position.end_page} 頁` : ""} · 切分自評 ${Math.round(item.position.confidence * 100)}%`));
  if (item.issues.length) {
    const list = node("ul", "issue-list");
    item.issues.forEach((issue) => { const li = node("li"); li.append(node("span", "", `[${issue.field}] ${issue.issue}${issue.original ? `\n原文：${issue.original}` : ""}\n建議：${issue.suggestion}`)); list.append(li); });
    const holder = node("div", "detail-block"); holder.append(node("span", "detail-label", "問題與修正方向"), list); detail.append(holder);
  }
  const fields = node("dl", "fields-grid");
  const names = { authors: "作者", year: "年份", title: "標題", source_title: "來源", volume: "卷", issue: "期", pages: "頁碼", publisher: "出版社", doi: "DOI", url: "URL" };
  Object.entries(item.metadata).forEach(([key, value]) => fields.append(node("dt", "", names[key] || key), node("dd", "", (Array.isArray(value) ? value.join("、") : value) || "未辨識／未提供")));
  const fieldBlock = node("div", "detail-block"); fieldBlock.append(node("span", "detail-label", "AI 從原文抽取的欄位（待核對）"), fields); detail.append(fieldBlock);
  detail.append(block("說明", item.explanation || "請依原始來源核對格式。"));
  if (item.citation_source) detail.append(block("候選資料來源", item.citation_source));
  if (item.doi_evidence.record) {
    const record = item.doi_evidence.record;
    detail.append(block("Crossref 查得的書目（獨立證據）", `${record.title || "未提供標題"}\n${record.container_title || ""} · ${record.year || "未提供年份"}\nhttps://doi.org/${record.doi}`));
  }
  card.append(top, detail); return card;
}
function renderReport(report) {
  const single = report.mode === "generator";
  $("#resultsTitle").textContent = single ? "單篇文獻候選引用" : "參考文獻分析結果";
  $("#resultsSubtitle").textContent = report.input_file;
  $("#summaryGrid").hidden = single; $("#resultsToolbar").hidden = single;
  $("#reportNotes").textContent = single ? "候選引用須人工核對。沒有 DOI 查證仍可根據原文提出候選。" : (report.notes || []).join("\n");
  $("#emptyFilter").hidden = true;
  if (single) { $("#referenceList").replaceChildren(renderReference(report.result, true)); return; }
  const counts = [["全部文獻", "total"], ["初檢通過", "format_passed"], ["需修正", "needs_correction"], ["無法確定", "undetermined"], ["DOI 已核對", "doi_confirmed"]];
  $("#summaryGrid").replaceChildren(...counts.map(([label, key]) => {
    const card = node("article", "summary-card"); card.append(node("span", "", label), node("strong", "", report.summary[key])); return card;
  }));
  $("#referenceList").replaceChildren(...report.results.map((item) => renderReference(item)));
  filter("all");
}
function filter(value) {
  state.filter = value; let visible = 0;
  $$(".reference-card").forEach((card) => { card.hidden = value !== "all" && card.dataset.status !== value; if (!card.hidden) visible++; });
  $$("[data-filter]").forEach((button) => button.classList.toggle("active", button.dataset.filter === value));
  $("#emptyFilter").hidden = visible !== 0;
}
$$("[data-filter]").forEach((button) => button.addEventListener("click", () => filter(button.dataset.filter)));
$$("[data-export]").forEach((button) => button.addEventListener("click", () => {
  if (!state.report || state.report.mode !== "checker") return;
  const kind = button.dataset.export;
  const content = kind === "json" ? JSON.stringify(state.report, null, 2) : state.report.exports[kind];
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const link = node("a"); link.href = url; link.download = `apa7-${kind}.${kind === "json" ? "json" : kind === "markdown" ? "md" : "txt"}`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}));
