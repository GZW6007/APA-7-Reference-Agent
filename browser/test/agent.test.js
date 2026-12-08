import test from "node:test";
import assert from "node:assert/strict";
import {
  makePayload,
  ask,
  listModels,
  configCheck,
  parseJSON,
} from "../providers.js";
import {
  analyze,
  normalizeRanges,
  doiFrom,
  doiEvidence,
  reviewSchema,
} from "../workflow.js";
const schema = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
};
const c = {
  base: "http://127.0.0.1:11434",
  protocol: "ollama",
  model: "user/model:any",
  key: "",
  mode: "json",
};
const ok = (value) => ({ ok: true, json: async () => value });
test("all four protocols preserve arbitrary model and schema", () => {
  for (const protocol of ["ollama", "chat", "responses", "gemini"]) {
    const p = makePayload({ ...c, protocol, mode: "schema" }, "source", schema);
    assert.equal(
      protocol === "gemini"
        ? p.path.includes("user%2Fmodel%3Aany")
        : p.body.model === c.model,
      true,
    );
    assert.ok(JSON.stringify(p.body).includes("ok"));
  }
  assert.equal(
    makePayload({ ...c, protocol: "chat", mode: "prompt" }, "x", schema).body
      .response_format,
    undefined,
  );
});
test("request sends credentials only to configured origin and loopback hint", async () => {
  let seen;
  const d = await ask(
    { ...c, key: "secret" },
    "test",
    schema,
    undefined,
    async (url, opts) => {
      seen = { url, opts };
      return ok({ message: { content: '{"ok":true}' } });
    },
  );
  assert.equal(d.ok, true);
  assert.equal(seen.url, "http://127.0.0.1:11434/api/chat");
  assert.equal(seen.opts.targetAddressSpace, "loopback");
  assert.equal(seen.opts.credentials, "omit");
  assert.equal(seen.opts.redirect, "error");
  assert.equal(seen.opts.headers.Authorization, "Bearer secret");
});
test("Gemini uses header, not query string, and native response extraction", async () => {
  await ask(
    {
      ...c,
      base: "https://generativelanguage.googleapis.com/v1beta",
      key: "k",
      protocol: "gemini",
    },
    "x",
    schema,
    undefined,
    async (u, o) => {
      assert.ok(!u.includes("?"));
      assert.equal(o.headers["x-goog-api-key"], "k");
      return ok({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      });
    },
  );
});
test("Responses and chat outputs parsed", async () => {
  for (const protocol of ["chat", "responses"]) {
    const value =
      protocol === "chat"
        ? { choices: [{ message: { content: '```json\n{"ok":true}\n```' } }] }
        : {
            output: [
              { content: [{ type: "output_text", text: '{"ok":true}' }] },
            ],
          };
    assert.equal(
      (
        await ask({ ...c, protocol }, "x", schema, undefined, async () =>
          ok(value),
        )
      ).ok,
      true,
    );
  }
});
test("schema rejects malformed model output after exactly one retry", async () => {
  let calls = 0;
  await assert.rejects(
    ask(c, "x", schema, undefined, async () => {
      calls++;
      return ok({ message: { content: '{"ok":"yes"}' } });
    }),
    /兩次/,
  );
  assert.equal(calls, 2);
});
test("HTTP failures do not silently retry billable requests", async () => {
  let n = 0;
  await assert.rejects(
    ask(c, "x", schema, undefined, async () => {
      n++;
      return {
        ok: false,
        status: 401,
        json: async () => ({ error: { message: "bad key" } }),
      };
    }),
    /401/,
  );
  assert.equal(n, 1);
});
test("model lists allow arbitrary installed Ollama tags", async () => {
  assert.deepEqual(
    await listModels(c, undefined, async () =>
      ok({ models: [{ name: "gemma4:12b" }, { name: "qwen:custom" }] }),
    ),
    ["gemma4:12b", "qwen:custom"],
  );
});
test("URL validation and DOI trailing punctuation", () => {
  assert.throws(() =>
    configCheck({ ...c, base: "https://user:pass@example.org" }),
  );
  assert.throws(() => configCheck({ ...c, base: "http://public.example.org" }));
  assert.equal(
    doiFrom("https://doi.org/10.1000/abc(def)."),
    "10.1000/abc(def)",
  );
  assert.equal(doiFrom("10.1000/abc)."), "10.1000/abc");
  assert.deepEqual(parseJSON('{"x":1}'), { x: 1 });
});
test("DOI absent and not found are distinct from format failure", async () => {
  assert.equal((await doiEvidence("無 DOI 引用")).state, "not_provided");
  assert.equal(
    (await doiEvidence("10.1000/abc", undefined, async () => ({ status: 404 })))
      .state,
    "not_found",
  );
});
const lines = [
  "正文",
  "參考文獻",
  "王小明（2023）。研究。",
  "期刊，12，1–4。",
  "Smith, J. (2020). Title.",
  "Journal, 2, 10–20.",
  "附錄",
].map((text, i) => ({ id: i + 1, page: 1, text }));
test("workflow restricts bibliography, preserves multiline Chinese and DOI-free entries", async () => {
  let reviews = 0;
  const caller = async (_c, p, s) => {
    if (s.properties.ranges)
      return { ranges: [{ start: 2, end: 6 }], reason: "列表" };
    if (s.properties.starts) return { starts: [3, 5] };
    assert.equal(s, reviewSchema);
    assert.ok(!p.includes("附錄"));
    reviews++;
    return {
      status: "format_passed",
      source_type: "期刊",
      suggested:
        reviews === 1
          ? "王小明（2023）。研究。期刊，12，1–4。"
          : "Smith, J. (2020). Title. Journal, 2, 10–20.",
      issues: [],
      uncertainties: ["需檢查斜體"],
      confidence: 0.9,
    };
  };
  const r = await analyze(lines, c, { caller, verify: false });
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].start, 3);
  assert.equal(r.items[0].end, 4);
  assert.ok(r.items[0].original.includes("\n"));
  assert.equal(r.items[1].status, "format_passed");
});
test("missing reference section stops before entry analysis", async () => {
  let calls = 0;
  await assert.rejects(
    analyze(lines, c, {
      caller: async () => {
        calls++;
        return { ranges: [], reason: "none" };
      },
    }),
    /未偵測/,
  );
  assert.equal(calls, 1);
});
test("out of range model section is rejected", async () => {
  await assert.rejects(
    analyze(lines, c, {
      caller: async () => ({ ranges: [{ start: 1, end: 999 }], reason: "" }),
    }),
    /超出/,
  );
});
test("partial entry failures are preserved for human review", async () => {
  const r = await analyze(lines, c, {
    verify: false,
    caller: async (_c, _p, s) => {
      if (s.properties.ranges)
        return { ranges: [{ start: 2, end: 6 }], reason: "" };
      if (s.properties.starts) return { starts: [3, 5] };
      throw Error("模型失敗");
    },
  });
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].status, "undetermined");
  assert.match(r.items[0].uncertainties[0], /模型失敗/);
});
test("invented DOI is suppressed", async () => {
  const r = await analyze(lines, c, {
    verify: false,
    caller: async (_c, _p, s) => {
      if (s.properties.ranges)
        return { ranges: [{ start: 2, end: 4 }], reason: "" };
      if (s.properties.starts) return { starts: [3] };
      return {
        status: "format_passed",
        suggested: "Fake 10.1234/invented",
        source_type: "",
        issues: [],
        uncertainties: [],
        confidence: 1,
      };
    },
  });
  assert.equal(r.items[0].suggested, "");
  assert.equal(r.items[0].status, "undetermined");
});
test("normalize overlaps without crossing separated sections", () => {
  assert.deepEqual(
    normalizeRanges(
      [
        { start: 2, end: 4 },
        { start: 3, end: 5 },
        { start: 7, end: 7 },
      ],
      lines,
    ),
    [
      { start: 2, end: 5 },
      { start: 7, end: 7 },
    ],
  );
});
