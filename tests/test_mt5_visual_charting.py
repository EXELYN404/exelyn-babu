import base64
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    from fastapi.testclient import TestClient
    from extensions.trading_agent import mt5_api_server
    from extensions.trading_agent.visual_analyst import VisualTradingAnalyst
    from extensions.trading_agent.mt5_bridge import MT5ProductionBridge
    from extensions.trading_agent.trading_analyst import TradingAnalyst
    HAS_FASTAPI = True
except Exception:  # pragma: no cover
    HAS_FASTAPI = False

def ohlcv_rows(base=1900.0, drift=0.8, count=220):
    rows = []
    for index in range(count):
        close = base + index * drift
        rows.append({
            "time": 1700000000 + index * 3600,
            "open": close - 0.4,
            "high": close + 1.0,
            "low": close - 1.0,
            "close": close,
            "tick_volume": 100 + index,
        })
    return rows


def snapshot_payload():
    return {
        "symbol": "XAUUSD",
        "bid": 2000.0,
        "ask": 2000.2,
        "spread": 20,
        "digits": 2,
        "ohlcv": {"H4": ohlcv_rows(), "H1": ohlcv_rows(), "M15": ohlcv_rows()},
        "account": {"login": 123, "balance": 10000, "equity": 10000, "free_margin": 9000, "currency": "USD"},
        "symbol_info": {"digits": 2, "point": 0.01, "trade_tick_size": 0.01, "trade_tick_value": 1.0, "volume_min": 0.01, "volume_max": 100, "volume_step": 0.01},
        "positions": [],
    }


PNG_BASE64 = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"test-chart").decode("ascii")
VISIBLE = [
    {"bar_index": 0, "timestamp_unix": 1700000000, "high": 2010, "low": 1990},
    {"bar_index": 1, "timestamp_unix": 1700003600, "high": 2020, "low": 1995},
    {"bar_index": 2, "timestamp_unix": 1700007200, "high": 2030, "low": 2000},
]


class FakeConfig:
    max_spread = 50
    max_risk_pct = 1.0

    def execution_mode(self):
        return "ANALYSIS_ONLY_READ_ONLY"


class FakeBridge:
    def __init__(self):
        self.config = FakeConfig()
        self.executions = []

    def get_portfolio_state(self):
        return {"ok": True, "execution_mode": "ANALYSIS_ONLY_READ_ONLY"}

    def analyze_market_structure(self, symbol, frames):
        return {"ok": True}

    def execute_managed_order(self, *args):
        self.executions.append(args)
        return {"ok": False, "status": "BLOCKED_READ_ONLY_MODE"}


class FakeAnalyst:
    def __init__(self, decision="BUY", entry=2000, stop=1990, target=2020, spread=10):
        self.decision = decision
        self.entry = entry
        self.stop = stop
        self.target = target
        self.spread = spread

    def analyze(self, symbol, timeframes, auto_execute=False, risk_percent=1.0):
        return {
            "ok": True,
            "symbol": symbol,
            "decision": self.decision,
            "confidence": 82,
            "entry_price": self.entry,
            "stop_loss": self.stop,
            "take_profit": self.target,
            "risk_reward": 2.0,
            "summary": "Quantitative baseline.",
            "spread_points": self.spread,
            "portfolio": {"execution_mode": "ANALYSIS_ONLY_READ_ONLY"},
            "market": {
                "bid": 2000,
                "timeframes": {
                    "H1": {"close": 2000, "atr14": 10, "swing_low": 1990, "swing_high": 2030},
                    "H4": {"close": 2000, "atr14": 12, "swing_low": 1980, "swing_high": 2040},
                },
            },
        }


class FakeVision:
    def __init__(self, data=None):
        self.data = data
        self.config = SimpleNamespace(model="fake-vision")

    def analyze_chart(self, image_data_url, prompt):
        if self.data is None:
            return {"ok": False, "error": "offline"}
        return {"ok": True, "data": self.data, "model": "fake-vision"}


def vision_payload():
    return {
        "decision": "BUY",
        "confidence": 88,
        "entry_price": 2000,
        "stop_loss": 1988,
        "take_profit": 2024,
        "risk_reward": 2.0,
        "summary": "H1 demand hold with a BOS above the session high.",
        "chart_drawings": [
            {"type": "ZONE", "label": "H1 Demand OB", "time_start": 1700000000, "time_end": 1700007200, "price_top": 2001, "price_bottom": 1990, "color_type": "BULLISH"},
            {"type": "TRENDLINE", "label": "BOS", "time1": 1700000000, "price1": 1990, "time2": 1700007200, "price2": 2025, "style": "DASHED"},
            {"type": "HLINE", "label": "Liquidity High", "price": 2030, "color_type": "BEARISH"},
            {"type": "FIBO", "label": "Fib Retracement", "time_swing_start": 1700000000, "price_swing_start": 1990, "time_swing_end": 1700007200, "price_swing_end": 2030},
            {"type": "TRADE_PROJECTION", "label": "Long", "time_start": 1700000000, "time_end": 1700007200, "entry": 2000, "sl": 1988, "tp": 2024},
        ],
    }


class VisualAnalystTests(unittest.TestCase):
    def make(self, vision=None, analyst=None):
        bridge = FakeBridge()
        return VisualTradingAnalyst(bridge, analyst or FakeAnalyst(), vision or FakeVision(vision_payload())), bridge

    def test_vision_drawings_are_normalized_and_complete(self):
        analyst, bridge = self.make()
        result = analyst.analyze("XAUUSD", "H1", image_base64=PNG_BASE64, visible_bars_time_map=VISIBLE)
        self.assertTrue(result["ok"])
        self.assertEqual(result["decision"], "BUY")
        self.assertEqual({item["type"] for item in result["chart_drawings"]}, {"ZONE", "TRENDLINE", "HLINE", "FIBO", "TRADE_PROJECTION"})
        self.assertTrue(result["vision"]["used"])
        self.assertEqual(bridge.executions, [])

    def test_vision_offline_uses_deterministic_drawings(self):
        analyst, _ = self.make(vision=FakeVision(None))
        result = analyst.analyze("XAUUSD", "H1", image_base64=PNG_BASE64, visible_bars_time_map=VISIBLE)
        self.assertTrue(result["ok"])
        self.assertEqual({item["type"] for item in result["chart_drawings"]}, {"ZONE", "TRENDLINE", "HLINE", "FIBO", "TRADE_PROJECTION"})
        self.assertFalse(result["vision"]["used"])

    def test_spread_guardrail_forces_hold(self):
        analyst, _ = self.make(analyst=FakeAnalyst(spread=99))
        result = analyst.analyze("XAUUSD", "H1", image_base64=PNG_BASE64, visible_bars_time_map=VISIBLE)
        self.assertEqual(result["decision"], "HOLD")
        self.assertTrue(result["warnings"])

    def test_minimum_rr_guardrail_forces_hold(self):
        analyst, _ = self.make(vision=FakeVision(None), analyst=FakeAnalyst(target=2005))
        result = analyst.analyze("XAUUSD", "H1", image_base64=PNG_BASE64, visible_bars_time_map=VISIBLE)
        self.assertEqual(result["decision"], "HOLD")

    def test_auto_execute_is_blocked_in_read_only_mode(self):
        analyst, bridge = self.make()
        result = analyst.analyze("XAUUSD", "H1", image_base64=PNG_BASE64, visible_bars_time_map=VISIBLE, auto_execute=True)
        self.assertEqual(result["execution"]["status"], "BLOCKED_READ_ONLY_MODE")
        self.assertEqual(bridge.executions, [])

    def test_payload_fallback_without_native_mt5(self):
        bridge = MT5ProductionBridge(mt5_module=None)
        bridge.set_snapshot(snapshot_payload())
        market = bridge.analyze_market_structure("XAUUSD", ["H4", "H1", "M15"])
        self.assertTrue(market["ok"], market)
        self.assertEqual(market["source"], "mql5_payload")
        portfolio = bridge.get_portfolio_state()
        self.assertTrue(portfolio["ok"])
        self.assertEqual(portfolio["balance"], 10000)
        plan = bridge.build_order_plan("XAUUSD", "BUY", 2000.2, 1990.0, 2020.0, 1.0)
        self.assertTrue(plan["ok"], plan)
        self.assertGreater(plan["lot_size"], 0)
        self.assertEqual(plan["execution"], "MQL5_CTRADE")

    def test_visual_uses_payload_lot_size(self):
        bridge = MT5ProductionBridge(mt5_module=None)
        bridge.set_snapshot(snapshot_payload())
        analyst = VisualTradingAnalyst(bridge, TradingAnalyst(bridge), FakeVision(None))
        result = analyst.analyze("XAUUSD", "H1", image_base64=PNG_BASE64, visible_bars_time_map=VISIBLE, auto_execute=True)
        self.assertTrue(result["ok"], result)
        self.assertGreater(result["lot_size"], 0)
        self.assertEqual(result["execution"]["status"], "BLOCKED_READ_ONLY_MODE")

    def test_missing_image_is_rejected(self):
        analyst, _ = self.make()
        with self.assertRaises(ValueError):
            analyst.analyze("XAUUSD", "H1", visible_bars_time_map=VISIBLE)


@unittest.skipUnless(HAS_FASTAPI, "FastAPI test dependencies are not installed")
class VisualEndpointTests(unittest.TestCase):
    def test_analyze_endpoint_uses_mql5_payload_without_native_mt5(self):
        previous_bridge = mt5_api_server.bridge
        previous_analyst = mt5_api_server.analyst
        previous_visual = mt5_api_server.visual_analyst
        bridge = MT5ProductionBridge(mt5_module=None)
        analyst = TradingAnalyst(bridge)
        mt5_api_server.bridge = bridge
        mt5_api_server.analyst = analyst
        mt5_api_server.visual_analyst = VisualTradingAnalyst(bridge, analyst, FakeVision(None))
        try:
            snapshot = snapshot_payload()
            client = TestClient(mt5_api_server.app, client=("127.0.0.1", 50000))
            response = client.post("/analyze", json={
                "symbol": "XAUUSD",
                "timeframes": ["H4", "H1", "M15"],
                "market_data": snapshot["ohlcv"],
                "bid": snapshot["bid"],
                "ask": snapshot["ask"],
                "spread": snapshot["spread"],
                "account": snapshot["account"],
                "symbol_info": snapshot["symbol_info"],
            })
            self.assertEqual(response.status_code, 200, response.text)
            body = response.json()
            self.assertTrue(body["ok"], body)
            self.assertEqual(body["market"]["source"], "mql5_payload")
            self.assertIn(body["decision"], {"BUY", "SELL", "HOLD"})
        finally:
            mt5_api_server.bridge = previous_bridge
            mt5_api_server.analyst = previous_analyst
            mt5_api_server.visual_analyst = previous_visual

    def test_analyze_visual_endpoint_returns_lot_from_payload(self):
        previous_bridge = mt5_api_server.bridge
        previous_analyst = mt5_api_server.analyst
        previous_visual = mt5_api_server.visual_analyst
        bridge = MT5ProductionBridge(mt5_module=None)
        analyst = TradingAnalyst(bridge)
        mt5_api_server.bridge = bridge
        mt5_api_server.analyst = analyst
        mt5_api_server.visual_analyst = VisualTradingAnalyst(bridge, analyst, FakeVision(None))
        try:
            snapshot = snapshot_payload()
            client = TestClient(mt5_api_server.app, client=("127.0.0.1", 50000))
            response = client.post("/analyze_visual", json={
                "symbol": "XAUUSD",
                "timeframe": "H1",
                "image_base64": PNG_BASE64,
                "visible_bars_time_map": VISIBLE,
                "market_data": snapshot["ohlcv"],
                "bid": snapshot["bid"],
                "ask": snapshot["ask"],
                "spread": snapshot["spread"],
                "account": snapshot["account"],
                "symbol_info": snapshot["symbol_info"],
                "auto_execute": False,
            })
            self.assertEqual(response.status_code, 200, response.text)
            body = response.json()
            self.assertTrue(body["ok"], body)
            self.assertGreater(body["lot_size"], 0)
            self.assertEqual(body["execution_plan"]["execution"], "MQL5_CTRADE")
            self.assertEqual(body["execution_mode"], "ANALYSIS_ONLY_READ_ONLY")
        finally:
            mt5_api_server.bridge = previous_bridge
            mt5_api_server.analyst = previous_analyst
            mt5_api_server.visual_analyst = previous_visual

    def test_analyze_visual_endpoint_returns_valid_drawings(self):
        previous = mt5_api_server.visual_analyst
        bridge = FakeBridge()
        mt5_api_server.visual_analyst = VisualTradingAnalyst(bridge, FakeAnalyst(), FakeVision(vision_payload()))
        try:
            client = TestClient(mt5_api_server.app, client=("127.0.0.1", 50000))
            response = client.post("/analyze_visual", json={
                "symbol": "XAUUSD",
                "timeframe": "H1",
                "image_base64": PNG_BASE64,
                "visible_bars_time_map": VISIBLE,
                "auto_execute": False,
            })
            self.assertEqual(response.status_code, 200, response.text)
            body = response.json()
            self.assertTrue(body["ok"])
            self.assertEqual({item["type"] for item in body["chart_drawings"]}, {"ZONE", "TRENDLINE", "HLINE", "FIBO", "TRADE_PROJECTION"})
        finally:
            mt5_api_server.visual_analyst = previous


if __name__ == "__main__":
    unittest.main()
