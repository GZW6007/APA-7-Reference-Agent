from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from apa7_agent import __version__
from apa7_agent.ai_workflow import AIWorkflow, Source
from apa7_agent.llm import AISettings, LLMProvider
from apa7_agent.providers import CrossrefProvider

STATIC_DIR = Path(__file__).parent / "static"
ALLOWED_SUFFIXES = {".txt", ".md", ".pdf", ".docx"}
MAX_UPLOAD_BYTES = int(os.getenv("APA7_MAX_UPLOAD_MB", "15")) * 1024 * 1024
app = FastAPI(title="APA 7 Reference Agent", version=__version__, docs_url="/api/docs", redoc_url=None)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/api/health")
def health():
    return {"status": "ok", "version": __version__, "application": "apa7-reference-agent"}


def build_provider(provider: str, model: str, base_url: str, api_key: str):
    try:
        settings = AISettings(provider=provider, model=model.strip(), base_url=base_url, api_key=api_key)
    except ValidationError:
        # Never return Pydantic input values, since they could include the API key.
        raise ValueError("AI 設定格式錯誤；請檢查 Provider、Model 與服務網址。") from None
    return LLMProvider(settings)


@app.post("/api/ai/test")
async def test_ai(
    provider: Annotated[str, Form()] = "ollama", model: Annotated[str, Form()] = "gemma4:12b",
    base_url: Annotated[str, Form()] = "http://127.0.0.1:11434", api_key: Annotated[str, Form()] = "",
):
    try:
        llm = build_provider(provider, model, base_url, api_key)
        await run_in_threadpool(llm.test_connection)
        return {"status": "ok", "provider": provider, "model": model, "message": "連線與 JSON 輸出測試成功。"}
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(422, str(exc)) from None


async def _save_upload(upload: UploadFile, destination: Path) -> int:
    total = 0
    with destination.open("wb") as target:
        while chunk := await upload.read(1024 * 1024):
            total += len(chunk)
            if total > MAX_UPLOAD_BYTES:
                raise HTTPException(413, "檔案超過上傳大小上限。")
            target.write(chunk)
    return total


def exports(report: dict) -> dict:
    lines = ["# APA 7 Reference Agent", "", f"來源：{report['input_file']}", "", "候選格式須人工核對；模型信心值並非準確率。", ""]
    proposals = []
    originals = []
    for result in report["results"]:
        lines.extend([f"## {result['index']}. {result['status']}", "", f"原文：{result['original']}", "",
                      f"候選：{result['suggested_reference'] or '資料不足'}", "", result["doi_evidence"]["reason"], ""])
        lines.extend(f"- {issue['field']}：{issue['issue']}；建議：{issue['suggestion']}" for issue in result["issues"])
        lines.append("")
        proposals.append(result["suggested_reference"] or result["original"])
        originals.append(result["original"])
    return {"markdown": "\n".join(lines), "originals": "\n\n".join(originals),
            "proposals": "候選 APA 7 格式（須逐筆核對，未自動套用）\n\n" + "\n\n".join(proposals)}


@app.post("/api/analyze")
async def analyze(
    file: Annotated[UploadFile | None, File()] = None,
    text: Annotated[str, Form()] = "",
    mode: Annotated[str, Form()] = "checker",
    provider: Annotated[str, Form()] = "ollama",
    model: Annotated[str, Form()] = "gemma4:12b",
    base_url: Annotated[str, Form()] = "http://127.0.0.1:11434",
    api_key: Annotated[str, Form()] = "",
    offline: Annotated[bool, Form()] = False,
):
    try:
        if mode not in {"checker", "generator"}:
            raise ValueError("請選擇正確的功能模式。")
        if len(text) > 600_000:
            raise HTTPException(413, "貼上文字過長，請分段分析。")
        if file and text.strip():
            raise ValueError("請選擇上傳檔案或貼上文字其中一種方式。")
        if not file and not text.strip():
            raise ValueError("請上傳檔案或貼上文字。")
        filename = Path(file.filename or "input.txt").name if file else "貼上的文字"
        suffix = Path(filename).suffix.lower() if file else ".txt"
        if file and suffix not in ALLOWED_SUFFIXES:
            raise HTTPException(415, "請上傳 PDF、DOCX、TXT 或 Markdown。")
        llm = build_provider(provider, model, base_url, api_key)
        metadata = None if offline else CrossrefProvider(timeout=10, retries=1)
        workflow = AIWorkflow(llm, metadata)
        with tempfile.TemporaryDirectory(prefix="apa7-") as directory:
            path = Path(directory) / ("input" + suffix) if file else None
            if file:
                await _save_upload(file, path)
            source = await run_in_threadpool(Source.read, path, text)
            if mode == "generator":
                result = await run_in_threadpool(workflow.generate, source)
                return {"mode": mode, "input_file": filename, "result": result}
            report = await run_in_threadpool(workflow.check, source, filename)
            report["mode"] = mode
            report["exports"] = exports(report)
            return report
    except HTTPException:
        raise
    except (ValueError, RuntimeError, OSError) as exc:
        raise HTTPException(422, str(exc)) from None
    except Exception:
        # Parser/library exception bodies can contain file contents. Return no raw details.
        raise HTTPException(422, "文件解析失敗；請確認檔案未加密、沒有損毀，或另存成 TXT 後重試。") from None
    finally:
        if file:
            await file.close()


def run():
    import uvicorn
    uvicorn.run("apa7_agent.web.app:app", host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")), reload=False)


if __name__ == "__main__":
    run()
