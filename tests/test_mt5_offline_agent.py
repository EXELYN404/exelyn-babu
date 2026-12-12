import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from extensions.trading_agent import install_offline_agent


class OfflineAgentContractTests(unittest.TestCase):
    def test_source_is_offline_and_has_five_pillars(self):
        source = (ROOT / "extensions" / "trading_agent" / "mql5" / "ExelynOfflineQuantAgent.mq5").read_text(encoding="utf-8")
        self.assertEqual(source.count("{"), source.count("}"))
        for forbidden in ("WebRequest", "URLDownload", "Socket", "MetaTrader5", "openai", "api_key"):
            self.assertNotIn(forbidden, source.lower())
        for required in (
            "iMA(_Symbol, PERIOD_H4, 20",
            "iMA(_Symbol, PERIOD_H1, 200",
            "iBands(_Symbol, PERIOD_H4",
            "IsSwingHigh",
            "IsSwingLow",
            "BOS",
            "CHoCH",
            "Sweep",
            "Bullish FVG",
            "Bearish FVG",
            "Bullish Order Block",
            "BuildAutoTrendline",
            "FindKeyLevels",
            "BuildFibonacci",
            "iRSI(_Symbol, PERIOD_CURRENT",
            "iATR(_Symbol, PERIOD_CURRENT",
            "SYMBOL_TRADE_TICK_VALUE",
            "SYMBOL_TRADE_TICK_SIZE",
            "SYMBOL_VOLUME_STEP",
            "EXELYN_OFFLINE_",
            "OBJ_RECTANGLE",
            "OBJ_TREND",
            "OBJ_FIBO",
            "OBJPROP_RAY_RIGHT, false",
            "ANALISA & GAMBAR",
            "HAPUS GAMBAR",
            "AUTO-SCAN CANDLE",
            "MODE: AUTO-TRADE",
            "CTrade",
        ):
            self.assertIn(required, source)
        self.assertGreaterEqual(source.count("Pillar"), 5)

    def test_installer_copies_panel_and_template(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "MQL5").mkdir()
            code = install_offline_agent.main(["--data-path", str(folder), "--no-compile"])
            self.assertEqual(code, 0)
            panel = folder / "MQL5" / "Experts" / "Exelyn" / "ExelynOfflineQuantAgent.mq5"
            template = folder / "MQL5" / "Profiles" / "Templates" / "ExelynOffline.tpl"
            self.assertTrue(panel.exists())
            self.assertTrue(template.exists())
            self.assertIn("ExelynOfflineQuantAgent", template.read_text(encoding="utf-8"))

    def test_metaeditor_compile_when_available(self):
        metaeditor = install_offline_agent.find_metaeditor()
        if metaeditor is None:
            self.skipTest("MetaEditor64 is not installed in this environment")
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "MQL5").mkdir()
            code = install_offline_agent.main(["--data-path", str(folder), "--metaeditor", str(metaeditor)])
            self.assertEqual(code, 0)
            self.assertTrue((folder / "MQL5" / "Experts" / "Exelyn" / "ExelynOfflineQuantAgent.ex5").exists())


if __name__ == "__main__":
    unittest.main()
