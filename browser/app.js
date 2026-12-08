import "./style.css";
import { presets, configCheck, ask, listModels } from "./providers.js";
import { extract, textLines } from "./extract.js";
import { analyze, generate, labels } from "./workflow.js";
const $ = (id) => document.getElementById(id);
let controller = null,
  items = [],
  generated = null,
  report = {},
  active = false;
const config = () => ({
  protocol: $("protocol").value,
  base: $("base").value.trim(),
  key: $("key").value.trim(),
  model: $("model").value.trim(),
  mode: $("mode").value,
});
function destination() {
  try {
    $("destination").textContent =
      "API 請求目的地：" +
      new URL($("base").value).origin +
      "。請確認這是你信任的服務。";
  } catch {
    $("destination").textContent = "請填寫有效 API 網址。";
  }
}
$("origin").textContent = location.origin;
destination();
$("base").addEventListener("input", destination);
$("provider").addEventListener("change", () => {
  const p = presets[$("provider").value];
  $("protocol").value = p.protocol;
  $("base").value = p.base;
  $("key").value = "";
  $("model").value = "";
  $("models").replaceChildren();
  $("connection").textContent = "";
  destination();
});
function busy(value) {
  active = value;
  for (const id of [
    "run",
    "connect",
    "models-btn",
    "demo",
    "provider",
    "protocol",
    "base",
    "key",
    "model",
    "mode",
    "file",
    "text",
    "verify",
  ])
    $(id).disabled = value;
  for (const x of document.querySelectorAll("[name=task]")) x.disabled = value;
  $("cancel").disabled = !value;
}
async function connection(action) {
  $("connection").textContent = "連線中…";
  $("error").textContent = "";
  busy(true);
  controller = new AbortController();
  try {
    const c = config();
    if (action === "models") {
      const u = new URL(c.base);
      if (
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        throw Error("API 網址格式不正確。");
      const models = await listModels(c, controller.signal);
      $("models").replaceChildren(
        ...models.map((m) => {
          const op = document.createElement("option");
          op.value = m;
          return op;
        }),
      );
      if (!c.model && models.length) $("model").value = models[0];
      $("connection").textContent =
        `已取得 ${models.length} 個模型，可在「模型名稱」選擇或直接輸入。`;
    } else {
      configCheck(c);
      const schema = {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      };
      const d = await ask(
        c,
        '連線測試：請回覆 JSON {"ok":true}。',
        schema,
        controller.signal,
      );
      if (d.ok !== true) throw Error("模型未通過連線測試。");
      $("connection").textContent =
        "連線成功，模型可回傳結構化結果。此測試可能產生少量 API 費用。";
    }
  } catch (e) {
    $("connection").textContent = e.message;
  } finally {
    busy(false);
    controller = null;
  }
}
$("models-btn").onclick = () => connection("models");
$("connect").onclick = () => connection("test");
$("cancel").onclick = () => {
  controller?.abort();
  $("progress").textContent = "正在停止…";
};
$("file").onchange = () => {
  $("filename").textContent =
    $("file").files[0]?.name ?? "選取或拖曳文件到這裡";
};
for (const ev of ["dragenter", "dragover"])
  $("drop").addEventListener(ev, (e) => {
    e.preventDefault();
    $("drop").classList.add("dragging");
  });
for (const ev of ["dragleave", "drop"])
  $("drop").addEventListener(ev, (e) => {
    e.preventDefault();
    $("drop").classList.remove("dragging");
  });
$("drop").addEventListener("drop", (e) => {
  if (active || !e.dataTransfer.files.length) return;
  $("file").files = e.dataTransfer.files;
  $("file").onchange();
});
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function section(parent, title, text, cls) {
  parent.append(el("h4", title), el("div", text, cls ?? "citation"));
}
function render() {
  const container = $("cards");
  container.replaceChildren();
  $("results").hidden = false;
  const summary = $("summary");
  summary.replaceChildren();
  if (generated) {
    $("filter-label").hidden = true;
    const a = el("article", undefined, "reference");
    a.append(el("h3", "這份文件的引用建議"));
    section(
      a,
      "APA 7 引用（* 表示需斜體）",
      generated.citation,
      "citation suggestion",
    );
    a.append(el("p", generated.explanation));
    if (generated.missing.length) {
      a.append(el("h4", "缺漏／待確認"));
      const ul = el("ul");
      generated.missing.forEach((x) => ul.append(el("li", x)));
      a.append(ul);
    }
    a.append(el("p", generated.evidence.label, "evidence"));
    container.append(a);
    return;
  }
  $("filter-label").hidden = false;
  for (const key of ["format_passed", "needs_correction", "undetermined"]) {
    const box = el("div");
    box.append(
      el("strong", String(items.filter((x) => x.status === key).length)),
      el("span", labels[key]),
    );
    summary.append(box);
  }
  const filter = $("filter").value;
  for (const item of items.filter(
    (x) => filter === "all" || x.status === filter,
  )) {
    const a = el("article", undefined, "reference");
    const h = el("h3");
    h.append(
      el("span", labels[item.status], "status " + item.status),
      el("span", `#${item.index} ${item.source_type || ""}`),
    );
    a.append(
      h,
      el(
        "span",
        `${item.page ? "PDF／文字頁 " + item.page + " · " : ""}原文第 ${item.start}–${item.end} 行 · 模型自評 ${Math.round(item.confidence * 100)}%`,
        "source-position",
      ),
    );
    section(a, "原始引用", item.original);
    if (item.suggested)
      section(
        a,
        "建議寫法（* 表示需斜體；請複核）",
        item.suggested,
        "citation suggestion",
      );
    if (item.issues?.length) {
      a.append(el("h4", "格式問題與修正方式"));
      const ul = el("ul");
      for (const q of item.issues)
        ul.append(el("li", `${q.field}：${q.problem} → ${q.fix}`));
      a.append(ul);
    }
    if (item.uncertainties?.length) {
      a.append(el("h4", "需要人工確認"));
      const ul = el("ul");
      item.uncertainties.forEach((q) => ul.append(el("li", q)));
      a.append(ul);
    }
    const ev = el("p", item.evidence?.label ?? "未進行 DOI 查證", "evidence");
    if (item.evidence?.doi) {
      ev.append(document.createTextNode(" · "));
      const a = el("a", item.evidence.doi);
      a.href = "https://doi.org/" + encodeURIComponent(item.evidence.doi);
      a.target = "_blank";
      a.rel = "noreferrer";
      ev.append(a);
    }
    a.append(ev);
    container.append(a);
  }
  if (!container.children.length) container.append(el("p", "此篩選沒有項目。"));
}
$("filter").onchange = render;
$("run").onclick = async () => {
  busy(true);
  controller = new AbortController();
  $("error").textContent = "";
  $("progress").textContent = "讀取文件…";
  items = [];
  generated = null;
  report = {};
  $("results").hidden = true;
  try {
    const c = configCheck(config());
    const text = $("text").value.trim();
    const file = $("file").files[0];
    if (!text && !file) throw Error("請選取文件或貼上文字。");
    if (text.length > 600000) throw Error("貼上文字超過 60 萬字元，請分批。");
    let lines = text
      ? textLines(text).map((x, i) => ({ ...x, id: i + 1, page: 0 }))
      : await extract(file, (p) => ($("progress").textContent = p));
    if (controller.signal.aborted) throw Error("已停止。");
    report = {
      version: "1.0.0",
      document: text ? "貼上文字" : file.name,
      created: new Date().toISOString(),
      task: document.querySelector("[name=task]:checked").value,
      model: c.model,
      providerOrigin: new URL(c.base).origin,
      limitations: ["AI 結果需複核。", "未檢查原稿斜體、懸掛縮排、行距。"],
      complete: false,
    };
    $("result-note").textContent =
      "模型建議與 DOI 查證分開呈現。未列 DOI 不代表文獻不存在；請對照原文確認切分與修正。";
    if (report.task === "generate") {
      $("progress").textContent = "辨識本文件 metadata 並產生引用…";
      generated = await generate(lines, c, {
        signal: controller.signal,
        verify: $("verify").checked,
      });
      report.generated = generated;
      render();
    } else {
      const result = await analyze(lines, c, {
        signal: controller.signal,
        verify: $("verify").checked,
        progress: (p) => ($("progress").textContent = p),
        onItem: (item) => {
          items.push(item);
          render();
        },
      });
      report.ranges = result.ranges;
      report.items = items;
    }
    $("progress").textContent =
      report.task === "generate"
        ? "引用建議已完成。"
        : `已完成 ${items.length} 條引用的分析。請先比對切分是否完整。`;
    report.complete = true;
  } catch (e) {
    $("error").textContent = e.message;
    $("progress").textContent = items.length
      ? `已保留 ${items.length} 條已完成結果，其餘未完成。`
      : "分析未完成。";
    report.items = items;
    report.complete = false;
  } finally {
    busy(false);
    controller = null;
  }
};
$("demo").onclick = () => {
  items = [
    {
      index: 1,
      start: 12,
      end: 13,
      page: 3,
      original: "王小明 (2023)。資訊素養研究。圖書資訊學刊，21(2)，15-30。",
      status: "needs_correction",
      source_type: "期刊論文（虛構示範）",
      suggested: "王小明（2023）。資訊素養研究。*圖書資訊學刊，21*(2)，15–30。",
      issues: [
        {
          field: "頁碼",
          problem: "頁碼範圍以連字號連接",
          fix: "改為 en dash：15–30；另依投稿單位確認中文標點慣例。",
        },
      ],
      uncertainties: [
        "此為虛構展示資料，未呼叫模型。",
        "斜體、縮排與行距需檢查原稿。",
      ],
      confidence: 0.8,
      evidence: { state: "not_provided", label: "未列 DOI；未進行存在性查證" },
    },
  ];
  generated = null;
  report = { version: "1.0.0", demo: true, complete: true, items };
  $("result-note").textContent =
    "示範模式：虛構文獻，只展示介面，未呼叫 API 或查證存在性。";
  $("filter").value = "all";
  render();
  $("results").scrollIntoView({ behavior: "smooth" });
};
function download(ext, content, mime) {
  const u = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = u;
  a.download = "apa7-report." + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
$("export-json").onclick = () =>
  download(
    "json",
    JSON.stringify({ ...report, items, generated }, null, 2),
    "application/json",
  );
$("export-md").onclick = () => {
  let text =
    "# APA 7 分析報告\n\n" +
    (report.demo ? "虛構示範；未呼叫 API。\n\n" : "") +
    `完整完成：${report.complete ? "是" : "否"}\n\nAI 結果需複核；未檢查原稿斜體、縮排與行距。\n\n`;
  if (generated)
    text +=
      generated.citation +
      "\n\n" +
      generated.explanation +
      "\n\n待確認：" +
      generated.missing.join("；");
  for (const i of items)
    text += `## ${i.index}. ${labels[i.status]}\n\n原始引用：\n${i.original}\n\n建議：\n${i.suggested || "無可靠修正"}\n\n${i.issues.map((x) => `- ${x.field}：${x.problem} → ${x.fix}`).join("\n")}\n\n待確認：${i.uncertainties.join("；")}\n\nDOI：${i.evidence.label}\n\n`;
  download("md", text, "text/markdown;charset=utf-8");
};
