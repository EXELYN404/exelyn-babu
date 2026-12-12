import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    from fastapi.testclient import TestClient
    from extensions.trading_agent import mt5_api_server
    HAS_FASTAPI = True
except Exception:  # pragma: no cover - dependency-free environments
    HAS_FASTAPI = False


class FakeBridge:
    def __init__(self):
        self.config = SimpleNamespace(max_risk_pct=1.0)
        self.orders = []

    def health(self):
        return {"ok": True, "agent": True, "execution_mode": "ANALYSIS_ONLY_READ_ONLY"}

    def get_portfolio_state(self):
        return {"ok": True, "execution_mode": "ANALYSIS_ONLY_READ_ONLY", "balance": 10000.0, "open_positions": 0}

    def analyze_market_structure(self, symbol, timeframes):
        frame = {
            "regime": "STRONG_BULLISH",
            "close": 2000.0,
            "ema20": 1990.0,
            "ema50": 1970.0,
            "ema200": 1900.0,
            "rsi14": 62.0,
            "macd": {"histogram": 1.2},
            "atr14": 10.0,
            "swing_low": 1970.0,
            "swing_high": 2020.0,
        }
        return {
            "ok": True,
            "symbol": symbol,
            "digits": 2,
            "bid": 1999.8,
            "ask": 2000.0,
            "spread_points": 20,
            "regime": "STRONG_BULLISH",
            "timeframes": {"H4": frame, "H1": frame, "M15": frame},
        }

    def execute_managed_order(self, symbol, action, sl_price, tp_price, risk_percent, rationale):
        self.orders.append((symbol, action, sl_price, tp_price, risk_percent))
        return {"ok": True, "status": "EXECUTED", "symbol": symbol, "action": action}

    def manage_open_position(self, ticket, action, new_sl, new_tp):
        return {"ok": True, "status": "EXECUTED", "ticket": ticket, "action": action}


@unittest.skipUnless(HAS_FASTAPI, "FastAPI test dependencies are not installed")
class ApiTests(unittest.TestCase):
    def setUp(self):
        self.bridge = FakeBridge()
        mt5_api_server.bridge = self.bridge
        mt5_api_server.analyst = mt5_api_server.TradingAnalyst(self.bridge)
        self.client = TestClient(mt5_api_server.app)

    def test_health(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["ok"])

    def test_analyze_returns_required_contract(self):
        response = self.client.post("/analyze", json={"symbol": "XAUUSD", "timeframes": ["H4", "H1", "M15"], "auto_execute": False})
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["decision"], "BUY")
        for key in ("symbol", "decision", "confidence", "entry_price", "stop_loss", "take_profit", "risk_reward", "summary", "invalidation"):
            self.assertIn(key, body)

    def test_analyze_auto_execute_stays_read_only_without_live_mode(self):
        response = self.client.post("/analyze", json={"symbol": "XAUUSD", "auto_execute": True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["execution"]["status"], "BLOCKED_READ_ONLY_MODE")
        self.assertEqual(self.bridge.orders, [])

    def test_execute_endpoint_uses_bridge(self):
        response = self.client.post("/execute", json={"symbol": "XAUUSD", "action": "BUY", "sl_price": 1990.0, "tp_price": 2020.0})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(self.bridge.orders), 1)


if __name__ == "__main__":
    unittest.main()
