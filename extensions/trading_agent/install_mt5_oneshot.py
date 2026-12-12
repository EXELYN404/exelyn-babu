#!/usr/bin/env python3
"""One-click installer for the Exelyn MT5 visual trading panel."""

from __future__ import annotations

import argparse
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PANEL = ROOT / "mql5" / "ExelynTradingPanel.mq5"
TEMPLATE = ROOT / "templates" / "ExelynAI.tpl"


def find_mt5_data_paths(explicit: str = "") -> list[Path]:
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    env_path = os.getenv("MT5_DATA_PATH", "")
    for item in env_path.split(os.pathsep):
        if item.strip():
            candidates.append(Path(item).expanduser())
    appdata = os.getenv("APPDATA", "")
    if appdata:
        base = Path(appdata) / "MetaQuotes" / "Terminal"
        if base.exists():
            candidates.extend(path for path in base.iterdir() if (path / "MQL5").is_dir())
    home_appdata = Path.home() / "AppData" / "Roaming" / "MetaQuotes" / "Terminal"
    if home_appdata.exists():
        candidates.extend(path for path in home_appdata.iterdir() if (path / "MQL5").is_dir())
    wine_prefix = Path(os.getenv("WINEPREFIX", str(Path.home() / ".wine")))
    for terminal in (wine_prefix / "drive_c" / "users").glob("*/AppData/Roaming/MetaQuotes/Terminal/*"):
        if (terminal / "MQL5").is_dir():
            candidates.append(terminal)
    unique: list[Path] = []
    seen = set()
    for path in candidates:
        resolved = path.resolve()
        if resolved not in seen and (resolved / "MQL5").is_dir():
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
    wine_prefix = Path(os.getenv("WINEPREFIX", str(Path.home() / ".wine")))
    roots.extend([
        str(wine_prefix / "drive_c" / "Program Files"),
        str(wine_prefix / "drive_c" / "Program Files (x86)"),
    ])
    for root in roots:
        if not root or not Path(root).is_dir():
            continue
        for path in Path(root).glob("**/metaeditor64.exe"):
            return path
    return None


def ensure_expert_section(template: str) -> str:
    section = "<expert>\nname=ExelynTradingPanel\nflags=0\nwindow_num=0\n</expert>"
    if "<expert>" in template:
        return re.sub(r"<expert>.*?</expert>", section, template, count=1, flags=re.DOTALL | re.IGNORECASE)
    if "</chart>" in template:
        return template.replace("</chart>", section + "\n</chart>", 1)
    return template.rstrip() + "\n" + section + "\n"


def update_template(target: Path, source: Path) -> None:
    template = target.read_text(encoding="utf-8", errors="ignore") if target.exists() else source.read_text(encoding="utf-8")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(ensure_expert_section(template), encoding="utf-8")


def compile_panel(metaeditor: Path | None, source: Path, log_file: Path, dry_run: bool = False) -> bool:
    if metaeditor is None:
        print("  MetaEditor64 tidak ditemukan; file .mq5 sudah disalin, compile manual di MetaEditor.")
        return True
    command = [str(metaeditor), f"/compile:{source}", f"/log:{log_file}"]
    if platform.system().lower() != "windows":
        wine = shutil.which("wine") or shutil.which("wine64")
        if wine:
            command = [wine] + command
    print("  Compile:", " ".join(command))
    if dry_run:
        return True
    result = subprocess.run(command, capture_output=True, text=True, timeout=180)
    if result.returncode != 0:
        print(f"  MetaEditor exit code {result.returncode}: {result.stdout.strip()} {result.stderr.strip()}".strip())
    return source.with_suffix(".ex5").exists()


def install(data_path: Path, metaeditor: Path | None, dry_run: bool = False, panel: Path = PANEL, template: Path = TEMPLATE) -> int:
    experts = data_path / "MQL5" / "Experts" / "Exelyn"
    files_dir = data_path / "MQL5" / "Files"
    template_target = data_path / "MQL5" / "Profiles" / "Templates" / "ExelynAI.tpl"
    if dry_run:
        print(f"  Akan copy {panel} -> {experts / panel.name}")
        print(f"  Akan update {template_target}")
        return 0
    experts.mkdir(parents=True, exist_ok=True)
    files_dir.mkdir(parents=True, exist_ok=True)
    destination = experts / panel.name
    shutil.copy2(panel, destination)
    print(f"  Panel disalin: {destination}")
    compiled = compile_panel(metaeditor, destination, experts / "ExelynTradingPanel.log", dry_run=False)
    if compiled and destination.with_suffix(".ex5").exists():
        print(f"  EA terkompilasi: {destination.with_suffix('.ex5')}")
    update_template(template_target, template)
    print(f"  Template diperbarui: {template_target}")
    return 0 if compiled else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Install and compile ExelynTradingPanel.mq5 in MetaTrader 5")
    parser.add_argument("--data-path", default="", help="Folder data MT5 yang berisi MQL5/")
    parser.add_argument("--metaeditor", default="", help="Path metaeditor64.exe")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-compile", action="store_true")
    args = parser.parse_args(argv)
    if not PANEL.exists():
        print(f"Panel tidak ditemukan: {PANEL}", file=sys.stderr)
        return 1
    paths = find_mt5_data_paths(args.data_path)
    if not paths:
        print("Folder data MT5 tidak ditemukan. Jalankan dengan --data-path atau set MT5_DATA_PATH.")
        return 1
    metaeditor = None if args.no_compile else find_metaeditor(args.metaeditor)
    failures = 0
    for path in paths:
        print(f"Install ke: {path}")
        if install(path, metaeditor, args.dry_run) != 0:
            failures += 1
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
