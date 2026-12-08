import importlib.util
import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('apa_launcher', Path(__file__).parents[1] / 'launch.py')
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class LauncherTests(unittest.TestCase):
    def test_current_version_can_be_reused(self):
        port, reused = launcher.choose_port(8000, '0.6.1', health=lambda port: {'application': 'apa7-reference-agent', 'version': '0.6.1'})
        self.assertEqual(8000, port)
        self.assertTrue(reused)

    def test_busy_port_selects_another_without_killing_process(self):
        with socket.socket() as busy:
            busy.bind(('127.0.0.1', 0))
            port = busy.getsockname()[1]
            if port > 65525:
                self.skipTest('Random socket too close to upper port bound')
            chosen, reused = launcher.choose_port(port, '0.6.1', health=lambda port: None)
            self.assertGreater(chosen, port)
            self.assertFalse(reused)
            self.assertGreater(busy.fileno(), -1)

    def test_reporter_writes_utf8_log(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'startup.log'
            reporter = launcher.Reporter(path)
            reporter.write('啟動診斷')
            reporter.close()
            self.assertIn('啟動診斷', path.read_text(encoding='utf-8'))

    def test_browser_failure_is_reported_without_stopping_startup(self):
        with tempfile.TemporaryDirectory() as directory:
            reporter = launcher.Reporter(Path(directory) / 'startup.log')
            with patch.object(launcher.webbrowser, 'open_new_tab', side_effect=launcher.webbrowser.Error('unavailable')):
                launcher.open_page('http://127.0.0.1:8000', reporter)
            reporter.close()
            self.assertIn('Open this URL manually', (Path(directory) / 'startup.log').read_text())

    def test_default_log_is_inside_project(self):
        self.assertEqual(Path(__file__).parents[1] / 'startup.log', launcher.LOG_PATH)

    def test_bat_and_launcher_files_are_included_in_project(self):
        root = Path(__file__).parents[1]
        contents = (root / 'start-web.bat').read_text()
        self.assertIn('launch.py', contents)
        self.assertIn('pause', contents)
        self.assertIn('0.6.1', launcher.project_version())


if __name__ == '__main__':
    unittest.main()
