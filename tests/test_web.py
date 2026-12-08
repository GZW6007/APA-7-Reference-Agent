import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from apa7_agent.web.app import app
from test_ai_workflow import review


class WebTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_visible_ollama_settings_and_health(self):
        response = self.client.get('/')
        self.assertEqual(200, response.status_code)
        self.assertIn('id="baseUrl"', response.text)
        self.assertIn('value="gemma4:12b"', response.text)
        self.assertIn('id="testConnection"', response.text)
        self.assertEqual({'status': 'ok', 'version': '0.6.1', 'application': 'apa7-reference-agent'}, self.client.get('/api/health').json())

    def test_local_connection_requires_no_key(self):
        with patch('apa7_agent.web.app.build_provider') as factory:
            response = self.client.post('/api/ai/test', data={'provider': 'ollama', 'model': 'gemma4:12b'})
        self.assertEqual(200, response.status_code)
        factory.return_value.test_connection.assert_called_once()

    def test_missing_cloud_key_is_clear_and_never_echoes_secret(self):
        response = self.client.post('/api/ai/test', data={'provider': 'gemini', 'model': 'gemini-2.5-flash-lite'})
        self.assertEqual(422, response.status_code)
        self.assertIn('API Key', response.json()['detail'])
        secret = 'sensitive-key-should-not-leak' * 30
        response = self.client.post('/api/ai/test', data={'provider': 'gemini', 'model': 'x', 'api_key': secret})
        self.assertNotIn(secret, response.text)

    def test_unsupported_upload_rejected(self):
        response = self.client.post('/api/analyze', files={'file': ('x.exe', b'x', 'application/octet-stream')})
        self.assertEqual(415, response.status_code)

    def test_file_and_pasted_text_not_silently_combined(self):
        response = self.client.post('/api/analyze', files={'file': ('x.txt', b'example', 'text/plain')}, data={'text': 'other text'})
        self.assertEqual(422, response.status_code)
        self.assertIn('其中一種', response.json()['detail'])

    def test_checker_reaches_workflow_and_exports_no_key(self):
        report = {'input_file': '貼上的文字', 'results': [{**review(), 'index': 1, 'original': 'Smith (2020). Example.', 'doi_evidence': {'reason': '未提供 DOI'}}]}
        with patch('apa7_agent.web.app.AIWorkflow') as workflow:
            workflow.return_value.check.return_value = report
            response = self.client.post('/api/analyze', data={'text': 'References\nSmith (2020). Example.', 'offline': 'true'})
        self.assertEqual(200, response.status_code)
        self.assertIn('proposals', response.json()['exports'])
        self.assertNotIn('api_key', response.text)

    def test_generator_upload_calls_single_source_path(self):
        with patch('apa7_agent.web.app.AIWorkflow') as workflow:
            workflow.return_value.generate.return_value = review()
            response = self.client.post('/api/analyze', files={'file': ('article.txt', b'Smith (2020). Example.', 'text/plain')}, data={'mode': 'generator', 'offline': 'true'})
        self.assertEqual(200, response.status_code)
        self.assertEqual('generator', response.json()['mode'])
        workflow.return_value.generate.assert_called_once()
        workflow.return_value.check.assert_not_called()

    def test_no_list_error_preserved(self):
        with patch('apa7_agent.web.app.AIWorkflow') as workflow:
            workflow.return_value.check.side_effect = ValueError('未能可靠辨識參考文獻列表，已停止分析。')
            response = self.client.post('/api/analyze', data={'text': 'Random text', 'offline': 'true'})
        self.assertEqual(422, response.status_code)
        self.assertIn('已停止', response.json()['detail'])


if __name__ == '__main__':
    unittest.main()
