#!/usr/bin/env python3
"""Python launcher for Exelyn Agent.

The trading bridge has been removed; use ``node main.js`` for agent sessions.
"""

from __future__ import annotations

import argparse
import os
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Exelyn Agent launcher")
    parser.add_argument("--agent", default=os.getenv("DEFAULT_AGENT_MODE", "coding"), help="Agent mode (default: coding).")
    parser.add_argument("--mode", choices=("coding", "trading"), help=argparse.SUPPRESS)
    parser.add_argument("--trading", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--enable-trading", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--no-trading", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--setup-trading", "--trading-setup", dest="setup_trading", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--setup-mode", choices=("ai", "local"), help=argparse.SUPPRESS)
    parser.add_argument("--yes", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--data-path", default="", help=argparse.SUPPRESS)
    parser.add_argument("--metaeditor", default="", help=argparse.SUPPRESS)
    parser.add_argument("--env-file", default="", help=argparse.SUPPRESS)
    parser.add_argument("--no-compile", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--dry-run", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.setup_trading or args.trading or args.enable_trading or (args.mode or args.agent or "").lower() == "trading":
        print("Fitur trading sudah dihapus dari Exelyn.")
        return 0
    print("Agent mode: coding. Jalankan `node main.js` untuk sesi coding.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
