const { JSDOM } = require("jsdom");
const fs = require("fs"),
  path = require("path");
const root = process.cwd();
const html = fs.readFileSync(root + "/dist/index.html", "utf8");
const js = fs
  .readFileSync(
    root +
      "/dist/assets/" +
      fs
        .readdirSync(root + "/dist/assets")
        .find((x) => /^index-.*\.js$/.test(x)),
    "utf8",
  )
  .replaceAll(
    "import.meta.url",
    '"https://gzw6007.github.io/APA-7-Reference-Agent/"',
  );
const { DOMMatrix, Path2D, ImageData } = require("@napi-rs/canvas");
(async () => {
  let fetches = 0;
  const dom = new JSDOM(html, {
    url: "https://gzw6007.github.io/APA-7-Reference-Agent/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  Object.assign(w, {
    DOMMatrix,
    Path2D,
    ImageData,
    TextEncoder,
    TextDecoder,
    ReadableStream,
    AbortSignal,
    AbortController,
    structuredClone,
  });
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.fetch = async (url, opts) => {
    fetches++;
    const body = JSON.parse(opts.body);
    const p = body.messages[1].content;
    const schema = body.format;
    let d;
    if (schema.properties.ranges)
      d = { ranges: [{ start: 1, end: 3 }], reason: "reference section" };
    else if (schema.properties.starts) d = { starts: [2] };
    else if (schema.properties.status)
      d = {
        status: "needs_correction",
        source_type: "journal",
        suggested: "Smith, J. (2020). Title. Journal, 2, 10–20.",
        issues: [{ field: "pages", problem: "hyphen", fix: "en dash" }],
        uncertainties: ["Check italics"],
        confidence: 0.9,
      };
    else d = { ok: true };
    return {
      ok: true,
      json: async () => ({ message: { content: JSON.stringify(d) } }),
    };
  };
  w.eval(js);
  const q = (id) => w.document.getElementById(id);
  if (q("destination").textContent.includes("127.0.0.1") === false)
    throw Error("startup failed");
  q("demo").click();
  if (!q("cards").textContent.includes("虛構")) throw Error("demo failed");
  if (fetches !== 0) throw Error("demo made a request");
  q("model").value = "gemma4:12b";
  q("text").value = "References\nSmith, J. (2020). Title.\nJournal, 2, 10-20.";
  q("verify").checked = false;
  q("run").click();
  for (
    let i = 0;
    i < 100 && !q("progress").textContent.includes("已完成 1");
    i++
  )
    await new Promise((r) => setTimeout(r, 20));
  if (q("error").textContent) throw Error(q("error").textContent);
  if (!q("cards").textContent.includes("10–20"))
    throw Error("workflow UI failed: " + q("progress").textContent);
  if (fetches !== 3) throw Error("wrong call count " + fetches);
  q("filter").value = "undetermined";
  q("filter").dispatchEvent(new w.Event("change"));
  if (!q("cards").textContent.includes("沒有項目"))
    throw Error("filter failed");
  console.log(
    "PASS: built browser app initializes; demo uses zero API requests; full mocked reference analysis renders; filter works.",
  );
  dom.window.close();
})();
