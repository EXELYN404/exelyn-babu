"""Isolated Trading Agent extension.

Heavy MT5 modules are imported lazily so a normal coding session never loads
the bridge, FastAPI server, or trading analysts.
"""

from __future__ import annotations

import importlib
from typing import Any

_LOADED: dict[str, Any] = {}
_MODULES = ("mt5_bridge", "trading_analyst", "visual_analyst", "mt5_api_server", "install_mt5", "setup_wizard")


def load(name: str = "mt5_api_server") -> Any:
    """Import one trading module on demand."""
    if name not in _MODULES:
        raise ValueError(f"Unknown trading module: {name}")
    if name not in _LOADED:
        _LOADED[name] = importlib.import_module(f"{__name__}.{name}")
    return _LOADED[name]


def unload() -> None:
    _LOADED.clear()


def is_loaded() -> bool:
    return bool(_LOADED)


def start_server() -> int:
    return int(load("mt5_api_server").main())


def install(argv: list[str] | None = None) -> int:
    return int(load("install_mt5").main(argv))
