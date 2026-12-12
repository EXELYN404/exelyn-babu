#!/usr/bin/env python3
"""Cross-platform MT5 panel setup for Windows, Chromebook/Linux, and macOS."""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PANEL = ROOT / "mql5" / "ExelynTradingPanel.mq5"
TEMPLATE = ROOT / "templates" / "ExelynAI.tpl"
EXPERT_NAME = "ExelynTradingPanel"


def detect_platform() -> str:
    system = platform.system().lower()
    if system == "windows":
        return "Windows"
    if system == "darwin":
        return "macOS"
    return "Linux/Chromebook Wine"


def candidate_roots(explicit: str = "") -> list[Path]:
    roots: list[Path] = []
    if explicit:
        roots.append(Path(explicit).expanduser())
    for value in os.getenv("MT5_DATA_PATH", "").split(os.pathsep):
        if value.strip():
            roots.append(Path(value).expanduser())
    appdata = os.getenv("APPDATA", "")
    if appdata:
        roots.append(Path(appdata) / "MetaQuotes" / "Terminal")
    roots.append(Path.home() / "AppData" / "Roaming" / "MetaQuotes" / "Terminal")
    roots.append(Path.home() / "Library" / "Application Support" / "MetaQuotes" / "Terminal")
    wine_prefix = os.getenv("WINEPREFIX", str(Path.home() / ".wine"))
    roots.append(Path(wine_prefix) / "drive_c" / "users")
    result: list[Path] = []
    for root in roots:
        if not root.exists():
            continue
        if (root / "MQL5").is_dir():
            result.append(root)
            continue
        if root.name == "users":
            for child in root.glob("*/AppData/Roaming/MetaQuotes/Terminal/*"):
                if (child / "MQL5").is_dir():
                    result.append(child)
        else:
            for child in root.iterdir():
                if (child / "MQL5").is_dir():
                    result.append(child)
    unique: list[Path] = []
    seen = set()
    for path in result:
        resolved = path.resolve()
        if resolved not in seen:
            seen.add(resolved)
            unique.append(resolved)
    return unique


def find_metaeditor(explicit: str = "") -> Path | None:
    if explicit:
        path = Path(explicit).expanduser()
        return path if path.is_file() else None
    for env_name in ("METAEDITOR64", "METAEDITOR_PATH"):
        value = os.getenv(env_name, "")
        if value and Path(value).is_file():
            return Path(value)
    found = shutil.which("metaeditor64.exe") or shutil.which("metaeditor64")
    if found:
        return Path(found)
    roots = [os.getenv("ProgramFiles", ""), os.getenv("ProgramFiles(x86)", "")]
    wine_prefix = os.getenv("WINEPREFIX", str(Path.home() / ".wine"))
    roots.extend([
        str(Path(wine_prefix) / "drive_c" / "Program Files"),
        str(Path(wine_prefix) / "drive_c" / "Program Files (x86)"),
    ])
    for root in roots:
        if root and Path(root).is_dir():
            for path in Path(root).glob("**/metaeditor64.exe"):
                return path
    return None


def expert_section() -> str:
    return f"<expert>\nname={EXPERT_NAME}\nflags=0\nwindow_num=0\n</expert>"


def ensure_template(template: str) -> str:
    section = expert_section()
    if "<expert>" in template:
        import re

        return re.sub(r"<expert>.*?</expert>", section, template, count=1, flags=re.DOTALL | re.IGNORECASE)
    if "</chart>" in template:
        return template.replace("</chart>", section + "\n</chart>", 1)
    return template.rstrip() + "\n" + section + "\n"


def install_root(root: Path, metaeditor: Path | None, dry_run: bool, no_compile: bool) -> int:
    experts = root / "MQL5" / "Experts" / "Exelyn"
    template_target = root / "MQL5" / "Profiles" / "Templates" / "ExelynAI.tpl"
    print(f"  Panel  : {experts / PANEL.name}")
    print(f"  Template: {template_target}")
    if dry_run:
        return 0
    experts.mkdir(parents=True, exist_ok=True)
    template_target.parent.mkdir(parents=True, exist_ok=True)
    destination = experts / PANEL.name
    shutil.copy2(PANEL, destination)
    source_template = TEMPLATE.read_text(encoding="utf-8") if TEMPLATE.exists() else "<chart>\n</chart>\n"
    existing = template_target.read_text(encoding="utf-8", errors="ignore") if template_target.exists() else source_template
    template_target.write_text(ensure_template(existing), encoding="utf-8")
    if no_compile or metaeditor is None:
        print("  MetaEditor tidak ditemukan / compile dimatikan; buka MetaEditor untuk compile manual.")
        return 0
    command = [str(metaeditor), f"/compile:{destination}", f"/log:{experts / 'ExelynTradingPanel.log'}"]
    if detect_platform() in {"Linux/Chromebook Wine", "macOS"}:
        wine = shutil.which("wine") or shutil.which("wine64")
        if wine:
            command = [wine] + command
    print("  Compile:", " ".join(command))
    result = subprocess.run(command, capture_output=True, text=True, timeout=240)
    if result.returncode != 0:
        print(f"  Compile exit {result.returncode}: {result.stdout.strip()} {result.stderr.strip()}".strip())
    return 0 if destination.with_suffix(".ex5").exists() else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Cross-platform Exelyn MT5 panel setup")
    parser.add_argument("--data-path", default="", help="MT5 data folder containing MQL5/")
    parser.add_argument("--metaeditor", default="", help="Path to metaeditor64.exe")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-compile", action="store_true")
    args = parser.parse_args(argv)
    if not PANEL.exists():
        print(f"Panel tidak ditemukan: {PANEL}", file=sys.stderr)
        return 1
    roots = candidate_roots(args.data_path)
    print(f"OS terdeteksi: {detect_platform()}")
    if not roots:
        print("Folder data MT5 tidak ditemukan.")
        print("Windows: %APPDATA%/MetaQuotes/Terminal")
        print("Linux/Chromebook: $WINEPREFIX/drive_c/users/<user>/AppData/Roaming/MetaQuotes/Terminal")
        print("macOS: ~/Library/Application Support/MetaQuotes/Terminal")
        print("Gunakan --data-path <folder> jika lokasinya berbeda.")
        return 1
    metaeditor = None if args.no_compile else find_metaeditor(args.metaeditor)
    failures = 0
    for root in roots:
        print(f"Install ke: {root}")
        failures += install_root(root, metaeditor, args.dry_run, args.no_compile)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
