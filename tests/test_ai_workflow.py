import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from apa7_agent.ai_workflow import AIWorkflow, Source, Section, Segmentation, Review, Span, guard_suggestion
from apa7_agent.llm import AISettings, LLMProvider, ConnectionResult, local_base_url
from apa7_agent.models import Metadata


def fields(**kwargs):
    return {"authors": ["Smith, J."], "year": "2020", "title": "Example", "source_title": "Journal",
            "volume": "2", "issue": "1", "pages": "1-9", "publisher": "", "doi": "", "url": "", **kwargs}


def review(**kwargs):
    return {"reference_type": "journal_article", "confidence": 0.9, "status": "format_passed",
            "metadata": fields(), "issues": [], "suggested_reference": "Smith, J. (2020). Example. Journal, 2(1), 1-9.",
            "explanation": "僅檢查可見格式。", **kwargs}


class ScriptedLLM:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.prompts = []

    def structured(self, prompt, output):
        self.prompts.append(prompt)
        return output.model_validate(next(self.responses))


class Provider:
    calls = []

    def lookup_doi(self, doi):
        self.calls.append(doi)
        return Metadata(source="Crossref", doi=doi, title="Example", authors=[{"family": "Smith", "given": "J"}],
                        year=2020, container_title="Journal", volume="2", issue="1", pages="1-9", item_type="journal-article")

    def search_title(self, title):
        raise AssertionError("No title search is allowed")


class WorkflowTests(unittest.TestCase):
    def test_headingless_mixed_multiline_list(self):
        source = Source.read(None, "正文\nSmith, J. (2020). Example.\nJournal, 2(1), 1-9.\n\n王小明（2021）。測試書。出版社。")
        fake = ScriptedLLM([
            {"found": True, "reason": "連續書目", "confidence": 0.9, "ranges": [{"start_line": 2, "end_line": 5, "confidence": 0.9}]},
            {"references": [{"start_line": 2, "end_line": 3, "confidence": 0.9}, {"start_line": 5, "end_line": 5, "confidence": 0.9}]},
            review(), review(reference_type="book", metadata=fields(authors=["王小明"], year="2021", title="測試書"), suggested_reference="王小明（2021）。測試書。出版社。"),
        ])
        report = AIWorkflow(fake).check(source)
        self.assertEqual(2, report["summary"]["total"])
        self.assertIn("Journal, 2(1)", report["results"][0]["original"])
        self.assertEqual("not_provided", report["results"][0]["doi_evidence"]["status"])
        self.assertEqual(2, report["summary"]["format_passed"])

    def test_no_list_stops_before_segmentation(self):
        fake = ScriptedLLM([{"found": False, "reason": "只有正文", "confidence": 0.95, "ranges": []}])
        with self.assertRaisesRegex(ValueError, "未能可靠辨識"):
            AIWorkflow(fake).check(Source.read(None, "這份文件沒有書目清單。"))
        self.assertEqual(1, len(fake.prompts))

    def test_thirty_entries_do_not_become_sixty(self):
        lines = ["References"]
        spans = []
        for i in range(30):
            first = len(lines) + 1
            lines.extend([f"Smith, J. (2020). Example {i}.", "Journal, 2(1), 1-9."])
            spans.append({"start_line": first, "end_line": first + 1, "confidence": 0.9})
        fake = ScriptedLLM([
            {"found": True, "reason": "書目", "confidence": 0.9, "ranges": [{"start_line": 2, "end_line": 61, "confidence": 0.9}]},
            {"references": spans}, *[review() for _ in range(30)]])
        report = AIWorkflow(fake).check(Source.read(None, "\n".join(lines)))
        self.assertEqual(30, report["summary"]["total"])
        self.assertTrue(all("Journal" in result["original"] for result in report["results"]))

    def test_omitted_year_bearing_reference_stops_report(self):
        source = Source.read(None, "Smith (2020). Book.\nJones (2021). Book.")
        fake = ScriptedLLM([{"references": [{"start_line": 1, "end_line": 1, "confidence": 0.9}]}])
        with self.assertRaisesRegex(RuntimeError, "未被完整切分"):
            AIWorkflow(fake).segment(source, [Span(start_line=1, end_line=2, confidence=0.9)])

    def test_overlap_conflict_stops_instead_of_silent_merge(self):
        source = Source.read(None, "a\nb\nc")
        fake = ScriptedLLM([{"references": [{"start_line": 1, "end_line": 2, "confidence": 0.9}, {"start_line": 2, "end_line": 3, "confidence": 0.9}]}])
        with self.assertRaisesRegex(RuntimeError, "重疊"):
            AIWorkflow(fake).segment(source, [Span(start_line=1, end_line=3, confidence=0.9)])

    def test_doi_evidence_is_separate_from_format_and_reaches_model(self):
        fake = ScriptedLLM([review(status="needs_correction", issues=[{"field": "doi", "original": "doi:10.1234/a", "issue": "DOI 格式", "suggestion": "https://doi.org/10.1234/a"}])])
        from apa7_agent.ai_workflow import metadata_evidence
        evidence = metadata_evidence(Provider(), "Smith (2020). Example. doi:10.1234/a")
        result = AIWorkflow(fake).review("Smith (2020). Example. doi:10.1234/a", evidence)
        self.assertEqual("confirmed", evidence["status"])
        self.assertEqual("needs_correction", result["status"])
        self.assertIn('"title": "Example"', fake.prompts[0])

    def test_low_confidence_is_not_reported_as_passed(self):
        fake = ScriptedLLM([review(confidence=0.3)])
        result = AIWorkflow(fake).review("Smith, J. (2020). Example. Journal, 2(1), 1-9.", {})
        self.assertEqual("undetermined", result["status"])

    def test_novel_doi_and_pages_are_suppressed(self):
        for candidate in ["Example. https://doi.org/10.9999/invented", "Example, 999–1000."]:
            suggestion, issues = guard_suggestion(candidate, "Example, 1-9.", {})
            self.assertEqual("", suggestion)
            self.assertTrue(issues)

    def test_generator_prefers_real_metadata_over_llm_proposal(self):
        fake = ScriptedLLM([review(suggested_reference="", status="undetermined"), review(suggested_reference="", status="undetermined")])
        result = AIWorkflow(fake, Provider()).generate(Source.read(None, "10.1234/a"))
        self.assertIn("Example", result["suggested_reference"])
        self.assertEqual("confirmed", result["doi_evidence"]["status"])

    def test_url_only_has_no_fabricated_citation(self):
        fake = ScriptedLLM([review()])
        result = AIWorkflow(fake).generate(Source.read(None, "https://example.com/test"))
        self.assertEqual("", result["suggested_reference"])
        self.assertEqual("undetermined", result["status"])

    def test_pdf_extracts_real_text_and_page_positions(self):
        from pypdf import PdfWriter
        from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "article.pdf"
            writer = PdfWriter(); page = writer.add_blank_page(612, 792)
            font = DictionaryObject({NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})
            page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'): DictionaryObject({NameObject('/F1'): writer._add_object(font)})})
            stream = DecodedStreamObject(); stream.set_data(b'BT /F1 12 Tf 72 700 Td (Smith 2020. Example article.) Tj ET')
            page[NameObject('/Contents')] = writer._add_object(stream)
            writer.write(path)
            source = Source.read(path)
        self.assertIn("Example article", " ".join(source.lines))
        self.assertEqual({1}, set(source.pages))

    def test_docx_paragraphs_preserve_order(self):
        from docx import Document
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "refs.docx"
            doc = Document(); doc.add_paragraph("參考文獻"); doc.add_paragraph("王小明（2020）。"); doc.add_paragraph("測試書。出版社。"); doc.save(path)
            source = Source.read(path)
        self.assertEqual(["參考文獻", "王小明（2020）。", "測試書。出版社。"], source.lines)


class TransportTests(unittest.TestCase):
    def test_gemini_schema_preserves_title_field_and_resolves_refs(self):
        from apa7_agent.llm import gemini_schema
        schema = gemini_schema(Review.model_json_schema())
        metadata = schema['properties']['metadata']
        self.assertIn('title', metadata['properties'])
        self.assertNotIn('$ref', json.dumps(schema))

    def test_only_loopback_urls_are_allowed(self):
        self.assertEqual("http://127.0.0.1:11434", local_base_url("http://localhost:11434/"))
        for value in ["https://remote.example:443", "http://127.0.0.1:11434/api/chat", "http://user:pass@127.0.0.1:11434", "http://169.254.169.254:80", "http://localhost:11434?x=y"]:
            with self.assertRaises(ValueError):
                local_base_url(value)

    def test_json_schema_retry_once(self):
        llm = LLMProvider(AISettings())
        with patch.object(llm, "_send", side_effect=[{"ok": "not a boolean"}, {"ok": True}]) as call:
            self.assertTrue(llm.structured("test", ConnectionResult).ok)
            self.assertEqual(2, call.call_count)
        with patch.object(llm, "_send", return_value={"ok": "no"}) as call:
            with self.assertRaisesRegex(RuntimeError, "已重試一次"):
                llm.structured("test", ConnectionResult)
            self.assertEqual(2, call.call_count)

    def test_real_http_ollama_protocol_no_auth_no_stream(self):
        seen = []
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                seen.append((self.path, self.headers.get('Authorization'), body))
                self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers()
                self.wfile.write(json.dumps({"done": True, "message": {"content": '{"ok":true}'}}).encode())
            def log_message(self, *args):
                pass
        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            llm = LLMProvider(AISettings(base_url=f'http://127.0.0.1:{server.server_port}'))
            llm.test_connection()
        finally:
            server.shutdown(); server.server_close(); thread.join()
        path, auth, body = seen[0]
        self.assertEqual('/api/chat', path); self.assertIsNone(auth)
        self.assertEqual('gemma4:12b', body['model']); self.assertFalse(body['stream'])
        self.assertEqual('object', body['format']['type'])


if __name__ == '__main__':
    unittest.main()
