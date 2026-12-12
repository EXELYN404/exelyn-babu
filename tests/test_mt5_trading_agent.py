import logging
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from extensions.trading_agent import setup_mt5_panel

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    from fastapi.testclient import TestClient
    from extensions.trading_agent import mt5_api_server
    HAS_FASTAPI = True
except Exception:  # pragma: no cover - dependency-free environments
    HAS_FASTAPI = False


class FakeBridge:
    def __init__(self):
        self.shutdown_calls = 0

    def health(self):
        return {"ok": True, "agent": True, "connected": True, "execution_mode": "ANALYSIS_ONLY_READ_ONLY"}

    def shutdown(self):
        self.shutdown_calls += 1


@unittest.skipUnless(HAS_FASTAPI, "FastAPI test dependencies are not installed")
class ShutdownTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeBridge()
        self.previous_bridge = mt5_api_server.bridge
        self.previous_analyst = mt5_api_server.analyst
        mt5_api_server.bridge = self.fake
        mt5_api_server.analyst = mt5_api_server.TradingAnalyst(self.fake)

    def tearDown(self):
        mt5_api_server.bridge = self.previous_bridge
        mt5_api_server.analyst = self.previous_analyst

    def test_shutdown_accepts_localhost(self):
        client = TestClient(mt5_api_server.app, client=("127.0.0.1", 50000))
        response = client.post("/shutdown")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "SHUTTING_DOWN")
        self.assertEqual(self.fake.shutdown_calls, 1)

    def test_shutdown_rejects_non_localhost(self):
        client = TestClient(mt5_api_server.app, client=("10.20.30.40", 50000))
        response = client.post("/shutdown")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.fake.shutdown_calls, 0)

    def test_shutdown_rejects_ipv6_loopback_alias(self):
        client = TestClient(mt5_api_server.app, client=("::ffff:127.0.0.1", 50000))
        response = client.post("/shutdown")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.fake.shutdown_calls, 1)


class SingleInstanceTests(unittest.TestCase):
    def test_instance_state_reuses_agent_and_reports_busy_port(self):
        with patch.object(mt5_api_server, "_port_open", return_value=False):
            self.assertEqual(mt5_api_server.instance_state("127.0.0.1", 8765), "free")
        with patch.object(mt5_api_server, "_port_open", return_value=True), patch.object(mt5_api_server, "_agent_health", return_value=True):
            self.assertEqual(mt5_api_server.instance_state("127.0.0.1", 8765), "agent")
        with patch.object(mt5_api_server, "_port_open", return_value=True), patch.object(mt5_api_server, "_agent_health", return_value=False):
            self.assertEqual(mt5_api_server.instance_state("127.0.0.1", 8765), "busy")


class SetupHelperTests(unittest.TestCase):
    def test_setup_helper_rewrites_paths_for_mql(self):
        source = Path(__file__).resolve().parents[1] / "extensions" / "trading_agent" / "mql5" / "ExelynTradingPanel.mq5"
        with tempfile.TemporaryDirectory() as directory:
            panel = Path(directory) / "ExelynTradingPanel.mq5"
            shutil.copyfile(source, panel)
            updated = setup_mt5_panel.update_panel(panel, Path("C:\\Exelyn Agent"), "C:\\Exelyn Agent\\.venv\\Scripts\\python.exe")
            self.assertIn('AgentWorkingDir  = "C:\\\\Exelyn Agent"', updated)
            self.assertIn('PythonExecutable = "C:\\\\Exelyn Agent\\\\.venv\\\\Scripts\\\\python.exe"', updated)


class LoggingTests(unittest.TestCase):
    def test_logging_writes_and_rotates(self):
        with tempfile.TemporaryDirectory() as directory:
            log_file = Path(directory) / "logs" / "mt5_agent.log"
            try:
                with patch.dict(os.environ, {"MT5_LOG_MAX_BYTES": "400", "MT5_LOG_BACKUPS": "1"}):
                    configured = mt5_api_server.configure_logging(log_file)
                    logger = logging.getLogger("exelyn.mt5.test")
                    logger.info("agent started " + "x" * 600)
                    logger.info("agent still running " + "y" * 600)
                    for handler in logging.getLogger().handlers:
                        handler.flush()
                self.assertEqual(configured, log_file)
                self.assertTrue(log_file.exists())
                self.assertTrue(log_file.read_text(encoding="utf-8").strip())
                self.assertTrue(log_file.with_name("mt5_agent.log.1").exists())
            finally:
                root = logging.getLogger()
                for handler in list(root.handlers):
                    if getattr(handler, "_exelyn_mt5", False):
                        root.removeHandler(handler)
                        handler.close()


if __name__ == "__main__":
    unittest.main()
