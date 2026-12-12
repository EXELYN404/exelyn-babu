#!/usr/bin/env python3
"""One-time helper for the Exelyn MT5 panel.

It writes the current repository path and the active Python executable into
``extensions/trading_agent/mql5/ExelynTradingPanel.mq5``, then prints the steps for installing the EA
in MetaTrader 5.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
ROOT = PACKAGE_DIR.parents[1]
PANEL = PACKAGE_DIR / "mql5" / "ExelynTradingPanel.mq5"


def mql_string(value: str) -> str:
    return str(value).replace("\\", "\\\\").replace('"', '\\"')


def update_panel(panel: Path, working_dir: Path, python_executable: str) -> str:
    source = panel.read_text(encoding="utf-8")
    working_pattern = re.compile(r'(input\s+string\s+AgentWorkingDir\s*=\s*")[^"]*(")', re.MULTILINE)
    python_pattern = re.compile(r'(input\s+string\s+PythonExecutable\s*=\s*")[^"]*(")', re.MULTILINE)
    if not working_pattern.search(source) or not python_pattern.search(source):
        raise ValueError("AgentWorkingDir/PythonExecutable inputs were not found in the panel.")
    source = working_pattern.sub(lambda match: match.group(1) + mql_string(str(working_dir)) + match.group(2), source, count=1)
    source = python_pattern.sub(lambda match: match.group(1) + mql_string(python_executable) + match.group(2), source, count=1)
    panel.write_text(source, encoding="utf-8")
    return source


def mt5_expert_folders() -> list[Path]:
    appdata = os.environ.get("APPDATA", "")
    if not appdata:
        return []
    base = Path(appdata) / "MetaQuotes" / "Terminal"
    if not base.exists():
        return []
    return sorted(path / "MQL5" / "Experts" for path in base.iterdir() if (path / "MQL5").is_dir())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Configure ExelynTradingPanel.mq5 for this computer")
    parser.add_argument("--panel", default=str(PANEL), help="Path to ExelynTradingPanel.mq5")
    parser.add_argument("--no-write", action="store_true", help="Show detected values without editing the panel")
    args = parser.parse_args(argv)
    panel = Path(args.panel).expanduser().resolve()
    if not panel.exists():
        print(f"Panel not found: {panel}", file=sys.stderr)
        return 1
    working_dir = ROOT
    python_executable = sys.executable
    print("Exelyn MT5 panel setup")
    print(f"  Repository : {working_dir}")
    print(f"  Python     : {python_executable}")
    print(f"  Panel      : {panel}")
    if not args.no_write:
        try:
            update_panel(panel, working_dir, python_executable)
        except (OSError, ValueError) as exc:
            print(f"Gagal memperbarui panel: {exc}", file=sys.stderr)
            return 1
        print("  Status     : AgentWorkingDir dan PythonExecutable sudah diperbarui.")
    print()
    print("Langkah instalasi:")
    print("  1. Buka MetaTrader 5 > File > Open Data Folder > MQL5 > Experts.")
    print("  2. Copy file ExelynTradingPanel.mq5 ke folder tersebut.")
    print("  3. Buka MetaEditor, compile ExelynTradingPanel.mq5.")
    print("  4. Tools > Options > Expert Advisors:")
    print("     - centang Allow DLL imports")
    print("     - centang Allow WebRequest for listed URL")
    print("     - tambahkan http://127.0.0.1:8765")
    print("  5. Attach EA ke chart. AutoStartAgent akan menyalakan agent secara tersembunyi.")
    folders = mt5_expert_folders()
    if folders:
        print()
        print("Folder MQL5/Experts yang terdeteksi:")
        for folder in folders:
            print(f"  - {folder}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
