#!/usr/bin/env python3
"""Python entry point used by the MT5 Expert Advisor auto-launch.

``python main.py --trading`` starts the local FastAPI trading bridge.  The
Node.js agent remains available through ``node main.js --agent trading``; this
wrapper exists so the EA can launch a Python process with the default
``main.py --trading`` arguments.
"""

from __future__ import annotations

import argparse
import os
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Exelyn Agent MT5 launcher")
    parser.add_argument("--agent", choices=("coding", "trading"), default=os.getenv("DEFAULT_AGENT_MODE", "coding"), help="Agent mode (default: coding).")
    parser.add_argument("--mode", choices=("coding", "trading"), help="Alias for --agent.")
    parser.add_argument("--trading", action="store_true", help="Start the local MT5 trading bridge and FastAPI server.")
    parser.add_argument("--enable-trading", action="store_true", help="Alias for --trading.")
    parser.add_argument("--no-trading", action="store_true", help="Accepted for compatibility; coding mode.")
    args = parser.parse_args(argv)
    mode = (args.mode or args.agent or os.getenv("DEFAULT_AGENT_MODE", "coding")).lower()
    if args.no_trading:
        mode = "coding"
    if args.trading or args.enable_trading:
        mode = "trading"
    if mode != "trading":
        print("Agent mode: coding. Jalankan `node main.js` untuk sesi coding, atau `python main.py --agent trading` untuk Trading Agent.")
        return 0
    import importlib
    return importlib.import_module("extensions.trading_agent.mt5_api_server").main()


if __name__ == "__main__":
    sys.exit(main())
