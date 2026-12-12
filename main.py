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
    parser.add_argument("--setup-trading", "--trading-setup", dest="setup_trading", action="store_true", help="Guided MetaTrader 5 setup.")
    parser.add_argument("--setup-mode", choices=("ai", "local"), help="Trading AI or Trading Local.")
    parser.add_argument("--yes", action="store_true", help="Use setup defaults without prompts.")
    parser.add_argument("--data-path", default="", help="MT5 data folder containing MQL5/.")
    parser.add_argument("--metaeditor", default="", help="Path to metaeditor64.exe.")
    parser.add_argument("--env-file", default="", help=argparse.SUPPRESS)
    parser.add_argument("--no-compile", action="store_true", help="Copy .mq5 without compiling.")
    parser.add_argument("--dry-run", action="store_true", help="Show setup plan without writing.")
    args = parser.parse_args(argv)
    if args.setup_trading:
        wizard_args = []
        if args.setup_mode:
            wizard_args += ["--mode", args.setup_mode]
        if args.yes:
            wizard_args.append("--yes")
        if args.data_path:
            wizard_args += ["--data-path", args.data_path]
        if args.metaeditor:
            wizard_args += ["--metaeditor", args.metaeditor]
        if args.env_file:
            wizard_args += ["--env-file", args.env_file]
        if args.no_compile:
            wizard_args.append("--no-compile")
        if args.dry_run:
            wizard_args.append("--dry-run")
        from extensions.trading_agent import setup_wizard
        return setup_wizard.main(wizard_args)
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
