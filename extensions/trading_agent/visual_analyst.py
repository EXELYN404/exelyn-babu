"""Multimodal chart analyst for the local MT5 bridge.

The quantitative analyst remains the source of truth for risk.  A configured
vision model can add Price Action / SMC drawings and refine levels, but every
drawing and execution is validated against the same hard guardrails.
"""

from __future__ import annotations

import base64
import bisect
import json
import math
import os
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

try:
    from .mt5_bridge import MT5ProductionBridge
    from .trading_analyst import TradingAnalyst
except ImportError:  # direct script execution
    from mt5_bridge import MT5ProductionBridge
    from trading_analyst import TradingAnalyst

MAX_IMAGE_BYTES = 12 * 1024 * 1024
MAX_VISIBLE_BARS = 500
MAX_DRAWINGS = 80
ALLOWED_COLORS = {"BULLISH", "BEARISH", "FVG"}
ALLOWED_STYLES = {"SOLID", "DASHED"}


def _finite(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _text(value: Any, limit: int = 80) -> str:
    return str(value or "").strip()[:limit]


def _timestamp(value: Any) -> Optional[int]:
    if isinstance(value, (int, float)):
        number = float(value)
        return int(number) if math.isfinite(number) else None
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return int(float(text))
    except ValueError:
        pass
    try:
        from datetime import datetime

        return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp())
    except ValueError:
        return None


class VisionConfig:
    def __init__(self) -> None:
        self.base_url = (
            os.getenv("MT5_VISION_BASE_URL")
            or os.getenv("EXELYN_VISION_BASE_URL")
            or os.getenv("OPENAI_BASE_URL")
            or os.getenv("LLM_PROXY_BASE_URL")
            or ""
        ).strip()
        self.api_key = (
            os.getenv("MT5_VISION_API_KEY")
            or os.getenv("EXELYN_VISION_API_KEY")
            or os.getenv("OPENAI_API_KEY")
            or os.getenv("LLM_PROXY_KEY")
            or os.getenv("HF_TOKEN")
            or ""
        ).strip()
        self.model = (
            os.getenv("MT5_VISION_MODEL")
            or os.getenv("EXELYN_VISION_MODEL")
            or os.getenv("LLM_MODEL")
            or "gpt-4o-mini"
        ).strip()
        self.timeout = max(5, int(os.getenv("MT5_VISION_TIMEOUT", "45")))
        self.enabled = bool(self.base_url) and os.getenv("MT5_VISION_DISABLED", "").lower() not in {"1", "true", "yes"}

    def endpoint(self) -> str:
        url = self.base_url.rstrip("/")
        if url.endswith("/chat/completions"):
            return url
        return url + "/chat/completions"


class VisionLLMClient:
    def __init__(self, config: Optional[VisionConfig] = None) -> None:
        self.config = config or VisionConfig()

    def analyze_chart(self, image_data_url: str, prompt: str) -> Dict[str, Any]:
        if not self.config.enabled:
            return {"ok": False, "error": "Vision LLM is not configured."}
        payload = {
            "model": self.config.model,
            "temperature": 0.1,
            "messages": [
                {"role": "system", "content": "Return only valid JSON. Never wrap it in markdown."},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": image_data_url}},
                    ],
                },
            ],
        }
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self.config.api_key:
            headers["Authorization"] = f"Bearer {self.config.api_key}"
        request = urllib.request.Request(
            self.config.endpoint(),
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.config.timeout) as response:
                body = json.loads(response.read().decode("utf-8"))
            content = body["choices"][0]["message"]["content"]
            if isinstance(content, list):
                content = "".join(str(part.get("text", "")) for part in content if isinstance(part, dict))
            parsed = _parse_json_object(content)
            return {"ok": True, "data": parsed, "raw": content, "model": self.config.model}
        except Exception as exc:  # noqa: BLE001 - vision is optional; fallback must survive
            return {"ok": False, "error": f"Vision request failed: {exc}", "model": self.config.model}


def _parse_json_object(content: Any) -> Dict[str, Any]:
    text = str(content or "").strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:].strip()
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("Vision response did not contain a JSON object.")
    value = json.loads(text[start : end + 1])
    if not isinstance(value, dict):
        raise ValueError("Vision response JSON must be an object.")
    return value


def _normalise_visible_bars(items: Optional[Sequence[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for index, item in enumerate(items or []):
        if not isinstance(item, dict):
            continue
        stamp = _timestamp(item.get("timestamp_unix") if "timestamp_unix" in item else item.get("time", item.get("timestamp")))
        high = _finite(item.get("high"))
        low = _finite(item.get("low"))
        if stamp is None or high is None or low is None:
            continue
        rows.append({
            "bar_index": int(_finite(item.get("bar_index", index)) or index),
            "timestamp_unix": stamp,
            "high": high,
            "low": low,
        })
    rows.sort(key=lambda row: (row["timestamp_unix"], row["bar_index"]))
    deduped: List[Dict[str, Any]] = []
    seen = set()
    for row in rows:
        key = (row["bar_index"], row["timestamp_unix"])
        if key not in seen:
            seen.add(key)
            deduped.append(row)
    return deduped[-MAX_VISIBLE_BARS:]


def _bar_interval(visible: Sequence[Dict[str, Any]]) -> int:
    if len(visible) < 2:
        return 3600
    differences = [b["timestamp_unix"] - a["timestamp_unix"] for a, b in zip(visible, visible[1:]) if b["timestamp_unix"] > a["timestamp_unix"]]
    return max(60, min(differences)) if differences else 3600


def _time_value(value: Any, visible: Sequence[Dict[str, Any]]) -> Optional[int]:
    number = _finite(value)
    if number is None:
        return None
    if visible and 0 <= number <= 100000 and number == int(number):
        index = int(number)
        for row in visible:
            if row["bar_index"] == index:
                return row["timestamp_unix"]
        if 0 <= index < len(visible):
            return visible[index]["timestamp_unix"]
    return int(number)


def _snap_time(value: Any, visible: Sequence[Dict[str, Any]], fallback: int) -> int:
    stamp = _time_value(value, visible)
    if stamp is None:
        return fallback
    if not visible:
        return stamp
    times = [row["timestamp_unix"] for row in visible]
    position = bisect.bisect_left(times, stamp)
    candidates = []
    if position < len(times):
        candidates.append(times[position])
    if position > 0:
        candidates.append(times[position - 1])
    return min(candidates, key=lambda item: abs(item - stamp)) if candidates else fallback


def _price(value: Any) -> Optional[float]:
    number = _finite(value)
    return number if number is not None and number > 0 else None


def _normalise_drawings(raw: Any, visible: Sequence[Dict[str, Any]], fallback_start: int, fallback_end: int) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    drawings: List[Dict[str, Any]] = []
    for item in raw[:MAX_DRAWINGS * 2]:
        if not isinstance(item, dict):
            continue
        kind = _text(item.get("type")).upper()
        label = _text(item.get("label"), 60)
        if kind == "ZONE":
            top = _price(item.get("price_top"))
            bottom = _price(item.get("price_bottom"))
            start = _snap_time(item.get("time_start"), visible, fallback_start)
            end = _snap_time(item.get("time_end"), visible, fallback_end)
            if top is None or bottom is None or top == bottom:
                continue
            if end <= start:
                end = start + _bar_interval(visible)
            color = _text(item.get("color_type")).upper()
            drawings.append({
                "type": "ZONE",
                "label": label or "Zone",
                "time_start": start,
                "time_end": end,
                "price_top": max(top, bottom),
                "price_bottom": min(top, bottom),
                "color_type": color if color in ALLOWED_COLORS else "BULLISH",
            })
        elif kind == "TRENDLINE":
            price1 = _price(item.get("price1"))
            price2 = _price(item.get("price2"))
            time1 = _snap_time(item.get("time1"), visible, fallback_start)
            time2 = _snap_time(item.get("time2"), visible, fallback_end)
            if price1 is None or price2 is None or time1 == time2:
                continue
            if time2 < time1:
                time1, time2, price1, price2 = time2, time1, price2, price1
            style = _text(item.get("style")).upper()
            drawings.append({
                "type": "TRENDLINE",
                "label": label or "Trendline",
                "time1": time1,
                "price1": price1,
                "time2": time2,
                "price2": price2,
                "style": style if style in ALLOWED_STYLES else "SOLID",
            })
        elif kind == "HLINE":
            price = _price(item.get("price"))
            if price is None:
                continue
            color = _text(item.get("color_type")).upper()
            drawings.append({
                "type": "HLINE",
                "label": label or "Key Level",
                "price": price,
                "color_type": color if color in ALLOWED_COLORS else "BULLISH",
            })
        elif kind == "FIBO":
            start_price = _price(item.get("price_swing_start"))
            end_price = _price(item.get("price_swing_end"))
            start = _snap_time(item.get("time_swing_start"), visible, fallback_start)
            end = _snap_time(item.get("time_swing_end"), visible, fallback_end)
            if start_price is None or end_price is None or start_price == end_price or start == end:
                continue
            drawings.append({
                "type": "FIBO",
                "label": label or "Fibonacci Retracement",
                "time_swing_start": start,
                "price_swing_start": start_price,
                "time_swing_end": end,
                "price_swing_end": end_price,
            })
        elif kind == "TRADE_PROJECTION":
            entry = _price(item.get("entry"))
            stop = _price(item.get("sl"))
            target = _price(item.get("tp"))
            start = _snap_time(item.get("time_start"), visible, fallback_start)
            end = _snap_time(item.get("time_end"), visible, fallback_end)
            if entry is None or stop is None or target is None:
                continue
            if not ((stop < entry < target) or (target < entry < stop)):
                continue
            if end <= start:
                end = start + _bar_interval(visible)
            drawings.append({
                "type": "TRADE_PROJECTION",
                "label": label or "Trade Projection",
                "time_start": start,
                "time_end": end,
                "entry": entry,
                "sl": stop,
                "tp": target,
            })
    return drawings[:MAX_DRAWINGS]


class VisualTradingAnalyst:
    def __init__(
        self,
        bridge: Optional[MT5ProductionBridge] = None,
        analyst: Optional[TradingAnalyst] = None,
        vision: Optional[VisionLLMClient] = None,
    ) -> None:
        self.bridge = bridge or MT5ProductionBridge()
        self.analyst = analyst or TradingAnalyst(self.bridge)
        self.vision = vision or VisionLLMClient()

    def _image_data_url(self, image_base64: Optional[str], image_path: Optional[str]) -> str:
        if image_base64:
            value = str(image_base64).strip()
            if value.startswith("data:image/"):
                return value
            try:
                raw = base64.b64decode(value, validate=True)
            except Exception as exc:  # noqa: BLE001
                raise ValueError(f"image_base64 is not valid base64: {exc}") from exc
        elif image_path:
            path = Path(image_path).expanduser().resolve()
            if path.suffix.lower() not in {".png", ".jpg", ".jpeg"}:
                raise ValueError("image_path must point to a PNG/JPG chart screenshot.")
            if not path.is_file():
                raise ValueError(f"image_path does not exist: {path}")
            if path.stat().st_size > MAX_IMAGE_BYTES:
                raise ValueError("Chart image exceeds the 12 MB limit.")
            raw = path.read_bytes()
        else:
            raise ValueError("image_base64 or image_path is required.")
        if not raw:
            raise ValueError("Chart image is empty.")
        if len(raw) > MAX_IMAGE_BYTES:
            raise ValueError("Chart image exceeds the 12 MB limit.")
        mime = "image/png" if raw.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg"
        return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"

    def _vision_prompt(self, base: Dict[str, Any], visible: Sequence[Dict[str, Any]], timeframe: str) -> str:
        compact = {
            "symbol": base.get("symbol"),
            "timeframe": timeframe,
            "decision": base.get("decision"),
            "confidence": base.get("confidence"),
            "entry_price": base.get("entry_price"),
            "stop_loss": base.get("stop_loss"),
            "take_profit": base.get("take_profit"),
            "risk_reward": base.get("risk_reward"),
            "regime": base.get("regime"),
            "spread_points": base.get("spread_points"),
            "bull_case": base.get("bull_case"),
            "bear_case": base.get("bear_case"),
            "invalidation": base.get("invalidation"),
            "timeframes": base.get("timeframes"),
        }
        schema = {
            "decision": "BUY | SELL | HOLD",
            "confidence": "0-100",
            "entry_price": "number",
            "stop_loss": "number",
            "take_profit": "number",
            "risk_reward": "number",
            "summary": "short institutional narrative",
            "chart_drawings": [
                {"type": "ZONE", "label": "Demand / Supply / Order Block / FVG", "time_start": "unix timestamp", "time_end": "unix timestamp", "price_top": "number", "price_bottom": "number", "color_type": "BULLISH | BEARISH | FVG"},
                {"type": "TRENDLINE", "label": "BOS / CHoCH / Trendline", "time1": "unix timestamp", "price1": "number", "time2": "unix timestamp", "price2": "number", "style": "SOLID | DASHED"},
                {"type": "HLINE", "label": "Key Resistance / Liquidity High", "price": "number", "color_type": "BULLISH | BEARISH"},
                {"type": "FIBO", "label": "Fib Retracement", "time_swing_start": "unix timestamp", "price_swing_start": "number", "time_swing_end": "unix timestamp", "price_swing_end": "number"},
                {"type": "TRADE_PROJECTION", "label": "Long / Short projection", "time_start": "unix timestamp", "time_end": "unix timestamp", "entry": "number", "sl": "number", "tp": "number"},
            ],
        }
        return (
            "Act as an institutional price-action and Smart Money Concepts analyst. "
            "Use the attached MT5 chart screenshot plus the quantitative context. "
            "Map every drawing to the visible time axis. Use only UNIX seconds from visible_bars_time_map "
            "for all time fields. Return ONLY a JSON object matching this schema:\n"
            + json.dumps(schema, ensure_ascii=False)
            + "\nRules: no execution advice in analysis-only mode; do not invent prices; "
            "HOLD when H4/H1 conflict or the market is compressing; use at least 1:2 R:R for a recommendation. "
            "visible_bars_time_map="
            + json.dumps(visible[-100:], ensure_ascii=False)
            + "\nquantitative_context="
            + json.dumps(compact, ensure_ascii=False)
        )

    def _fallback_drawings(self, base: Dict[str, Any], visible: Sequence[Dict[str, Any]], timeframe: str) -> List[Dict[str, Any]]:
        now = int(time.time())
        start = visible[0]["timestamp_unix"] if visible else now - 100 * 3600
        end = visible[-1]["timestamp_unix"] if visible else now
        if end <= start:
            end = start + 3600
        market = base.get("market") or {}
        frames = market.get("timeframes") or {}
        primary = frames.get(timeframe) or frames.get("H4") or next(iter(frames.values()), {})
        close = _finite(primary.get("close")) or _finite(market.get("bid")) or 1.0
        atr = _finite(primary.get("atr14")) or max(close * 0.005, 0.0001)
        swing_low = _finite(primary.get("swing_low")) or close - atr
        swing_high = _finite(primary.get("swing_high")) or close + atr
        if swing_high <= swing_low:
            swing_high = swing_low + atr
        entry = _finite(base.get("entry_price"))
        stop = _finite(base.get("stop_loss"))
        target = _finite(base.get("take_profit"))
        decision = str(base.get("decision") or "HOLD").upper()
        interval = _bar_interval(visible)
        drawings: List[Dict[str, Any]] = [
            {
                "type": "ZONE",
                "label": "Demand / Bullish Order Block",
                "time_start": start,
                "time_end": end,
                "price_top": swing_low + atr * 0.35,
                "price_bottom": swing_low,
                "color_type": "BULLISH",
            },
            {
                "type": "ZONE",
                "label": "Supply / Bearish Order Block",
                "time_start": start,
                "time_end": end,
                "price_top": swing_high,
                "price_bottom": swing_high - atr * 0.35,
                "color_type": "BEARISH",
            },
            {
                "type": "ZONE",
                "label": "Fair Value Gap",
                "time_start": max(start, end - interval * 3),
                "time_end": end,
                "price_top": close + atr * 0.15,
                "price_bottom": close - atr * 0.15,
                "color_type": "FVG",
            },
            {
                "type": "HLINE",
                "label": "Key Support",
                "price": swing_low,
                "color_type": "BULLISH",
            },
            {
                "type": "HLINE",
                "label": "Key Resistance / Liquidity High",
                "price": swing_high,
                "color_type": "BEARISH",
            },
            {
                "type": "TRENDLINE",
                "label": "Market Structure Trendline",
                "time1": start,
                "price1": swing_low,
                "time2": end,
                "price2": swing_high,
                "style": "DASHED",
            },
            {
                "type": "FIBO",
                "label": "Fibonacci Retracement",
                "time_swing_start": start,
                "price_swing_start": swing_low,
                "time_swing_end": end,
                "price_swing_end": swing_high,
            },
        ]
        if decision in {"BUY", "SELL"} and entry and stop and target and ((stop < entry < target) or (target < entry < stop)):
            drawings.append({
                "type": "TRADE_PROJECTION",
                "label": "Long Projection" if decision == "BUY" else "Short Projection",
                "time_start": start,
                "time_end": end,
                "entry": entry,
                "sl": stop,
                "tp": target,
            })
        return drawings

    @staticmethod
    def _valid_geometry(decision: str, entry: Optional[float], stop: Optional[float], target: Optional[float]) -> bool:
        if not entry or not stop or not target:
            return False
        if decision == "BUY":
            return stop < entry < target
        if decision == "SELL":
            return target < entry < stop
        return False

    def analyze(
        self,
        symbol: str,
        timeframe: str = "H1",
        image_base64: Optional[str] = None,
        image_path: Optional[str] = None,
        visible_bars_time_map: Optional[Sequence[Dict[str, Any]]] = None,
        auto_execute: bool = False,
        risk_percent: float = 1.0,
    ) -> Dict[str, Any]:
        symbol = str(symbol or "").strip().upper()
        timeframe = str(timeframe or "H1").strip().upper()
        if not symbol:
            raise ValueError("symbol is required.")
        image_data_url = self._image_data_url(image_base64, image_path)
        visible = _normalise_visible_bars(visible_bars_time_map)
        frames: List[str] = ["H4", "H1", "M15"]
        if timeframe in frames:
            frames = [timeframe] + [frame for frame in frames if frame != timeframe]
        base = self.analyst.analyze(symbol, frames, auto_execute=False, risk_percent=risk_percent)
        if not base.get("ok"):
            return {"ok": False, "error": base.get("error", "Quantitative analysis failed."), "quant": base}

        vision_result: Dict[str, Any] = {"ok": False, "error": "not attempted"}
        vision_data: Dict[str, Any] = {}
        try:
            vision_result = self.vision.analyze_chart(image_data_url, self._vision_prompt(base, visible, timeframe))
            if vision_result.get("ok") and isinstance(vision_result.get("data"), dict):
                vision_data = vision_result["data"]
        except Exception as exc:  # noqa: BLE001 - fall back to quantitative drawings
            vision_result = {"ok": False, "error": f"Vision exception: {exc}"}

        fallback_start = visible[0]["timestamp_unix"] if visible else int(time.time()) - 100 * 3600
        fallback_end = visible[-1]["timestamp_unix"] if visible else int(time.time())
        if fallback_end <= fallback_start:
            fallback_end = fallback_start + 3600
        drawings = _normalise_drawings(
            vision_data.get("chart_drawings") if "chart_drawings" in vision_data else vision_data.get("drawings"),
            visible,
            fallback_start,
            fallback_end,
        )
        if not drawings:
            drawings = self._fallback_drawings(base, visible, timeframe)

        base_decision = str(base.get("decision") or "HOLD").upper()
        vision_decision = str(vision_data.get("decision") or "").upper()
        decision = base_decision
        entry = _finite(base.get("entry_price"))
        stop = _finite(base.get("stop_loss"))
        target = _finite(base.get("take_profit"))
        if decision in {"BUY", "SELL"} and vision_decision == decision:
            v_entry = _finite(vision_data.get("entry_price"))
            v_stop = _finite(vision_data.get("stop_loss"))
            v_target = _finite(vision_data.get("take_profit"))
            if self._valid_geometry(decision, v_entry, v_stop, v_target):
                v_rr = abs(v_target - v_entry) / abs(v_entry - v_stop)
                if v_rr >= 2.0:
                    entry, stop, target = v_entry, v_stop, v_target

        spread = _finite(base.get("spread_points"))
        max_spread = _finite(getattr(self.bridge.config, "max_spread", 50)) or 50
        warnings: List[str] = []
        if spread is not None and spread > max_spread:
            warnings.append(f"Spread {spread:.2f} melebihi batas {max_spread:.2f}; keputusan dikunci HOLD.")
            decision = "HOLD"
        if decision in {"BUY", "SELL"}:
            risk = abs(entry - stop) if entry and stop else 0
            reward = abs(target - entry) if entry and target else 0
            risk_reward = reward / risk if risk > 0 else 0
            if not self._valid_geometry(decision, entry, stop, target) or risk_reward < 2.0:
                warnings.append("Geometri SL/TP atau R:R di bawah 1:2; keputusan dikunci HOLD.")
                decision = "HOLD"
        if decision == "HOLD":
            risk_reward = None
        else:
            risk_reward = round(abs(target - entry) / abs(entry - stop), 2)
        plan = None
        plan_builder = getattr(self.bridge, "build_order_plan", None)
        if decision in {"BUY", "SELL"} and callable(plan_builder):
            try:
                plan = plan_builder(symbol, decision, entry or 0, stop or 0, target or 0, risk_percent)
            except Exception as exc:  # noqa: BLE001
                plan = {"ok": False, "status": "PLAN_ERROR", "error": str(exc)}
            if plan and not plan.get("ok"):
                warnings.append("Order plan: " + str(plan.get("error", plan.get("status", "blocked"))))
                if auto_execute:
                    decision = "HOLD"
                    risk_reward = None
        lot_size = plan.get("lot_size") if plan and plan.get("ok") else None
        confidence = _finite(vision_data.get("confidence"))
        if confidence is None or vision_decision != decision:
            confidence = _finite(base.get("confidence")) or 0
        confidence = max(0, min(100, int(confidence)))

        summary = str(base.get("summary") or "")
        vision_summary = _text(vision_data.get("summary"), 1200)
        if vision_summary:
            summary = summary + "\nVision: " + vision_summary
        if warnings:
            summary = summary + "\nGuardrail: " + " ".join(warnings)
        mode = (base.get("portfolio") or {}).get("execution_mode") or getattr(self.bridge.config, "execution_mode", lambda: "ANALYSIS_ONLY_READ_ONLY")()
        result: Dict[str, Any] = {
            "ok": True,
            "symbol": symbol,
            "timeframe": timeframe,
            "decision": decision,
            "confidence": confidence,
            "entry_price": round(entry, 8) if entry else None,
            "stop_loss": round(stop, 8) if stop else None,
            "take_profit": round(target, 8) if target else None,
            "risk_reward": risk_reward,
            "lot_size": lot_size,
            "execution_plan": plan,
            "summary": summary,
            "execution_mode": mode,
            "chart_drawings": drawings,
            "vision": {
                "used": bool(vision_data),
                "model": vision_result.get("model") or self.vision.config.model,
                "error": "" if vision_data else vision_result.get("error", "vision unavailable"),
            },
            "warnings": warnings,
            "quant": base,
        }
        if auto_execute:
            if decision not in {"BUY", "SELL"}:
                result["execution"] = {"ok": False, "status": "NO_TRADE", "error": "Decision is HOLD; nothing was executed."}
            elif mode != "LIVE_EXECUTION":
                result["execution"] = {
                    "ok": False,
                    "status": "BLOCKED_READ_ONLY_MODE",
                    "error": "auto_execute requested while live execution is disabled.",
                }
            elif plan is not None and not plan.get("ok"):
                result["execution"] = {"ok": False, "status": plan.get("status", "BLOCKED_PLAN"), "error": plan.get("error", "Order plan is blocked.")}
            else:
                result["execution"] = {
                    "ok": True,
                    "status": "DELEGATED_TO_MQL5",
                    "execution": "MQL5_CTRADE",
                    "lot_size": lot_size,
                    "entry_price": result["entry_price"],
                    "stop_loss": result["stop_loss"],
                    "take_profit": result["take_profit"],
                }
        return result
