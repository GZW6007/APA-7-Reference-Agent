"""LLM section detection, grounded segmentation, APA audit and single-source citations."""
from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from pydantic import Field

from apa7_agent.apa import format_from_metadata, inspect_reference, normalize_doi_only
from apa7_agent.extractors import read_document
from apa7_agent.llm import LLMProvider, StrictModel
from apa7_agent.references import extract_doi


class Span(StrictModel):
    start_line: int = Field(ge=1)
    end_line: int = Field(ge=1)
    confidence: float = Field(ge=0, le=1)


class Section(StrictModel):
    found: bool
    reason: str
    confidence: float = Field(ge=0, le=1)
    ranges: list[Span]


class Segmentation(StrictModel):
    references: list[Span]


class Fields(StrictModel):
    authors: list[str]
    year: str
    title: str
    source_title: str
    volume: str
    issue: str
    pages: str
    publisher: str
    doi: str
    url: str


class Finding(StrictModel):
    field: str
    original: str
    issue: str
    suggestion: str


class Review(StrictModel):
    reference_type: Literal["journal_article", "book", "book_chapter", "conference_paper", "thesis", "dissertation", "report", "webpage", "news_article", "dataset", "software", "unknown"]
    confidence: float = Field(ge=0, le=1)
    status: Literal["format_passed", "needs_correction", "undetermined"]
    metadata: Fields
    issues: list[Finding]
    suggested_reference: str
    explanation: str


@dataclass
class Source:
    lines: list[str]
    pages: list[int | None]

    @classmethod
    def read(cls, path: Path | None, text: str = "") -> 'Source':
        if path and path.suffix.lower() == ".pdf":
            from pypdf import PdfReader
            pages = PdfReader(path).pages
            if len(pages) > 400:
                raise ValueError("本機 PoC 每份文件限 400 頁，請另存參考文獻頁面後上傳。")
            lines, positions = [], []
            for index, page in enumerate(pages, 1):
                value = (page.extract_text(extraction_mode="layout") or "").splitlines()
                lines.extend(value); positions.extend([index] * len(value))
        else:
            value = read_document(path) if path else text
            lines = value.replace("\r\n", "\n").replace("\r", "\n").split("\n")
            positions = [None] * len(lines)
        if not any(line.strip() for line in lines):
            raise ValueError("文件沒有可讀文字；掃描 PDF 請先進行 OCR。")
        if sum(len(line) for line in lines) > 600_000:
            raise ValueError("文件超過本機版 600,000 字元上限；請另存參考文獻頁面。")
        # Split very long paragraphs while retaining order. Normal PDF/DOCX lines remain intact.
        expanded, mapped = [], []
        for line, page in zip(lines, positions):
            for offset in range(0, max(len(line), 1), 1200):
                expanded.append(line[offset:offset + 1200]); mapped.append(page)
        return cls(expanded, mapped)

    def windows(self, start: int = 1, end: int | None = None):
        end = end or len(self.lines)
        cursor = start
        while cursor <= end:
            last, chars = cursor - 1, 0
            while last < end and chars + len(self.lines[last]) + 20 <= 6_000:
                chars += len(self.lines[last]) + 20; last += 1
            if last < cursor:
                last = cursor
            yield cursor, last, "\n".join(f"{i}: {self.lines[i - 1]}" for i in range(cursor, last + 1))
            if last >= end:
                break
            # Overlap permits references crossing a window boundary to be returned in full.
            cursor = max(cursor + 1, last - min(20, (last - cursor) // 3))

    def original(self, span: Span) -> str:
        return re.sub(r"\s+", " ", " ".join(self.lines[span.start_line - 1:span.end_line])).strip()


def checked_spans(spans: list[Span], first: int, last: int) -> list[Span]:
    previous = first - 1
    for span in spans:
        if not previous < span.start_line <= span.end_line <= last:
            raise RuntimeError("AI 回傳重疊或越界的原文範圍，已停止分析。")
        previous = span.end_line
    return spans


def metadata_evidence(provider, raw: str) -> dict:
    doi = extract_doi(raw)
    state = {"doi": doi, "status": "not_provided", "reason": "原文未列 DOI；仍執行 APA 格式分析。", "record": None}
    if not doi:
        return state
    if provider is None:
        state.update(status="disabled", reason="本次未啟用 DOI 查證。")
        return state
    try:
        metadata = provider.lookup_doi(doi)
    except RuntimeError:
        state.update(status="error", reason="Crossref 查詢逾時或失敗；不代表文獻不存在。")
        return state
    if not metadata:
        state.update(status="not_found", reason="未能透過 Crossref 驗證此 DOI；不代表文獻不存在。")
        return state
    record = asdict(metadata); record.pop("raw", None)
    state.update(status="confirmed", reason="DOI 已在 Crossref 查得；仍須核對是否對應原文。", record=record)
    return state


def guard_suggestion(candidate: str, raw: str, evidence: dict) -> tuple[str, list[dict]]:
    """Reject newly introduced DOI values. Other changes remain human-reviewed proposals."""
    proposed = set(re.findall(r"10\.\d{4,9}/[^\s]+", candidate, re.I))
    allowed_text = raw + " " + json.dumps(evidence, ensure_ascii=False)
    novel = [v for v in proposed if v.rstrip(".,;)").lower() not in allowed_text.lower()]
    if novel:
        return "", [{"field": "doi", "original": "", "issue": "模型候選引入了未提供的 DOI，已隱藏候選。", "suggestion": "請根據原始來源確認 DOI。"}]
    source_numbers = set(re.findall(r"\d+", allowed_text))
    novel_numbers = set(re.findall(r"\d+", candidate)) - source_numbers
    if novel_numbers:
        return "", [{"field": "metadata", "original": "", "issue": "模型候選引入未提供的數字欄位，已隱藏候選。", "suggestion": "請核對年份、卷期與頁碼後再產生。"}]
    return candidate, []


class AIWorkflow:
    def __init__(self, llm: LLMProvider, metadata_provider=None):
        self.llm = llm
        self.metadata_provider = metadata_provider

    def detect(self, source: Source) -> tuple[list[Span], list[str]]:
        ranges, notes = [], []
        for first, last, text in source.windows():
            answer = self.llm.structured(
                "第一階段只定位參考文獻列表，不切分、不改寫。以下為文件的一個帶全域行號片段。"
                "依連續作者、日期、標題與出版資訊判斷主要由書目紀錄組成的範圍，容許中英文、沒有標題、沒有 DOI、格式混用。"
                "排除目錄、正文提及引用、附錄與單獨的作者年份。若清單橫跨片段邊界，回傳本片段內可見的清單範圍。"
                "沒有清單則 found=false、ranges=[]。不要只靠標題；reason 使用繁體中文。\n" + text,
                Section)
            checked_spans(answer.ranges, first, last)
            if answer.found and answer.ranges:
                if answer.confidence < 0.6:
                    notes.append(f"第 {first}–{last} 行疑似清單，但信心不足，未採用。")
                else:
                    for span in answer.ranges:
                        span.confidence = min(span.confidence, answer.confidence)
                        if span.confidence >= 0.6:
                            ranges.append(span)
                        else:
                            notes.append(f"第 {span.start_line}–{span.end_line} 行信心不足，未採用。")
        if not ranges:
            raise ValueError("未能可靠辨識參考文獻列表，已停止分析。可改貼參考文獻文字，或改用單篇文獻功能。")
        merged = []
        for span in sorted(ranges, key=lambda s: s.start_line):
            if merged and span.start_line <= merged[-1].end_line + 1:
                merged[-1].end_line = max(merged[-1].end_line, span.end_line)
                merged[-1].confidence = min(merged[-1].confidence, span.confidence)
            else:
                merged.append(span.model_copy())
        return merged, notes

    def segment(self, source: Source, ranges: list[Span]) -> list[Span]:
        spans = []
        for section in ranges:
            for first, last, text in source.windows(section.start_line, section.end_line):
                answer = self.llm.structured(
                    "第二階段只將參考文獻清單切成完整書目條目，回傳全域起訖行號。"
                    "同一筆的作者、標題、卷期、頁碼、DOI、續行與空行必須合併。不要改寫。"
                    "忽略標題、頁碼與頁首。只回傳完整條目；片段開頭或結尾若為被截斷條目的片段，不要回傳。"
                    "不要求條目有 DOI，並容許中文、英文和不同引用格式。\n" + text,
                    Segmentation)
                spans.extend(checked_spans(answer.references, first, last))
        unique = []
        for span in sorted(spans, key=lambda s: (s.start_line, -s.end_line)):
            if unique and span.start_line <= unique[-1].end_line:
                prior = unique[-1]
                if span.start_line == prior.start_line and span.end_line == prior.end_line:
                    prior.confidence = min(prior.confidence, span.confidence)
                    continue
                # A partially overlapping alternative cannot be silently merged.
                raise RuntimeError("AI 在重疊片段中對文獻邊界判斷不一致。請另存參考文獻頁面或分段貼上後重試。")
            if source.original(span):
                unique.append(span)
        if not unique:
            raise ValueError("找到疑似清單，但未能擷取完整文獻；已停止分析。")
        if len(unique) > 300:
            raise ValueError("每次最多分析 300 筆文獻，請分段處理。")
        # Avoid silently dropping citation-bearing lines the model skipped.
        covered = {i for s in unique for i in range(s.start_line, s.end_line + 1)}
        missing = [i for s in ranges for i in range(s.start_line, s.end_line + 1)
                   if i not in covered and re.search(r"\b(?:18|19|20)\d{2}\b|10\.\d{4,9}/", source.lines[i - 1])]
        if missing:
            raise RuntimeError(f"部分疑似文獻內容未被完整切分（第 {missing[0]} 行），已停止以避免漏列。請分段分析。")
        return unique

    def review(self, raw: str, evidence: dict) -> dict:
        if len(raw) > 9000:
            raise ValueError("單筆文獻過長；請檢查條目是否被合併。")
        answer = self.llm.structured(
            "逐筆抽取原文書目欄位、判斷來源類型並檢查 APA 7。所有文字說明用繁體中文。"
            "metadata 僅抽取原文可見欄位，未知用空字串或空陣列。"
            "status 使用 format_passed（可檢查項目未發現問題）、needs_correction 或 undetermined。"
            "有外部 metadata 時比對作者、年份、標題、來源名稱、卷期頁碼；差異須列出並考量線上與紙本年份不同。"
            "提供具體欄位問題與修正建議；不能由純文字判斷斜體、縮排，勿當成確定錯誤。"
            "候選完整引用僅使用原文或外部資料，不得補造 DOI、作者、日期、卷期頁碼、出版社。"
            "資料不足則 suggested_reference 留空、status=undetermined；若只是一般格式問題仍應提供候選。"
            "confidence 是模型自評，非查證機率。\n" + json.dumps({"original": raw, "external_metadata": evidence}, ensure_ascii=False), Review)
        value = answer.model_dump()
        value["suggested_reference"], guard_issues = guard_suggestion(answer.suggested_reference, raw, evidence)
        value["issues"].extend(guard_issues)
        rule_findings = inspect_reference(raw)
        # missing_year is a heuristic; no-date and title-first sources need semantic judgment.
        for issue in rule_findings:
            if issue.code in {"doi_not_url", "terminal_period_after_doi"}:
                message = {"doi_not_url": "DOI 未使用 https://doi.org/ 形式。", "terminal_period_after_doi": "DOI URL 後不應加句點。"}[issue.code]
                value["issues"].append({"field": "doi", "original": extract_doi(raw) or "", "issue": message,
                                        "suggestion": normalize_doi_only(raw)})
        if value["issues"] and value["status"] == "format_passed":
            value["status"] = "needs_correction"
        if guard_issues or answer.confidence < 0.65:
            value["status"] = "undetermined"
        return value

    def check(self, source: Source, name: str = "貼上的文字") -> dict:
        sections, notes = self.detect(source)
        entries = self.segment(source, sections)
        results = []
        for index, span in enumerate(entries, 1):
            raw = source.original(span)
            evidence = metadata_evidence(self.metadata_provider, raw)
            review = self.review(raw, evidence)
            if span.confidence < 0.65 or any(section.confidence < 0.65 and section.start_line <= span.start_line <= section.end_line for section in sections):
                review["status"] = "undetermined"
            results.append({"index": index, "original": raw, **review, "doi_evidence": evidence,
                            "position": {**span.model_dump(), "start_page": source.pages[span.start_line - 1],
                                         "end_page": source.pages[span.end_line - 1]}})
        summary = {"total": len(results), "format_passed": 0, "needs_correction": 0, "undetermined": 0,
                   "doi_confirmed": sum(r["doi_evidence"]["status"] == "confirmed" for r in results)}
        for result in results:
            summary[result["status"]] += 1
        return {"schema_version": "4.0", "input_file": name, "sections": [s.model_dump() for s in sections],
                "notes": notes + ["信心值為模型自評，並非準確率；純文字不能檢查原稿的斜體或縮排。"],
                "summary": summary, "results": results}

    def generate(self, source: Source) -> dict:
        # Front matter and final pages cover most source-identifying data; never use DOI from bibliography.
        text = "\n".join(source.lines)
        excerpt = text[:8000]
        answer = self.review(excerpt, {"reason": "尚未進行 DOI 查詢；請辨識這份文獻本身的 metadata，而非其引用的文獻。"})
        extracted = answer["metadata"]
        claimed_doi = extract_doi(extracted.get("doi", ""))
        doi = claimed_doi if claimed_doi and claimed_doi in (extract_doi(excerpt) or "") else None
        # A DOI-only input is grounded, but document DOIs are only used when extraction agrees.
        if re.fullmatch(r"(?:https?://doi.org/)?10\.\d{4,9}/\S+", text.strip(), re.I):
            doi = extract_doi(text)
        evidence = metadata_evidence(self.metadata_provider, f"https://doi.org/{doi}" if doi else "")
        if evidence["record"]:
            from apa7_agent.models import Metadata
            record = Metadata(**evidence["record"])
            proposal = format_from_metadata(record)
            # Reconcile the document against external fields, retain differences in the report.
            answer = self.review(excerpt, evidence)
            if proposal:
                answer["suggested_reference"] = proposal
            answer["citation_source"] = "Crossref metadata（仍需核對來源與格式）"
        else:
            answer["citation_source"] = "文件內容與模型候選；未經 DOI metadata 驗證"
        answer["doi_evidence"] = evidence
        if re.fullmatch(r"https?://\S+", text.strip()) and not doi:
            answer.update(suggested_reference="", status="undetermined", explanation="此版本不抓取網址內容，請貼上文章書目資訊或上傳文件。")
        return answer
