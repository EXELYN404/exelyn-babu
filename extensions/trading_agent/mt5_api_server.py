"""Local FastAPI bridge used by the MetaTrader 5 panel.

Run only on the Windows machine that hosts MT5:

    python -m extensions.trading_agent.mt5_api_server
    python main.py --agent trading

The server binds to 127.0.0.1 by default, writes a rotating log to
``logs/mt5_agent.log``, and accepts shutdown only from localhost.
"""

from __future__ import annotations

import atexit
import json
import logging
import os
import socket
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, List, Optional

try:
    from fastapi import FastAPI, HTTPException, Request
    from pydantic import BaseModel, Field
    import uvicorn
except ImportError as exc:  # pragma: no cover - dependency failure path
    raise SystemExit(
        "FastAPI dependencies are missing. Install them with: "
        "python -m pip install -r extensions/trading_agent/requirements-mt5.txt"
    ) from exc

try:
    from .mt5_bridge import MT5ProductionBridge
    from .trading_analyst import TradingAnalyst
    from .visual_analyst import VisualTradingAnalyst
except ImportError:  # direct script execution
    from mt5_bridge import MT5ProductionBridge
    from trading_analyst import TradingAnalyst
    from visual_analyst import VisualTradingAnalyst

PACKAGE_DIR = Path(__file__).resolve().parent
ROOT = PACKAGE_DIR.parents[1]
DEFAULT_LOG_FILE = ROOT / "logs" / "mt5_agent.log"
LOG_FILE = Path(os.getenv("MT5_LOG_FILE", str(DEFAULT_LOG_FILE)))
SERVER: Optional[Any] = None
_log = logging.getLogger("exelyn.mt5")

app = FastAPI(title="Exelyn MT5 Trading Bridge", version="1.2.0")
bridge = MT5ProductionBridge()
analyst = TradingAnalyst(bridge)
visual_analyst = VisualTradingAnalyst(bridge, analyst)


def configure_logging(log_file: Optional[Path] = None) -> Path:
    """Install one rotating file handler and route uvicorn logs through it."""
    global LOG_FILE
    path = Path(log_file or os.getenv("MT5_LOG_FILE", str(DEFAULT_LOG_FILE))).expanduser().resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    LOG_FILE = path
    level_name = str(os.getenv("MT5_LOG_LEVEL", "INFO")).upper()
    level = getattr(logging, level_name, logging.INFO)
    root = logging.getLogger()
    root.setLevel(level)
    for handler in list(root.handlers):
        if getattr(handler, "_exelyn_mt5", False):
            root.removeHandler(handler)
            try:
                handler.close()
            except Exception:
                pass
    handler = RotatingFileHandler(
        path,
        maxBytes=int(os.getenv("MT5_LOG_MAX_BYTES", "2000000")),
        backupCount=int(os.getenv("MT5_LOG_BACKUPS", "5")),
        encoding="utf-8",
    )
    handler._exelyn_mt5 = True  # type: ignore[attr-defined]
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    root.addHandler(handler)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.setLevel(level)
        logger.propagate = True
        for existing in list(logger.handlers):
            if not getattr(existing, "_exelyn_mt5", False):
                logger.removeHandler(existing)
    return path


def is_local_request(request: Request) -> bool:
    client = getattr(request, "client", None)
    host = str(getattr(client, "host", "") or "").strip().lower()
    return host in {"127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1"} or host.startswith("127.")


def _safe_bridge_shutdown() -> None:
    try:
        shutdown = getattr(bridge, "shutdown", None)
        if callable(shutdown):
            shutdown()
    except Exception as exc:  # noqa: BLE001 - shutdown must never raise
        _log.warning("MT5 shutdown failed: %s", exc)


atexit.register(_safe_bridge_shutdown)


class MarketPayload(BaseModel):
    ohlcv: dict = Field(default_factory=dict)
    market_data: dict = Field(default_factory=dict)
    bid: Optional[float] = None
    ask: Optional[float] = None
    spread: Optional[float] = None
    spread_points: Optional[float] = None
    digits: Optional[int] = None
    account: dict = Field(default_factory=dict)
    symbol_info: dict = Field(default_factory=dict)
    positions: List[dict] = Field(default_factory=list)


class AnalyzeRequest(MarketPayload):
    symbol: str = Field(..., min_length=1, max_length=32)
    timeframes: List[str] = Field(default_factory=lambda: ["H4", "H1", "M15"])
    auto_execute: bool = False
    risk_percent: float = 1.0


class AnalyzeVisualRequest(MarketPayload):
    symbol: str = Field(..., min_length=1, max_length=32)
    timeframe: str = Field(default="H1", max_length=8)
    image_base64: Optional[str] = None
    image_path: Optional[str] = None
    visible_bars_time_map: List[dict] = Field(default_factory=list)
    auto_execute: bool = False
    risk_percent: float = 1.0


class ExecuteRequest(BaseModel):
    symbol: str
    action: str
    sl_price: float
    tp_price: float
    risk_percent: float = 1.0
    rationale: str = ""


class ManageRequest(BaseModel):
    ticket: int
    action: str
    new_sl: float = 0.0
    new_tp: float = 0.0


def apply_market_payload(payload: MarketPayload) -> None:
    snapshot = payload.model_dump(exclude_none=True, exclude={"image_base64", "image_path", "visible_bars_time_map"})
    if any(snapshot.get(key) for key in ("ohlcv", "market_data", "bid", "ask", "account", "symbol_info")):
        bridge.set_snapshot(snapshot)
        if getattr(visual_analyst, "bridge", None) is not None:
            visual_analyst.bridge = bridge


@app.get("/health")
def health():
    result = bridge.health()
    result["server"] = True
    result["log_file"] = str(LOG_FILE)
    vision_config = getattr(getattr(visual_analyst, "vision", None), "config", None)
    result["vision_enabled"] = bool(getattr(vision_config, "enabled", False))
    result["vision_model"] = getattr(vision_config, "model", "")
    return result


@app.post("/shutdown")
def shutdown(request: Request):
    if not is_local_request(request):
        _log.warning("Rejected non-local shutdown request from %s", getattr(getattr(request, "client", None), "host", "unknown"))
        raise HTTPException(status_code=403, detail="Shutdown is allowed only from localhost.")
    _log.info("Shutdown requested from %s", getattr(getattr(request, "client", None), "host", "localhost"))
    _safe_bridge_shutdown()
    if SERVER is not None:
        SERVER.should_exit = True
    return {"ok": True, "status": "SHUTTING_DOWN"}


@app.post("/analyze")
def analyze(payload: AnalyzeRequest):
    apply_market_payload(payload)
    result = analyst.analyze(payload.symbol, payload.timeframes, payload.auto_execute, payload.risk_percent)
    if not result.get("ok"):
        raise HTTPException(status_code=503, detail=result)
    return result


@app.post("/analyze_visual")
def analyze_visual(payload: AnalyzeVisualRequest):
    apply_market_payload(payload)
    try:
        result = visual_analyst.analyze(
            payload.symbol,
            payload.timeframe,
            image_base64=payload.image_base64,
            image_path=payload.image_path,
            visible_bars_time_map=payload.visible_bars_time_map,
            auto_execute=payload.auto_execute,
            risk_percent=payload.risk_percent,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not result.get("ok"):
        raise HTTPException(status_code=503, detail=result)
    return result


@app.post("/execute")
def execute(payload: ExecuteRequest):
    result = bridge.execute_managed_order(
        payload.symbol,
        payload.action,
        payload.sl_price,
        payload.tp_price,
        payload.risk_percent,
        payload.rationale,
    )
    if not result.get("ok"):
        raise HTTPException(status_code=409, detail=result)
    return result


@app.post("/manage")
def manage(payload: ManageRequest):
    result = bridge.manage_open_position(payload.ticket, payload.action, payload.new_sl, payload.new_tp)
    if not result.get("ok"):
        raise HTTPException(status_code=409, detail=result)
    return result


def _port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except OSError:
        return False


def _agent_health(host: str, port: int) -> bool:
    probe_host = "127.0.0.1" if host in {"0.0.0.0", "::", ""} else host
    try:
        with urllib.request.urlopen(f"http://{probe_host}:{port}/health", timeout=1.5) as response:
            payload = json.loads(response.read().decode("utf-8"))
            return bool(payload.get("agent"))
    except Exception:
        return False


def instance_state(host: str, port: int) -> str:
    """Return free, agent, or busy without binding the port."""
    if not _port_open(host, port):
        return "free"
    return "agent" if _agent_health(host, port) else "busy"


def main() -> int:
    global SERVER
    configure_logging()
    host = os.getenv("MT5_API_HOST", "127.0.0.1")
    port = int(os.getenv("MT5_API_PORT", "8765"))
    state = instance_state(host, port)
    if state != "free":
        if state == "agent":
            _log.info("Existing Exelyn Agent is already serving %s:%s; exiting cleanly.", host, port)
        else:
            _log.warning("Port %s:%s is used by another process; exiting without starting a duplicate.", host, port)
        return 0
    config = uvicorn.Config(app, host=host, port=port, log_config=None, log_level=os.getenv("MT5_API_LOG_LEVEL", "info"))
    SERVER = uvicorn.Server(config)
    _log.info("Starting Exelyn MT5 bridge on %s:%s; log=%s", host, port, LOG_FILE)
    try:
        SERVER.run()
    finally:
        _safe_bridge_shutdown()
        SERVER = None
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
