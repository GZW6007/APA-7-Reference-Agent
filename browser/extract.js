import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import mammoth from "mammoth/mammoth.browser.js";
pdfjs.GlobalWorkerOptions.workerSrc = worker;
export function textLines(text, page = 1) {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((text) => ({ text: text.trim(), page }))
    .filter((x) => x.text);
}
export async function extract(file, onProgress = () => {}) {
  if (file.size > 20 * 1024 * 1024)
    throw Error("檔案上限 20 MB，請縮小或貼上參考文獻。");
  const ext = file.name.split(".").at(-1).toLowerCase();
  let lines = [];
  if (ext === "txt") lines = textLines(await file.text());
  else if (ext === "docx") {
    const d = await mammoth.extractRawText({
      arrayBuffer: await file.arrayBuffer(),
    });
    lines = textLines(d.value, 0);
  } else if (ext === "pdf") {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      isEvalSupported: false,
    });
    const pdf = await loadingTask.promise;
    try {
      if (pdf.numPages > 400) throw Error("最多支援 400 頁，請拆分文件。");
      for (let p = 1; p <= pdf.numPages; p++) {
        onProgress(`讀取 PDF ${p}/${pdf.numPages} 頁`);
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        let row = [],
          lastY = null;
        for (const x of content.items) {
          if (!("str" in x)) continue;
          const y = x.transform[5];
          if (lastY !== null && Math.abs(y - lastY) > 3 && row.length) {
            lines.push({ text: row.join(" ").trim(), page: p });
            row = [];
          }
          row.push(x.str);
          lastY = y;
          if (x.hasEOL && row.length) {
            lines.push({ text: row.join(" ").trim(), page: p });
            row = [];
            lastY = null;
          }
        }
        if (row.length) lines.push({ text: row.join(" ").trim(), page: p });
        page.cleanup();
      }
    } finally {
      await loadingTask.destroy();
    }
  } else throw Error("支援 PDF、DOCX、UTF-8 TXT。");
  lines = lines.filter((x) => x.text);
  if (lines.map((x) => x.text).join("").length > 600000)
    throw Error("文件文字量超過上限，請拆分或貼上參考文獻。");
  if (!lines.length) throw Error("找不到可讀文字。掃描 PDF 需先做 OCR。");
  return lines.map((x, i) => ({ ...x, id: i + 1 }));
}
