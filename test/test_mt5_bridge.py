import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from extensions.trading_agent.mt5_bridge import MT5ProductionBridge, TradingConfig, atr, bollinger, classify_regime, ema, macd, rsi, swing_levels
from extensions.trading_agent.trading_analyst import TradingAnalyst


class FakeMT5:
    TIMEFRAME_H4 = 4
    TIMEFRAME_H1 = 1
    TIMEFRAME_M15 = 15
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1
    POSITION_TYPE_BUY = 0
    POSITION_TYPE_SELL = 1
    TRADE_ACTION_DEAL = 1
    TRADE_ACTION_SLTP = 2
    ORDER_TIME_GTC = 0
    ORDER_FILLING_FOK = 1
    ORDER_FILLING_IOC = 2
    ORDER_FILLING_RETURN = 3
    TRADE_RETCODE_DONE = 10009

    def __init__(self, bullish=True):
        self.bullish = bullish
        self.orders = []

    def terminal_info(self):
        return SimpleNamespace(name="Fake Terminal", connected=True)

    def account_info(self):
        return SimpleNamespace(login=123, server="Fake-Demo", currency="USD", balance=10000.0, equity=10000.0, margin_free=9000.0, margin_level=1000.0)

    def symbol_select(self, symbol, enable=True):
        return True

    def symbol_info(self, symbol):
        return SimpleNamespace(point=0.01, digits=2, filling_mode=2, volume_min=0.01, volume_max=100.0, volume_step=0.01, trade_tick_size=0.01, trade_tick_value=1.0)

    def symbol_info_tick(self, symbol):
        return SimpleNamespace(bid=2000.00, ask=2000.20)

    def positions_get(self):
        return []

    def copy_rates_from_pos(self, symbol, timeframe, start, count):
        rows = []
        base = 1900.0 if self.bullish else 2100.0
        for index in range(count):
            drift = (index * 0.8) if self.bullish else (-index * 0.8)
            close = base + drift
            rows.append({
                "time": 1700000000 + index * 3600,
                "open": close - 0.4,
                "high": close + 1.0,
                "low": close - 1.0,
                "close": close,
                "tick_volume": 100 + index,
            })
        return rows

    def order_send(self, request):
        self.orders.append(request)
        return SimpleNamespace(retcode=self.TRADE_RETCODE_DONE, order=777, deal=888, comment="done")


class BridgeTests(unittest.TestCase):
    def test_missing_package_is_actionable(self):
        bridge = MT5ProductionBridge(mt5_module=None)
        result = bridge.health()
        self.assertFalse(result["ok"])
        self.assertIn("MetaTrader5 package", result["error"])

    def test_indicators_and_regime(self):
        closes = [float(value) for value in range(1, 260)]
        self.assertGreater(ema(closes, 20), ema(closes, 50))
        self.assertIsNotNone(rsi(closes, 14))
        self.assertIsNotNone(macd(closes)["line"])
        self.assertIsNotNone(bollinger(closes)["bandwidth"])
        candles = [{"high": value + 1.0, "low": value - 1.0, "close": float(value)} for value in range(1, 60)]
        self.assertGreater(atr(candles, 14), 0)
        self.assertEqual(swing_levels(candles, 20)["high"], 60.0)
        self.assertEqual(classify_regime(300, 280, 260, 240, 1.0), "STRONG_BULLISH")

    def test_analysis_returns_structured_bullish_plan(self):
        bridge = MT5ProductionBridge(mt5_module=FakeMT5(bullish=True))
        result = bridge.analyze_market_structure("XAUUSD", ["H4", "H1", "M15"])
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["regime"], "STRONG_BULLISH")
        self.assertIn("H4", result["timeframes"])
        analyst = TradingAnalyst(bridge)
        plan = analyst.analyze("XAUUSD")
        self.assertTrue(plan["ok"], plan)
        self.assertEqual(plan["decision"], "BUY")
        self.assertGreaterEqual(plan["risk_reward"], 2.0)
        self.assertLess(plan["stop_loss"], plan["entry_price"])
        self.assertGreater(plan["take_profit"], plan["entry_price"])
        for key in ("decision", "confidence", "entry_price", "stop_loss", "take_profit", "risk_reward", "summary", "invalidation"):
            self.assertIn(key, plan)

    def test_execution_is_blocked_in_read_only_mode(self):
        config = TradingConfig()
        config.allow_live = False
        bridge = MT5ProductionBridge(config=config, mt5_module=FakeMT5())
        result = bridge.execute_managed_order("XAUUSD", "BUY", 1990.0, 2020.0)
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], "BLOCKED_READ_ONLY_MODE")
        self.assertEqual(bridge.mt5.orders, [])

    def test_execution_sizes_and_sends_managed_order(self):
        config = TradingConfig()
        config.allow_live = True
        config.max_spread = 50
        fake = FakeMT5()
        bridge = MT5ProductionBridge(config=config, mt5_module=fake)
        result = bridge.execute_managed_order("XAUUSD", "BUY", 1995.0, 2015.0, 1.0, "unit test")
        self.assertTrue(result["ok"], result)
        self.assertGreater(result["volume"], 0)
        self.assertEqual(len(fake.orders), 1)
        request = fake.orders[0]
        self.assertEqual(request["symbol"], "XAUUSD")
        self.assertLess(request["sl"], request["price"])
        self.assertGreater(request["tp"], request["price"])

    def test_execution_rejects_invalid_geometry(self):
        config = TradingConfig()
        config.allow_live = True
        bridge = MT5ProductionBridge(config=config, mt5_module=FakeMT5())
        result = bridge.execute_managed_order("XAUUSD", "BUY", 2001.0, 2015.0)
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], "BLOCKED_INVALID_PRICES")

    def test_manage_is_blocked_in_read_only_mode(self):
        config = TradingConfig()
        config.allow_live = False
        bridge = MT5ProductionBridge(config=config, mt5_module=FakeMT5())
        result = bridge.manage_open_position(123, "CLOSE")
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], "BLOCKED_READ_ONLY_MODE")


if __name__ == "__main__":
    unittest.main()
