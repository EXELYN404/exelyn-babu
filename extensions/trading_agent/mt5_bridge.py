"""Production-oriented MetaTrader 5 bridge.

The module is import-safe on Linux/macOS where the Windows-only ``MetaTrader5``
package is unavailable. Live trading requires the native package, a running MT5
terminal, and ``MT5_ALLOW_LIVE_EXECUTION=true``.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import threading
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional, Sequence

try:  # pragma: no cover - exercised only on Windows
    import MetaTrader5 as mt5  # type: ignore
except ImportError:  # pragma: no cover - Linux/macOS test path
    mt5 = None

try:
    import numpy as np
except ImportError:  # optional acceleration
    np = None

try:
    import pandas as pd
except ImportError:  # optional data-frame acceleration
    pd = None

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:  # dotenv is optional for library use
    pass


TIMEFRAME_NAMES = ("M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1", "MN1")


def env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def env_int(name: str, default: int) -> int:
    try:
        return int(float(os.getenv(name, default)))
    except (TypeError, ValueError):
        return default


def json_safe(value: Any) -> Any:
    """Convert MT5 namedtuples and datetimes into JSON-friendly values."""
    if value is None or isinstance(value, (str, int, bool)):
        return value
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        return value
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(item) for item in value]
    if hasattr(value, "_asdict"):
        return {str(key): json_safe(item) for key, item in value._asdict().items()}
    if hasattr(value, "__dict__"):
        return {str(key): json_safe(item) for key, item in vars(value).items() if not str(key).startswith("_")}
    return str(value)


def _as_floats(values: Iterable[Any]) -> List[float]:
    result: List[float] = []
    for value in values:
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(number):
            result.append(number)
    return result


def ema(values: Sequence[float], period: int) -> Optional[float]:
    numbers = _as_floats(values)
    if len(numbers) < period or period <= 0:
        return None
    multiplier = 2.0 / (period + 1.0)
    current = sum(numbers[:period]) / period
    for number in numbers[period:]:
        current = (number - current) * multiplier + current
    return current


def ema_series(values: Sequence[float], period: int) -> List[Optional[float]]:
    numbers = _as_floats(values)
    if len(numbers) < period or period <= 0:
        return [None] * len(numbers)
    multiplier = 2.0 / (period + 1.0)
    current = sum(numbers[:period]) / period
    result: List[Optional[float]] = [None] * (period - 1) + [current]
    for number in numbers[period:]:
        current = (number - current) * multiplier + current
        result.append(current)
    return result


def rsi(values: Sequence[float], period: int = 14) -> Optional[float]:
    numbers = _as_floats(values)
    if len(numbers) <= period or period <= 0:
        return None
    gains: List[float] = []
    losses: List[float] = []
    for index in range(1, period + 1):
        change = numbers[index] - numbers[index - 1]
        gains.append(max(change, 0.0))
        losses.append(max(-change, 0.0))
    average_gain = sum(gains) / period
    average_loss = sum(losses) / period
    for index in range(period + 1, len(numbers)):
        change = numbers[index] - numbers[index - 1]
        gain = max(change, 0.0)
        loss = max(-change, 0.0)
        average_gain = ((average_gain * (period - 1)) + gain) / period
        average_loss = ((average_loss * (period - 1)) + loss) / period
    if average_loss == 0:
        return 100.0 if average_gain > 0 else 50.0
    relative_strength = average_gain / average_loss
    return 100.0 - (100.0 / (1.0 + relative_strength))


def macd(values: Sequence[float], fast: int = 12, slow: int = 26, signal: int = 9) -> Dict[str, Optional[float]]:
    numbers = _as_floats(values)
    if len(numbers) < slow + signal:
        return {"line": None, "signal": None, "histogram": None}
    fast_series = ema_series(numbers, fast)
    slow_series = ema_series(numbers, slow)
    line_series: List[Optional[float]] = []
    for fast_value, slow_value in zip(fast_series, slow_series):
        if fast_value is None or slow_value is None:
            line_series.append(None)
        else:
            line_series.append(fast_value - slow_value)
    valid_line = [value for value in line_series if value is not None]
    signal_series = ema_series(valid_line, signal)
    signal_value = signal_series[-1] if signal_series else None
    line_value = valid_line[-1] if valid_line else None
    histogram = None
    if line_value is not None and signal_value is not None:
        histogram = line_value - signal_value
    return {"line": line_value, "signal": signal_value, "histogram": histogram}


def bollinger(values: Sequence[float], period: int = 20, deviations: float = 2.0) -> Dict[str, Optional[float]]:
    numbers = _as_floats(values)
    if len(numbers) < period or period <= 0:
        return {"upper": None, "middle": None, "lower": None, "bandwidth": None}
    window = numbers[-period:]
    middle = sum(window) / period
    variance = sum((value - middle) ** 2 for value in window) / period
    standard_deviation = math.sqrt(max(variance, 0.0))
    upper = middle + deviations * standard_deviation
    lower = middle - deviations * standard_deviation
    bandwidth = ((upper - lower) / middle * 100.0) if middle else None
    return {"upper": upper, "middle": middle, "lower": lower, "bandwidth": bandwidth}


def atr(candles: Sequence[Dict[str, float]], period: int = 14) -> Optional[float]:
    if len(candles) <= period:
        return None
    true_ranges: List[float] = []
    for index in range(1, len(candles)):
        high = float(candles[index]["high"])
        low = float(candles[index]["low"])
        previous_close = float(candles[index - 1]["close"])
        true_ranges.append(max(high - low, abs(high - previous_close), abs(low - previous_close)))
    if len(true_ranges) < period:
        return None
    current = sum(true_ranges[:period]) / period
    for value in true_ranges[period:]:
        current = ((current * (period - 1)) + value) / period
    return current


def swing_levels(candles: Sequence[Dict[str, float]], lookback: int = 20) -> Dict[str, Optional[float]]:
    if not candles:
        return {"high": None, "low": None}
    window = candles[-lookback:] if len(candles) >= lookback else candles
    return {
        "high": max(float(item["high"]) for item in window),
        "low": min(float(item["low"]) for item in window),
    }


def classify_regime(close: Optional[float], ema20: Optional[float], ema50: Optional[float], ema200: Optional[float], bandwidth: Optional[float]) -> str:
    if close is None or ema20 is None or ema50 is None or ema200 is None:
        return "RANGING_COMPRESSION" if bandwidth is not None and bandwidth < 2.0 else "RANGING"
    if ema20 > ema50 > ema200 and close > ema20:
        return "STRONG_BULLISH"
    if ema20 < ema50 < ema200 and close < ema20:
        return "STRONG_BEARISH"
    if ema20 > ema50 > ema200:
        return "BULLISH_PULLBACK"
    if ema20 < ema50 < ema200:
        return "BEARISH_PULLBACK"
    if bandwidth is not None and bandwidth < 2.0:
        return "RANGING_COMPRESSION"
    return "RANGING"


class TradingConfig:
    def __init__(self) -> None:
        self.login = env_int("MT5_LOGIN", 0)
        self.password = os.getenv("MT5_PASSWORD", "")
        self.server = os.getenv("MT5_SERVER", "")
        self.magic = env_int("MT5_MAGIC", 202699)
        self.max_risk_pct = max(0.01, env_float("MT5_MAX_RISK_PCT", 1.0))
        self.max_open_trades = max(1, env_int("MT5_MAX_OPEN_TRADES", 3))
        self.max_spread = max(0.0, env_float("MT5_MAX_SPREAD", 50.0))
        self.allow_live = env_bool("MT5_ALLOW_LIVE_EXECUTION", False)
        self.deviation = max(1, env_int("MT5_DEVIATION", 20))
        self.api_host = os.getenv("MT5_API_HOST", "127.0.0.1")
        self.api_port = env_int("MT5_API_PORT", 8765)

    def execution_mode(self) -> str:
        return "LIVE_EXECUTION" if self.allow_live else "ANALYSIS_ONLY_READ_ONLY"


class MT5ProductionBridge:
    """Fault-tolerant wrapper around the native MetaTrader5 API."""

    def __init__(self, config: Optional[TradingConfig] = None, mt5_module: Any = None) -> None:
        self.config = config or TradingConfig()
        self.mt5 = mt5_module if mt5_module is not None else mt5
        self._lock = threading.RLock()
        self._snapshot: Optional[Dict[str, Any]] = None
        self.last_error = ""

    def set_snapshot(self, snapshot: Optional[Dict[str, Any]]) -> None:
        """Store an MQL5 payload for the no-native-MetaTrader5 mode."""
        if not isinstance(snapshot, dict):
            return
        data = dict(snapshot)
        raw_market = data.get("ohlcv") or data.get("market_data") or data.get("candles") or {}
        market: Dict[str, List[Dict[str, Any]]] = {}
        if isinstance(raw_market, dict):
            for timeframe, rows in raw_market.items():
                if isinstance(rows, list):
                    market[str(timeframe).upper()] = [dict(row) for row in rows if isinstance(row, dict)]
        for timeframe in TIMEFRAME_NAMES:
            rows = data.get(timeframe)
            if isinstance(rows, list) and timeframe not in market:
                market[timeframe] = [dict(row) for row in rows if isinstance(row, dict)]
        data["ohlcv"] = market
        data["symbol"] = str(data.get("symbol") or "").upper()
        self._snapshot = data

    def _snapshot_account(self) -> Dict[str, Any]:
        snapshot = self._snapshot or {}
        account = snapshot.get("account") if isinstance(snapshot.get("account"), dict) else {}
        return dict(account)

    def _snapshot_symbol_info(self) -> Dict[str, Any]:
        snapshot = self._snapshot or {}
        info = snapshot.get("symbol_info") if isinstance(snapshot.get("symbol_info"), dict) else {}
        return dict(info)

    def _snapshot_portfolio(self) -> Dict[str, Any]:
        account = self._snapshot_account()
        positions = self._snapshot.get("positions", []) if self._snapshot else []
        if not isinstance(positions, list):
            positions = []
        return {
            "ok": True,
            "login": account.get("login"),
            "server": account.get("server"),
            "currency": account.get("currency"),
            "balance": account.get("balance"),
            "equity": account.get("equity"),
            "free_margin": account.get("free_margin", account.get("margin_free")),
            "margin_level": account.get("margin_level"),
            "active_positions": positions,
            "open_positions": len(positions),
            "execution_mode": self.config.execution_mode(),
            "source": "mql5_payload",
        }

    def _snapshot_analysis(self, symbol: str, requested: Sequence[str]) -> Dict[str, Any]:
        snapshot = self._snapshot or {}
        market = snapshot.get("ohlcv") or {}
        if not isinstance(market, dict) or not market:
            return {"ok": False, "error": "MQL5 payload has no OHLCV market data.", "execution_mode": self.config.execution_mode()}
        symbol_info = self._snapshot_symbol_info()
        bid = float(snapshot.get("bid") or 0)
        ask = float(snapshot.get("ask") or 0)
        point = float(symbol_info.get("point") or 0)
        spread_points = snapshot.get("spread_points", snapshot.get("spread"))
        if spread_points is None and point > 0 and ask >= bid > 0:
            spread_points = round((ask - bid) / point, 2)
        digits = int(symbol_info.get("digits", snapshot.get("digits", 2)) or 2)
        timeframe_data: Dict[str, Any] = {}
        for timeframe in requested:
            key = str(timeframe).upper()
            rows = market.get(key)
            if not isinstance(rows, list) or len(rows) < 20:
                return {"ok": False, "error": f"MQL5 payload needs at least 20 candles for {symbol} {key}.", "execution_mode": self.config.execution_mode()}
            candles: List[Dict[str, float]] = []
            for row in rows:
                try:
                    candles.append({
                        "time": row.get("time", row.get("timestamp_unix", 0)),
                        "open": float(row["open"]),
                        "high": float(row["high"]),
                        "low": float(row["low"]),
                        "close": float(row["close"]),
                        "tick_volume": float(row.get("tick_volume", 0) or 0),
                    })
                except (KeyError, TypeError, ValueError):
                    continue
            if len(candles) < 20:
                return {"ok": False, "error": f"MQL5 payload has invalid candles for {key}.", "execution_mode": self.config.execution_mode()}
            closes = [item["close"] for item in candles]
            ema20 = ema(closes, 20)
            ema50 = ema(closes, 50)
            ema200 = ema(closes, 200)
            rsi14 = rsi(closes, 14)
            macd_data = macd(closes)
            bb = bollinger(closes, 20, 2.0)
            atr14 = atr(candles, 14)
            swings = swing_levels(candles, 20)
            regime = classify_regime(closes[-1], ema20, ema50, ema200, bb["bandwidth"])
            timeframe_data[key] = {
                "regime": regime,
                "close": closes[-1],
                "ema20": ema20,
                "ema50": ema50,
                "ema200": ema200,
                "rsi14": rsi14,
                "macd": macd_data,
                "bollinger": bb,
                "atr14": atr14,
                "swing_high": swings["high"],
                "swing_low": swings["low"],
                "last_closed_candle": candles[-1],
            }
        primary = timeframe_data.get("H4") or next(iter(timeframe_data.values()))
        return {
            "ok": True,
            "symbol": symbol,
            "digits": digits,
            "bid": bid,
            "ask": ask,
            "spread_points": spread_points,
            "timeframes": timeframe_data,
            "regime": primary.get("regime"),
            "last_closed_candle": primary.get("last_closed_candle"),
            "execution_mode": self.config.execution_mode(),
            "source": "mql5_payload",
        }

    def build_order_plan(
        self,
        symbol: str,
        action: str,
        entry_price: float,
        sl_price: float,
        tp_price: float,
        risk_percent: float = 1.0,
    ) -> Dict[str, Any]:
        """Validate a trade and calculate a risk-based lot from the MQL5 payload."""
        side = str(action or "").strip().upper()
        if side not in {"BUY", "SELL"}:
            return {"ok": False, "status": "BLOCKED_INVALID_ACTION", "error": "action must be BUY or SELL."}
        try:
            entry = float(entry_price)
            stop = float(sl_price)
            target = float(tp_price)
        except (TypeError, ValueError):
            return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "entry, SL, and TP must be numeric."}
        if entry <= 0 or stop <= 0 or target <= 0:
            return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "entry, SL, and TP must be positive."}
        if side == "BUY" and not (stop < entry < target):
            return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "BUY requires SL < entry < TP."}
        if side == "SELL" and not (target < entry < stop):
            return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "SELL requires TP < entry < SL."}
        snapshot = self._snapshot or {}
        info = self._snapshot_symbol_info()
        account = self._snapshot_account()
        positions = snapshot.get("positions", [])
        if isinstance(positions, list) and len(positions) >= self.config.max_open_trades:
            return {"ok": False, "status": "BLOCKED_MAX_POSITIONS", "error": f"Open positions ({len(positions)}) reached MT5_MAX_OPEN_TRADES={self.config.max_open_trades}."}
        point = float(info.get("point") or 0)
        spread = snapshot.get("spread_points", snapshot.get("spread"))
        if spread is None and point > 0:
            bid = float(snapshot.get("bid") or 0)
            ask = float(snapshot.get("ask") or 0)
            if bid > 0 and ask >= bid:
                spread = (ask - bid) / point
        if spread is not None and float(spread) > self.config.max_spread:
            return {"ok": False, "status": "BLOCKED_SPREAD", "error": f"Spread {float(spread):.2f} exceeds MT5_MAX_SPREAD={self.config.max_spread}.", "spread_points": float(spread)}
        risk_distance = abs(entry - stop)
        reward_distance = abs(target - entry)
        risk_reward = reward_distance / risk_distance if risk_distance > 0 else 0.0
        if risk_reward < 1.5:
            return {"ok": False, "status": "BLOCKED_RISK_REWARD", "error": f"Risk/reward {risk_reward:.2f} is below the hard minimum 1.5.", "risk_reward": risk_reward}
        balance = float(account.get("balance") or 0)
        tick_size = float(info.get("trade_tick_size") or info.get("tick_size") or 0)
        tick_value = float(info.get("trade_tick_value") or info.get("tick_value") or 0)
        if balance <= 0 or tick_size <= 0 or tick_value <= 0:
            return {
                "ok": False,
                "status": "BLOCKED_SIZING",
                "error": "Cannot size the order from MQL5 payload: account.balance, symbol_info.trade_tick_size, or trade_tick_value is missing.",
            }
        applied_risk = min(max(0.01, float(risk_percent or 1.0)), self.config.max_risk_pct)
        risk_amount = balance * applied_risk / 100.0
        loss_per_lot = (risk_distance / tick_size) * tick_value
        raw_lot = risk_amount / loss_per_lot if loss_per_lot > 0 else 0.0
        volume_min = float(info.get("volume_min") or 0.01)
        volume_max = float(info.get("volume_max") or 100.0)
        volume_step = float(info.get("volume_step") or 0.01)
        lot = math.floor((raw_lot / volume_step) + 1e-9) * volume_step
        lot = round(lot, 8)
        if lot < volume_min:
            return {"ok": False, "status": "BLOCKED_LOT_SIZE", "error": f"Risk-based lot {lot} is below volume_min {volume_min}.", "raw_lot": raw_lot}
        lot = min(lot, volume_max)
        return {
            "ok": True,
            "status": "PLANNED",
            "symbol": str(symbol).upper(),
            "action": side,
            "entry_price": entry,
            "stop_loss": stop,
            "take_profit": target,
            "lot_size": lot,
            "risk_percent": applied_risk,
            "risk_amount": risk_amount,
            "risk_reward": round(risk_reward, 2),
            "spread_points": float(spread) if spread is not None else None,
            "execution": "MQL5_CTRADE",
        }

    def ensure_connection(self) -> bool:
        with self._lock:
            if self.mt5 is None:
                self.last_error = (
                    "MetaTrader5 package is not installed or this is not Windows. "
                    "Install extensions/trading_agent/requirements-mt5.txt on the Windows machine that runs MT5."
                )
                return False
            try:
                terminal = self.mt5.terminal_info()
                account = self.mt5.account_info()
                if terminal is not None and account is not None:
                    return True
                initialized = self.mt5.initialize()
                if not initialized:
                    self.last_error = f"mt5.initialize() failed: {getattr(self.mt5, 'last_error', lambda: 'unknown')()}"
                    return False
                if self.config.login:
                    logged_in = self.mt5.login(
                        int(self.config.login),
                        password=self.config.password or None,
                        server=self.config.server or None,
                    )
                    if not logged_in:
                        self.last_error = f"mt5.login() failed: {getattr(self.mt5, 'last_error', lambda: 'unknown')()}"
                        return False
                if self.mt5.terminal_info() is None or self.mt5.account_info() is None:
                    self.last_error = "MT5 terminal/account is not available after initialize/login."
                    return False
                return True
            except Exception as exc:  # noqa: BLE001 - bridge must never crash the agent
                self.last_error = f"MT5 connection error: {exc}"
                return False

    def _symbol_info(self, symbol: str) -> Any:
        self.mt5.symbol_select(symbol, True)
        info = self.mt5.symbol_info(symbol)
        if info is None:
            raise RuntimeError(f"Symbol {symbol} is not available in Market Watch.")
        return info

    def _tick(self, symbol: str) -> Any:
        tick = self.mt5.symbol_info_tick(symbol)
        if tick is None:
            raise RuntimeError(f"No tick data for {symbol}.")
        return tick

    def _filling_mode(self, symbol_info: Any) -> int:
        flags = int(getattr(symbol_info, "filling_mode", 0) or 0)
        if flags & 1:
            return int(getattr(self.mt5, "ORDER_FILLING_FOK", 0))
        if flags & 2:
            return int(getattr(self.mt5, "ORDER_FILLING_IOC", 1))
        return int(getattr(self.mt5, "ORDER_FILLING_RETURN", 2))

    def _timeframe(self, name: str) -> Any:
        key = str(name or "").strip().upper()
        if key not in TIMEFRAME_NAMES:
            raise ValueError(f"Unsupported timeframe: {name}. Use one of {', '.join(TIMEFRAME_NAMES)}.")
        value = getattr(self.mt5, f"TIMEFRAME_{key}", None)
        if value is None:
            raise RuntimeError(f"MT5 timeframe constant TIMEFRAME_{key} is unavailable.")
        return value

    def _positions(self) -> List[Any]:
        positions = self.mt5.positions_get()
        if positions is None:
            return []
        return list(positions)

    def _account(self) -> Any:
        account = self.mt5.account_info()
        if account is None:
            raise RuntimeError("MT5 account_info() returned None.")
        return account

    def get_portfolio_state(self) -> Dict[str, Any]:
        if not self.ensure_connection():
            if self._snapshot:
                return self._snapshot_portfolio()
            return {"ok": False, "error": self.last_error, "execution_mode": self.config.execution_mode()}
        try:
            account = self._account()
            positions = []
            for position in self._positions():
                positions.append({
                    "ticket": getattr(position, "ticket", None),
                    "symbol": getattr(position, "symbol", ""),
                    "type": "BUY" if getattr(position, "type", None) == getattr(self.mt5, "POSITION_TYPE_BUY", 0) else "SELL",
                    "volume": getattr(position, "volume", None),
                    "open_price": getattr(position, "price_open", None),
                    "current_price": getattr(position, "price_current", None),
                    "sl": getattr(position, "sl", None),
                    "tp": getattr(position, "tp", None),
                    "profit": getattr(position, "profit", None),
                    "magic": getattr(position, "magic", None),
                })
            return {
                "ok": True,
                "login": getattr(account, "login", None),
                "server": getattr(account, "server", None),
                "currency": getattr(account, "currency", None),
                "balance": getattr(account, "balance", None),
                "equity": getattr(account, "equity", None),
                "free_margin": getattr(account, "margin_free", None),
                "margin_level": getattr(account, "margin_level", None),
                "active_positions": positions,
                "open_positions": len(positions),
                "execution_mode": self.config.execution_mode(),
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": f"Portfolio read failed: {exc}", "execution_mode": self.config.execution_mode()}

    def analyze_market_structure(self, symbol: str, timeframes: Optional[Sequence[str]] = None) -> Dict[str, Any]:
        requested = list(timeframes or ["H4", "H1", "M15"])
        if not symbol or not str(symbol).strip():
            return {"ok": False, "error": "symbol is required."}
        if not self.ensure_connection():
            if self._snapshot:
                return self._snapshot_analysis(str(symbol).strip().upper(), requested)
            return {"ok": False, "error": self.last_error, "execution_mode": self.config.execution_mode()}
        symbol = str(symbol).strip().upper()
        try:
            symbol_info = self._symbol_info(symbol)
            tick = self._tick(symbol)
            timeframe_data: Dict[str, Any] = {}
            for timeframe in requested:
                constant = self._timeframe(timeframe)
                rates = self.mt5.copy_rates_from_pos(symbol, constant, 1, 250)
                if rates is None or len(rates) < 50:
                    return {
                        "ok": False,
                        "error": f"Not enough closed candles for {symbol} {timeframe} (need at least 50, got {0 if rates is None else len(rates)}).",
                    }
                candles = []
                for row in rates:
                    candles.append({
                        "time": json_safe(row["time"]),
                        "open": float(row["open"]),
                        "high": float(row["high"]),
                        "low": float(row["low"]),
                        "close": float(row["close"]),
                        "tick_volume": float(row.get("tick_volume", 0)) if hasattr(row, "get") else float(row["tick_volume"]),
                    })
                closes = pd.Series([item["close"] for item in candles], dtype="float64").tolist() if pd is not None else [item["close"] for item in candles]
                ema20 = ema(closes, 20)
                ema50 = ema(closes, 50)
                ema200 = ema(closes, 200)
                rsi14 = rsi(closes, 14)
                macd_data = macd(closes)
                bb = bollinger(closes, 20, 2.0)
                atr14 = atr(candles, 14)
                swings = swing_levels(candles, 20)
                regime = classify_regime(closes[-1], ema20, ema50, ema200, bb["bandwidth"])
                timeframe_data[timeframe] = {
                    "regime": regime,
                    "close": closes[-1],
                    "ema20": ema20,
                    "ema50": ema50,
                    "ema200": ema200,
                    "rsi14": rsi14,
                    "macd": macd_data,
                    "bollinger": bb,
                    "atr14": atr14,
                    "swing_high": swings["high"],
                    "swing_low": swings["low"],
                    "last_closed_candle": candles[-1],
                }
            point = float(getattr(symbol_info, "point", 0) or 0)
            bid = float(getattr(tick, "bid", 0) or 0)
            ask = float(getattr(tick, "ask", 0) or 0)
            spread_points = round((ask - bid) / point, 2) if point > 0 and ask >= bid else None
            primary = timeframe_data.get("H4") or next(iter(timeframe_data.values()))
            return {
                "ok": True,
                "symbol": symbol,
                "digits": int(getattr(symbol_info, "digits", 2) or 2),
                "bid": bid,
                "ask": ask,
                "spread_points": spread_points,
                "timeframes": timeframe_data,
                "regime": primary.get("regime"),
                "last_closed_candle": primary.get("last_closed_candle"),
                "execution_mode": self.config.execution_mode(),
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": f"Market analysis failed: {exc}", "execution_mode": self.config.execution_mode()}

    def execute_managed_order(
        self,
        symbol: str,
        action: str,
        sl_price: float,
        tp_price: float,
        risk_percent: float = 1.0,
        rationale: str = "",
    ) -> Dict[str, Any]:
        if not self.config.allow_live:
            return {
                "ok": False,
                "status": "BLOCKED_READ_ONLY_MODE",
                "error": "Live execution is disabled. Present the trade plan as analysis, or enable live execution explicitly.",
                "execution_mode": self.config.execution_mode(),
            }
        if not self.ensure_connection():
            if self._snapshot:
                snapshot = self._snapshot or {}
                side_hint = str(action or "").strip().upper()
                entry_hint = float(snapshot.get("ask" if side_hint == "BUY" else "bid") or 0)
                plan = self.build_order_plan(symbol, action, entry_hint, sl_price, tp_price, risk_percent)
                if plan.get("ok"):
                    plan["ok"] = False
                    plan["status"] = "DELEGATED_TO_MQL5"
                    plan["error"] = "Native MetaTrader5 is unavailable; execute this plan through MQL5 CTrade."
                    plan["execution_mode"] = self.config.execution_mode()
                    return plan
            return {"ok": False, "status": "BLOCKED_CONNECTION", "error": self.last_error}
        symbol = str(symbol or "").strip().upper()
        side = str(action or "").strip().upper()
        if side not in {"BUY", "SELL"}:
            return {"ok": False, "status": "BLOCKED_INVALID_ACTION", "error": "action must be BUY or SELL."}
        try:
            symbol_info = self._symbol_info(symbol)
            tick = self._tick(symbol)
            positions = self._positions()
            if len(positions) >= self.config.max_open_trades:
                return {
                    "ok": False,
                    "status": "BLOCKED_MAX_POSITIONS",
                    "error": f"Open positions ({len(positions)}) reached MT5_MAX_OPEN_TRADES={self.config.max_open_trades}.",
                }
            point = float(getattr(symbol_info, "point", 0) or 0)
            bid = float(getattr(tick, "bid", 0) or 0)
            ask = float(getattr(tick, "ask", 0) or 0)
            spread_points = (ask - bid) / point if point > 0 else None
            if spread_points is not None and spread_points > self.config.max_spread:
                return {
                    "ok": False,
                    "status": "BLOCKED_SPREAD",
                    "error": f"Spread {spread_points:.2f} points exceeds MT5_MAX_SPREAD={self.config.max_spread}.",
                    "spread_points": spread_points,
                }
            entry = ask if side == "BUY" else bid
            try:
                sl_price = float(sl_price)
                tp_price = float(tp_price)
            except (TypeError, ValueError):
                return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "sl_price and tp_price must be numbers."}
            if entry <= 0 or sl_price <= 0 or tp_price <= 0:
                return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "entry, SL, and TP must be positive."}
            if side == "BUY" and not (sl_price < entry < tp_price):
                return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "BUY requires SL < entry < TP."}
            if side == "SELL" and not (tp_price < entry < sl_price):
                return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "SELL requires TP < entry < SL."}
            risk_distance = abs(entry - sl_price)
            reward_distance = abs(tp_price - entry)
            risk_reward = reward_distance / risk_distance if risk_distance > 0 else 0.0
            if risk_reward < 1.5:
                return {
                    "ok": False,
                    "status": "BLOCKED_RISK_REWARD",
                    "error": f"Risk/reward {risk_reward:.2f} is below the hard minimum 1.5.",
                    "risk_reward": risk_reward,
                }
            requested_risk = max(0.01, float(risk_percent or 1.0))
            applied_risk = min(requested_risk, self.config.max_risk_pct)
            account = self._account()
            balance = float(getattr(account, "balance", 0) or 0)
            tick_size = float(getattr(symbol_info, "trade_tick_size", 0) or 0)
            tick_value = float(
                getattr(symbol_info, "trade_tick_value", 0)
                or getattr(symbol_info, "trade_tick_value_loss", 0)
                or 0
            )
            if balance <= 0 or tick_size <= 0 or tick_value <= 0:
                return {
                    "ok": False,
                    "status": "BLOCKED_SIZING",
                    "error": "Cannot size the order: balance, trade_tick_size, or trade_tick_value is zero.",
                }
            risk_amount = balance * applied_risk / 100.0
            loss_per_lot = (risk_distance / tick_size) * tick_value
            raw_lot = risk_amount / loss_per_lot if loss_per_lot > 0 else 0.0
            volume_min = float(getattr(symbol_info, "volume_min", 0.01) or 0.01)
            volume_max = float(getattr(symbol_info, "volume_max", 100.0) or 100.0)
            volume_step = float(getattr(symbol_info, "volume_step", 0.01) or 0.01)
            lot = math.floor((raw_lot / volume_step) + 1e-9) * volume_step
            lot = round(lot, 8)
            if lot < volume_min:
                return {
                    "ok": False,
                    "status": "BLOCKED_LOT_SIZE",
                    "error": f"Risk-based lot {lot} is below volume_min {volume_min}; refusing to exceed the risk limit.",
                    "risk_percent": applied_risk,
                    "raw_lot": raw_lot,
                }
            lot = min(lot, volume_max)
            order_type = getattr(self.mt5, "ORDER_TYPE_BUY" if side == "BUY" else "ORDER_TYPE_SELL")
            request = {
                "action": getattr(self.mt5, "TRADE_ACTION_DEAL"),
                "symbol": symbol,
                "volume": lot,
                "type": order_type,
                "price": entry,
                "sl": sl_price,
                "tp": tp_price,
                "deviation": self.config.deviation,
                "magic": self.config.magic,
                "comment": (rationale or "Exelyn managed order")[:31],
                "type_time": getattr(self.mt5, "ORDER_TIME_GTC", 0),
                "type_filling": self._filling_mode(symbol_info),
            }
            result = self.mt5.order_send(request)
            retcode = getattr(result, "retcode", None) if result is not None else None
            done_code = int(getattr(self.mt5, "TRADE_RETCODE_DONE", 10009))
            if result is None or retcode != done_code:
                return {
                    "ok": False,
                    "status": "ORDER_REJECTED",
                    "error": f"order_send failed: {getattr(result, 'comment', 'no result') if result is not None else 'None'}",
                    "retcode": retcode,
                    "request": json_safe(request),
                }
            return {
                "ok": True,
                "status": "EXECUTED",
                "symbol": symbol,
                "action": side,
                "entry_price": entry,
                "sl": sl_price,
                "tp": tp_price,
                "volume": lot,
                "risk_percent": applied_risk,
                "risk_amount": risk_amount,
                "risk_reward": risk_reward,
                "spread_points": spread_points,
                "retcode": retcode,
                "order": getattr(result, "order", None),
                "deal": getattr(result, "deal", None),
                "comment": getattr(result, "comment", ""),
                "request": json_safe(request),
                "execution_mode": self.config.execution_mode(),
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "status": "EXECUTION_ERROR", "error": f"Managed order failed: {exc}"}

    def manage_open_position(self, ticket: int, action: str, new_sl: float = 0.0, new_tp: float = 0.0) -> Dict[str, Any]:
        if not self.config.allow_live:
            return {
                "ok": False,
                "status": "BLOCKED_READ_ONLY_MODE",
                "error": "Live execution is disabled; position management is read-only.",
                "execution_mode": self.config.execution_mode(),
            }
        if not self.ensure_connection():
            return {"ok": False, "status": "BLOCKED_CONNECTION", "error": self.last_error}
        try:
            ticket = int(ticket)
            positions = [item for item in self._positions() if int(getattr(item, "ticket", 0)) == ticket]
            if not positions:
                return {"ok": False, "status": "NOT_FOUND", "error": f"Position ticket {ticket} was not found."}
            position = positions[0]
            symbol = str(getattr(position, "symbol", "")).upper()
            symbol_info = self._symbol_info(symbol)
            tick = self._tick(symbol)
            side = str(action or "").strip().upper()
            if side == "CLOSE":
                is_buy = getattr(position, "type", None) == getattr(self.mt5, "POSITION_TYPE_BUY", 0)
                close_type = getattr(self.mt5, "ORDER_TYPE_SELL" if is_buy else "ORDER_TYPE_BUY")
                price = float(getattr(tick, "bid" if is_buy else "ask", 0) or 0)
                request = {
                    "action": getattr(self.mt5, "TRADE_ACTION_DEAL"),
                    "symbol": symbol,
                    "volume": float(getattr(position, "volume", 0) or 0),
                    "type": close_type,
                    "position": ticket,
                    "price": price,
                    "deviation": self.config.deviation,
                    "magic": self.config.magic,
                    "comment": "Exelyn close",
                    "type_time": getattr(self.mt5, "ORDER_TIME_GTC", 0),
                    "type_filling": self._filling_mode(symbol_info),
                }
            elif side in {"MODIFY", "MODIFY_SLTP"}:
                sl_value = float(new_sl or 0)
                tp_value = float(new_tp or 0)
                if sl_value <= 0 and tp_value <= 0:
                    return {"ok": False, "status": "BLOCKED_INVALID_PRICES", "error": "new_sl or new_tp is required for MODIFY."}
                request = {
                    "action": getattr(self.mt5, "TRADE_ACTION_SLTP"),
                    "symbol": symbol,
                    "position": ticket,
                    "sl": sl_value,
                    "tp": tp_value,
                    "magic": self.config.magic,
                    "comment": "Exelyn modify",
                }
            else:
                return {"ok": False, "status": "BLOCKED_INVALID_ACTION", "error": "action must be CLOSE or MODIFY."}
            result = self.mt5.order_send(request)
            retcode = getattr(result, "retcode", None) if result is not None else None
            done_code = int(getattr(self.mt5, "TRADE_RETCODE_DONE", 10009))
            if result is None or retcode != done_code:
                return {
                    "ok": False,
                    "status": "ORDER_REJECTED",
                    "error": f"order_send failed: {getattr(result, 'comment', 'no result') if result is not None else 'None'}",
                    "retcode": retcode,
                    "request": json_safe(request),
                }
            return {
                "ok": True,
                "status": "EXECUTED",
                "ticket": ticket,
                "action": side,
                "retcode": retcode,
                "order": getattr(result, "order", None),
                "deal": getattr(result, "deal", None),
                "request": json_safe(request),
                "execution_mode": self.config.execution_mode(),
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "status": "EXECUTION_ERROR", "error": f"Position management failed: {exc}"}

    def shutdown(self) -> None:
        """Release the MT5 terminal connection without touching open positions."""
        with self._lock:
            if self.mt5 is not None:
                try:
                    self.mt5.shutdown()
                except Exception:
                    pass
            self.last_error = ""

    def health(self) -> Dict[str, Any]:
        native = self.ensure_connection()
        terminal = None
        account = None
        if native:
            try:
                terminal = json_safe(self.mt5.terminal_info())
                account = json_safe(self.mt5.account_info())
            except Exception as exc:  # noqa: BLE001
                self.last_error = f"Health read failed: {exc}"
                native = False
        connected = native or bool(self._snapshot)
        return {
            "ok": connected,
            "agent": True,
            "mt5_available": self.mt5 is not None,
            "connected": connected,
            "source": "native_mt5" if native else ("mql5_payload" if self._snapshot else "none"),
            "execution_mode": self.config.execution_mode(),
            "terminal": terminal,
            "account": account or (self._snapshot_account() if self._snapshot else None),
            "error": self.last_error if not connected else "",
        }


def _load_payload(raw: Optional[str]) -> Dict[str, Any]:
    if not raw:
        return {}
    value = json.loads(raw)
    if not isinstance(value, dict):
        raise ValueError("--payload must be a JSON object.")
    return value


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Exelyn MT5 production bridge")
    parser.add_argument("command", choices=["health", "portfolio", "analyze", "execute", "manage"])
    parser.add_argument("--json", action="store_true", help="Emit JSON (always enabled for agent use).")
    parser.add_argument("--payload", default="", help="JSON object with command arguments.")
    args = parser.parse_args(argv)
    try:
        payload = _load_payload(args.payload)
    except (ValueError, json.JSONDecodeError) as exc:
        print(json.dumps({"ok": False, "error": f"Invalid payload: {exc}"}))
        return 2
    bridge = MT5ProductionBridge()
    if args.command == "health":
        result = bridge.health()
    elif args.command == "portfolio":
        result = bridge.get_portfolio_state()
    elif args.command == "analyze":
        result = bridge.analyze_market_structure(payload.get("symbol", ""), payload.get("timeframes"))
    elif args.command == "execute":
        result = bridge.execute_managed_order(
            payload.get("symbol", ""),
            payload.get("action", ""),
            payload.get("sl_price", 0),
            payload.get("tp_price", 0),
            payload.get("risk_percent", 1.0),
            payload.get("rationale", ""),
        )
    else:
        result = bridge.manage_open_position(
            payload.get("ticket", 0),
            payload.get("action", ""),
            payload.get("new_sl", 0),
            payload.get("new_tp", 0),
        )
    print(json.dumps(json_safe(result), ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
