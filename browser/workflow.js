import { ask } from "./providers.js";
const str = { type: "string" },
  integer = { type: "integer" },
  arr = (items) => ({ type: "array", items }),
  obj = (properties) => ({
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  });
export const sectionSchema = obj({
  ranges: arr(obj({ start: integer, end: integer })),
  reason: str,
});
export const startSchema = obj({ starts: arr(integer) });
export const reviewSchema = obj({
  status: {
    type: "string",
    enum: ["format_passed", "needs_correction", "undetermined"],
  },
  source_type: str,
  suggested: str,
  issues: arr(obj({ field: str, problem: str, fix: str })),
  uncertainties: arr(str),
  confidence: { type: "number", minimum: 0, maximum: 1 },
});
export const generatorSchema = obj({
  citation: str,
  source_type: str,
  missing: arr(str),
  explanation: str,
});
export const labels = {
  format_passed: "未發現可辨識的文字格式問題",
  needs_correction: "建議修正",
  undetermined: "需人工確認",
};
export function windows(lines, size = 6500, overlap = 12) {
  const out = [];
  let start = 0;
  while (start < lines.length) {
    let end = start,
      chars = 0;
    while (end < lines.length && (chars < size || end === start)) {
      chars += lines[end].text.length + 20;
      end++;
    }
    out.push(lines.slice(start, end));
    if (end === lines.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return out;
}
const numbered = (ls) => ls.map((x) => `[${x.id}] ${x.text}`).join("\n");
export function normalizeRanges(ranges, lines) {
  const ids = new Set(lines.map((x) => x.id));
  const sorted = ranges
    .filter(
      (r) =>
        Number.isInteger(r.start) &&
        Number.isInteger(r.end) &&
        r.end >= r.start &&
        ids.has(r.start) &&
        ids.has(r.end),
    )
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const prev = out.at(-1);
    if (prev && r.start <= prev.end + 1) prev.end = Math.max(prev.end, r.end);
    else out.push({ ...r });
  }
  return out;
}
export function doiFrom(text) {
  const match = text.match(/10\.\d{4,9}\/[^\s<>"\u3000]+/i);
  if (!match) return "";
  let d = match[0].replace(/[.,;，。；]+$/g, "");
  while (
    d.endsWith(")") &&
    (d.match(/\)/g) || []).length > (d.match(/\(/g) || []).length
  )
    d = d.slice(0, -1);
  return d;
}
export async function doiEvidence(text, signal, fetcher = fetch) {
  const doi = doiFrom(text);
  if (!doi)
    return {
      state: "not_provided",
      label: "未列 DOI；未進行存在性查證",
      doi: "",
    };
  try {
    const r = await fetcher(
      "https://api.crossref.org/works/" + encodeURIComponent(doi),
      {
        signal: AbortSignal.any([
          signal ?? new AbortController().signal,
          AbortSignal.timeout(12000),
        ]),
        credentials: "omit",
      },
    );
    if (r.status === 404)
      return {
        state: "not_found",
        label: "Crossref 未找到此 DOI（可能屬於其他註冊機構）",
        doi,
      };
    if (!r.ok) throw Error("HTTP " + r.status);
    const m = (await r.json()).message;
    if (!m?.DOI) throw Error("回覆不完整");
    return {
      state: "found",
      label: "Crossref 找到 DOI；仍須比對是否為同一文獻",
      doi,
      metadata: {
        DOI: m.DOI,
        title: m.title,
        author: m.author,
        published: m.published,
        "container-title": m["container-title"],
        volume: m.volume,
        issue: m.issue,
        page: m.page,
        type: m.type,
        publisher: m.publisher,
      },
    };
  } catch (e) {
    if (signal?.aborted) throw Error("已停止。");
    return {
      state: "unavailable",
      label: "DOI 查證未完成：網路、CORS、逾時或 Crossref 回覆異常",
      doi,
    };
  }
}
export async function analyze(
  lines,
  c,
  {
    signal,
    progress = () => {},
    onItem = () => {},
    verify = true,
    caller = ask,
    evidence = doiEvidence,
  } = {},
) {
  const sections = [];
  const chunks = windows(lines);
  for (let i = 0; i < chunks.length; i++) {
    progress(`辨識參考文獻區塊 ${i + 1}/${chunks.length}`);
    const w = chunks[i];
    const d = await caller(
      c,
      "判斷下列連續文件行中真正的「參考文獻列表」區塊。可能包含中英文、無 DOI、跨行引用。排除目錄中標題、正文內引用、附錄、致謝。僅回傳此視窗內屬於列表的完整行號範圍（包含列表標題亦可）；若是列表的中段也應辨識。沒有則 ranges 為空。行號不可超出視窗。\n" +
        numbered(w),
      sectionSchema,
      signal,
    );
    for (const r of d.ranges) {
      if (r.start < w[0].id || r.end > w.at(-1).id || r.end < r.start)
        throw Error("模型回傳超出原文的參考文獻區塊；已停止，請換模型。");
      sections.push(r);
    }
  }
  const ranges = normalizeRanges(sections, lines);
  if (!ranges.length)
    throw Error(
      "未偵測到可信的參考文獻列表，已停止。若為掃描 PDF，請先做 OCR；也可貼上完整參考文獻區塊再試。",
    );
  const entries = [];
  for (const range of ranges) {
    const ls = lines.filter((x) => x.id >= range.start && x.id <= range.end),
      starts = new Set();
    for (const w of windows(ls, 6000, 15)) {
      progress("切分完整引用：辨識作者與年份的起始行");
      const d = await caller(
        c,
        "下列是參考文獻列表的連續行，請辨識每一條完整引用的「第一行」行號。跨行作者、標題、DOI 都屬於同一條。不要把標題、頁碼、續行或 DOI 當成新引用。視窗開頭可能只是上一條的續行，此時勿回傳它。中英文皆可，沒有 DOI 也可。只回傳真正開始的行號。\n" +
          numbered(w),
        startSchema,
        signal,
      );
      for (const id of d.starts) {
        if (!w.some((x) => x.id === id)) throw Error("模型切分行號超出原文。");
        starts.add(id);
      }
    }
    const sorted = [...starts].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      const part = ls.filter(
        (x) => x.id >= sorted[i] && x.id < (sorted[i + 1] ?? range.end + 1),
      );
      entries.push({
        original: part.map((x) => x.text).join("\n"),
        start: sorted[i],
        end: part.at(-1).id,
        page: part[0].page,
      });
    }
  }
  if (!entries.length)
    throw Error("偵測到區塊，但無法可靠切分引用。請換模型或貼上參考文獻列表。");
  if (entries.length > 300)
    throw Error("偵測超過 300 條引用；請分批貼上參考文獻列表。");
  const results = [];
  for (let i = 0; i < entries.length; i++) {
    if (signal?.aborted) throw Error("已停止；已完成的結果保留於頁面。");
    const entry = entries[i];
    progress(`檢查 APA 格式 ${i + 1}/${entries.length}`);
    let item = { ...entry, index: i + 1 };
    try {
      const ev = verify
        ? await evidence(entry.original, signal)
        : {
            state: "disabled",
            label: "使用者未啟用 DOI 查證",
            doi: doiFrom(entry.original),
          };
      const d = await caller(
        c,
        "逐條審查此引用是否符合 APA 第七版。主要任務為格式檢查，無 DOI 不應被判定不存在或錯誤。分析作者、日期、標題大小寫、來源、卷期、頁碼、DOI/URL 的呈現，依來源類型區分。保留中文作者及原文語言。不能從純文字確認斜體、懸掛縮排、行距，請列入 uncertainties。suggested 用純文字，需斜體的部分以 *標記*。先確認原文是一條完整引用，若混入多條文獻、正文或缺少作者標題，必須標記 undetermined 並說明切分問題。只修正有原文或證據支持的內容，不補造未知 metadata。Crossref DOI 若與原引用不同，列明衝突、狀態 undetermined，不可直接換成另一篇文獻。confidence 為主觀評估而非機率校準。\n原引用：\n" +
          entry.original +
          "\nDOI 查證：" +
          JSON.stringify(ev),
        reviewSchema,
        signal,
      );
      item = { ...item, ...d, evidence: ev };
      const newDOI = doiFrom(item.suggested);
      if (newDOI && newDOI.toLowerCase() !== ev.doi?.toLowerCase()) {
        item.status = "undetermined";
        item.suggested = "";
        item.uncertainties.push(
          "模型提出原文未提供的 DOI，已隱藏不可靠的修正。",
        );
      }
      const allowedNumbers = new Set(
        (entry.original + JSON.stringify(ev.metadata ?? {})).match(/\d+/g) ??
          [],
      );
      const inventedNumbers = (item.suggested.match(/\d+/g) ?? []).filter(
        (n) => !allowedNumbers.has(n),
      );
      if (inventedNumbers.length) {
        item.status = "undetermined";
        item.suggested = "";
        item.uncertainties.push(
          "模型提出原文或 DOI 證據中沒有的數字，已隱藏該建議，請人工確認年份、卷期與頁碼。",
        );
      }
      if (item.issues.length && item.status === "format_passed")
        item.status = "needs_correction";
      if (item.confidence < 0.7) item.status = "undetermined";
    } catch (e) {
      if (signal?.aborted) throw Error("已停止；已完成的結果保留於頁面。");
      item = {
        ...item,
        status: "undetermined",
        suggested: "",
        source_type: "",
        issues: [],
        uncertainties: [e.message],
        confidence: 0,
        evidence: { state: "error", label: "此條分析未完成" },
      };
    }
    results.push(item);
    onItem(item);
  }
  return { ranges, items: results };
}
export async function generate(
  lines,
  c,
  { signal, verify = true, caller = ask } = {},
) {
  const text = lines
    .slice(0, 150)
    .map((x) => x.text)
    .join("\n")
    .slice(0, 14000);
  const ev = verify
    ? await doiEvidence(text, signal)
    : { state: "disabled", label: "未啟用 DOI 查證", doi: doiFrom(text) };
  const d = await caller(
    c,
    "請根據文件前段資料產生這份文件本身的 APA 第七版引用。不要擷取文件所引用的其他文獻。若 DOI 證據不屬於本文件，請不要使用。未知資料列為 missing，不可編造。純文字用 *標記斜體*，說明還需人工檢查的部分。\n文件前段：\n" +
      text +
      "\n證據：" +
      JSON.stringify(ev),
    generatorSchema,
    signal,
  );
  const invented = doiFrom(d.citation);
  if (invented && invented.toLowerCase() !== ev.doi?.toLowerCase())
    throw Error("模型產生未由原文確認的 DOI，已停止顯示不可靠的引用。");
  return { ...d, evidence: ev };
}
