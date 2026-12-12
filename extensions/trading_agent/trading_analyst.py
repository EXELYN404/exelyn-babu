"""Deterministic multi-timeframe analyst used by the local FastAPI panel.

The analyst is intentionally rule-based: it follows the SKILL.md workflow and
never depends on an LLM being online. An agent can still explain or refine the
result, but the hard risk checks remain in MT5ProductionBridge.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence

try:
    from .mt5_bridge import MT5ProductionBridge
except ImportError:  # direct script execution
    from mt5_bridge import MT5ProductionBridge


class TradingAnalyst:
    def __init__(self, bridge: Optional[MT5ProductionBridge] = None) -> None:
        self.bridge = bridge or MT5ProductionBridge()

    @staticmethod
    def _round(value: Optional[float], digits: int = 5) -> Optional[float]:
        if value is None:
            return None
        return round(float(value), digits)

    @staticmethod
    def _bull_bear(h4: Dict[str, Any], h1: Dict[str, Any], m15: Dict[str, Any]) -> tuple[List[str], List[str]]:
        bull: List[str] = []
        bear: List[str] = []
        for label, frame in (("H4", h4), ("H1", h1), ("M15", m15)):
            ema20 = frame.get("ema20")
            ema50 = frame.get("ema50")
            ema200 = frame.get("ema200")
            close = frame.get("close")
            macd = frame.get("macd") or {}
            rsi = frame.get("rsi14")
            if ema20 is not None and ema50 is not None and ema200 is not None:
                if ema20 > ema50 > ema200:
                    bull.append(f"{label}: EMA20 > EMA50 > EMA200 (bullish alignment)")
                elif ema20 < ema50 < ema200:
                    bear.append(f"{label}: EMA20 < EMA50 < EMA200 (bearish alignment)")
                else:
                    bear.append(f"{label}: EMA alignment is mixed, no clean trend")
            if close is not None and ema20 is not None:
                if close > ema20:
                    bull.append(f"{label}: close is above EMA20")
                else:
                    bear.append(f"{label}: close is below EMA20")
            if macd.get("histogram") is not None:
                if macd["histogram"] > 0:
                    bull.append(f"{label}: MACD histogram is positive")
                else:
                    bear.append(f"{label}: MACD histogram is negative")
            if rsi is not None:
                if rsi >= 55:
                    bull.append(f"{label}: RSI14 {rsi:.1f} shows momentum")
                elif rsi <= 45:
                    bear.append(f"{label}: RSI14 {rsi:.1f} shows weakness")
        return bull, bear

    def analyze(self, symbol: str, timeframes: Optional[Sequence[str]] = None, auto_execute: bool = False, risk_percent: float = 1.0) -> Dict[str, Any]:
        frames = list(timeframes or ["H4", "H1", "M15"])
        portfolio = self.bridge.get_portfolio_state()
        if not portfolio.get("ok"):
            return {"ok": False, "error": portfolio.get("error", "Portfolio unavailable."), "portfolio": portfolio}
        market = self.bridge.analyze_market_structure(symbol, frames)
        if not market.get("ok"):
            return {"ok": False, "error": market.get("error", "Market analysis unavailable."), "market": market}
        data = market.get("timeframes") or {}
        h4 = data.get("H4") or next(iter(data.values()), {})
        h1 = data.get("H1") or h4
        m15 = data.get("M15") or h1
        bull, bear = self._bull_bear(h4, h1, m15)
        h4_regime = str(h4.get("regime", "RANGING"))
        h1_regime = str(h1.get("regime", "RANGING"))
        bullish_h4 = "BULL" in h4_regime
        bearish_h4 = "BEAR" in h4_regime
        bullish_h1 = "BULL" in h1_regime
        bearish_h1 = "BEAR" in h1_regime
        conflict = (bullish_h4 and bearish_h1) or (bearish_h4 and bullish_h1)
        compression = "COMPRESSION" in h4_regime or "COMPRESSION" in h1_regime
        bid = float(market.get("bid") or 0)
        ask = float(market.get("ask") or 0)
        atr14 = float(h4.get("atr14") or h1.get("atr14") or 0)
        swing_low = float(h4.get("swing_low") or h1.get("swing_low") or 0)
        swing_high = float(h4.get("swing_high") or h1.get("swing_high") or 0)
        digits = int(market.get("digits") or 5)
        spread = market.get("spread_points")

        decision = "HOLD"
        confidence = 35
        entry = None
        stop_loss = None
        take_profit = None
        risk_reward = None
        invalidation = None
        if not conflict and not compression and atr14 > 0:
            if bullish_h4 and (bullish_h1 or h4_regime == "BULLISH_PULLBACK"):
                decision = "BUY"
                entry = ask
                invalidation = swing_low if swing_low > 0 else entry - 1.5 * atr14
                stop_loss = min(invalidation - 0.25 * atr14, entry - 1.5 * atr14)
                risk = entry - stop_loss
                take_profit = entry + max(risk * 2.0, atr14 * 3.0)
                confidence = min(92, 60 + (len(bull) - len(bear)) * 3 + (8 if h4_regime == "STRONG_BULLISH" else 0))
            elif bearish_h4 and (bearish_h1 or h4_regime == "BEARISH_PULLBACK"):
                decision = "SELL"
                entry = bid
                invalidation = swing_high if swing_high > 0 else entry + 1.5 * atr14
                stop_loss = max(invalidation + 0.25 * atr14, entry + 1.5 * atr14)
                risk = stop_loss - entry
                take_profit = entry - max(risk * 2.0, atr14 * 3.0)
                confidence = min(92, 60 + (len(bear) - len(bull)) * 3 + (8 if h4_regime == "STRONG_BEARISH" else 0))
        if decision != "HOLD" and entry and stop_loss and take_profit:
            risk = abs(entry - stop_loss)
            reward = abs(take_profit - entry)
            risk_reward = reward / risk if risk > 0 else 0
            if risk_reward < 2.0:
                decision = "HOLD"
                confidence = min(confidence, 45)
        entry = self._round(entry, digits)
        stop_loss = self._round(stop_loss, digits)
        take_profit = self._round(take_profit, digits)
        invalidation = self._round(invalidation, digits)
        risk_reward = round(risk_reward, 2) if risk_reward is not None else None
        if decision == "HOLD":
            confidence = min(confidence, 50)
        mode = portfolio.get("execution_mode", "ANALYSIS_ONLY_READ_ONLY")
        summary_lines = [
            f"Status Mode: {mode}",
            f"Rezim Pasar: H4={h4_regime} | H1={h1_regime} | M15={m15.get('regime', 'UNKNOWN')}",
            f"Argumen Bull: {'; '.join(bull[:5]) or 'tidak ada konfluensi bullish'}",
            f"Argumen Bear: {'; '.join(bear[:5]) or 'tidak ada konfluensi bearish'}",
            f"Keputusan: {decision}",
            f"Zona Entry: {entry if entry is not None else 'n/a'}",
            f"Stop Loss: {stop_loss if stop_loss is not None else 'n/a'}",
            f"Take Profit: {take_profit if take_profit is not None else 'n/a'}",
            f"Rasio R:R: {risk_reward if risk_reward is not None else 'n/a'}",
            f"Konfluensi Utama: H4 {h4_regime}, H1 {h1_regime}, spread={spread if spread is not None else 'n/a'} poin, ATR14={round(atr14, digits) if atr14 else 'n/a'}",
            f"Invalidation: {invalidation if invalidation is not None else 'n/a'}",
        ]
        result: Dict[str, Any] = {
            "ok": True,
            "symbol": str(symbol).upper(),
            "decision": decision,
            "confidence": int(confidence),
            "entry_price": entry,
            "stop_loss": stop_loss,
            "take_profit": take_profit,
            "risk_reward": risk_reward,
            "summary": "\n".join(summary_lines),
            "mode": mode,
            "regime": {"H4": h4_regime, "H1": h1_regime, "M15": m15.get("regime", "UNKNOWN")},
            "bull_case": bull[:8],
            "bear_case": bear[:8],
            "invalidation": invalidation,
            "spread_points": spread,
            "timeframes": {key: {"regime": value.get("regime"), "close": value.get("close"), "ema20": value.get("ema20"), "ema50": value.get("ema50"), "ema200": value.get("ema200"), "rsi14": value.get("rsi14"), "atr14": value.get("atr14")} for key, value in data.items()},
            "portfolio": portfolio,
            "market": market,
        }
        if auto_execute and decision in {"BUY", "SELL"}:
            if mode != "LIVE_EXECUTION":
                result["execution"] = {
                    "ok": False,
                    "status": "BLOCKED_READ_ONLY_MODE",
                    "error": "auto_execute requested while live execution is disabled.",
                }
            else:
                result["execution"] = self.bridge.execute_managed_order(
                    result["symbol"],
                    decision,
                    stop_loss or 0,
                    take_profit or 0,
                    min(max(float(risk_percent or 1.0), 0.01), self.bridge.config.max_risk_pct),
                    "Exelyn panel analysis: " + "; ".join(bull[:3]),
                )
        elif auto_execute:
            result["execution"] = {"ok": False, "status": "NO_TRADE", "error": "Decision is HOLD; nothing was executed."}
        return result


if __name__ == "__main__":  # pragma: no cover - convenience smoke test
    import json
    import sys

    symbol = sys.argv[1] if len(sys.argv) > 1 else "XAUUSD"
    print(json.dumps(TradingAnalyst().analyze(symbol), ensure_ascii=False, indent=2))
