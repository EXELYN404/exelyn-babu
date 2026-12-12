import contextlib
import io
import shutil
import tempfile
import unittest
from pathlib import Path

from extensions.trading_agent import setup_wizard

ROOT = Path(__file__).resolve().parents[1]


class TradingSetupWizardTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp())
        self.data = self.temp / "mt5"
        (self.data / "MQL5").mkdir(parents=True)

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def run_wizard(self, *args):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = setup_wizard.main(["--yes", "--no-compile", "--data-path", str(self.data), *args])
        return code, output.getvalue()

    def test_local_mode_installs_offline_ea_without_env(self):
        env_file = self.temp / ".env"
        code, output = self.run_wizard("--mode", "local", "--env-file", str(env_file))
        self.assertEqual(code, 0, output)
        self.assertTrue((self.data / "MQL5/Experts/Exelyn/ExelynOfflineQuantAgent.mq5").exists())
        self.assertTrue((self.data / "MQL5/Profiles/Templates/ExelynOffline.tpl").exists())
        self.assertFalse(env_file.exists())

    def test_ai_mode_writes_env_and_installs_panel(self):
        panel = self.temp / "ExelynTradingPanel.mq5"
        shutil.copy2(ROOT / "extensions/trading_agent/mql5/ExelynTradingPanel.mq5", panel)
        env_file = self.temp / ".env"
        code, output = self.run_wizard(
            "--mode", "ai",
            "--panel", str(panel),
            "--env-file", str(env_file),
        )
        self.assertEqual(code, 0, output)
        self.assertTrue((self.data / "MQL5/Experts/Exelyn/ExelynTradingPanel.mq5").exists())
        text = env_file.read_text(encoding="utf-8")
        self.assertIn("MT5_MAX_RISK_PCT=0.5", text)
        self.assertIn("MT5_MAX_OPEN_TRADES=1", text)
        self.assertIn("MT5_ALLOW_LIVE_EXECUTION=false", text)
        self.assertIn(f"MT5_PYTHON={setup_wizard.sys.executable}", text)
        panel_text = panel.read_text(encoding="utf-8")
        self.assertIn(f'AgentWorkingDir  = "{setup_wizard.ROOT}"', panel_text)
        self.assertIn(f'PythonExecutable = "{setup_wizard.sys.executable}"', panel_text)

    def test_ai_mode_keeps_existing_password_when_terminal_is_logged_in(self):
        panel = self.temp / "ExelynTradingPanel.mq5"
        shutil.copy2(ROOT / "extensions/trading_agent/mql5/ExelynTradingPanel.mq5", panel)
        env_file = self.temp / ".env"
        env_file.write_text("MT5_PASSWORD=existing-secret\nMT5_LOGIN=999\n", encoding="utf-8")
        code, output = self.run_wizard(
            "--mode", "ai",
            "--panel", str(panel),
            "--env-file", str(env_file),
        )
        self.assertEqual(code, 0, output)
        text = env_file.read_text(encoding="utf-8")
        self.assertIn("MT5_PASSWORD=existing-secret", text)
        self.assertIn("MT5_LOGIN=0", text)

    def test_env_update_preserves_unrelated_values(self):
        env_file = self.temp / ".env"
        env_file.write_text("AI_PROVIDER=groq\nMT5_LOGIN=old\n", encoding="utf-8")
        setup_wizard.update_env_file(env_file, {"MT5_LOGIN": "12345", "MT5_MAX_SPREAD": "50"})
        text = env_file.read_text(encoding="utf-8")
        self.assertIn("AI_PROVIDER=groq", text)
        self.assertIn("MT5_LOGIN=12345", text)
        self.assertIn("MT5_MAX_SPREAD=50", text)
        self.assertNotIn("MT5_LOGIN=old", text)


if __name__ == "__main__":
    unittest.main()
