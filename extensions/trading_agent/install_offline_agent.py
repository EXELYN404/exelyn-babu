#!/usr/bin/env python3
"""Install and compile the Exelyn Offline Quant Agent in MetaTrader 5."""

from __future__ import annotations

import argparse
import glob
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PANEL = ROOT / "mql5" / "ExelynOfflineQuantAgent.mq5"
TEMPLATE = ROOT / "templates" / "ExelynOffline.tpl"
EXPERT_NAME = "ExelynOfflineQuantAgent"
TEMPLATE_NAME = "ExelynOffline.tpl"


def platform_name() -> str:
    system = platform.system().lower()
    if system == "windows":
        return "Windows"
    if system == "darwin":
        return "macOS"
    return "Linux/Chromebook Wine"


def _wine_users_candidates() -> list[Path]:
    home = Path.home()
    wine_prefix = Path(os.getenv("WINEPREFIX", str(home / ".wine"))).expanduser()
    patterns = [
        wine_prefix / "drive_c" / "users",
        home / ".wine" / "drive_c" / "users",
        home / ".local" / "share" / "wineprefixes" / "*" / "drive_c" / "users",
        home / ".local" / "share" / "PortProton" / "prefixes" / "*" / "pfx" / "drive_c" / "users",
        home / ".local" / "share" / "PortProton" / "prefixes" / "*" / "drive_c" / "users",
        home / ".local" / "share" / "bottles" / "bottles" / "*" / "drive_c" / "users",
        home / ".var" / "app" / "com.usebottles.bottles" / "data" / "bottles" / "bottles" / "*" / "drive_c" / "users",
        home / ".steam" / "steam" / "steamapps" / "compatdata" / "*" / "pfx" / "drive_c" / "users",
        home / ".local" / "share" / "Steam" / "steamapps" / "compatdata" / "*" / "pfx" / "drive_c" / "users",
    ]
    candidates: list[Path] = []
    for pattern in patterns:
        text = str(pattern)
        if "*" in text:
            candidates.extend(Path(item) for item in glob.glob(text))
        else:
            candidates.append(pattern)
    return candidates


def find_data_folders(explicit: str = "") -> list[Path]:
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    for item in os.getenv("MT5_DATA_PATH", "").split(os.pathsep):
        if item.strip():
            candidates.append(Path(item).expanduser())
    appdata = os.getenv("APPDATA", "")
    if appdata:
        candidates.append(Path(appdata) / "MetaQuotes" / "Terminal")
    candidates.append(Path.home() / "AppData" / "Roaming" / "MetaQuotes" / "Terminal")
    candidates.append(Path.home() / "Library" / "Application Support" / "MetaQuotes" / "Terminal")
    candidates.extend(_wine_users_candidates())
    found: list[Path] = []
    for candidate in candidates:
        if not candidate.exists():
            continue
        if (candidate / "MQL5").is_dir():
            found.append(candidate)
            continue
        if candidate.name == "users":
            for terminal in candidate.glob("*/AppData/Roaming/MetaQuotes/Terminal/*"):
                if (terminal / "MQL5").is_dir():
                    found.append(terminal)
        else:
            for terminal in candidate.iterdir():
                if (terminal / "MQL5").is_dir():
                    found.append(terminal)
    unique: list[Path] = []
    seen = set()
    for folder in found:
        resolved = folder.resolve()
        if resolved not in seen:
            seen.add(resolved)
            unique.append(resolved)
    return unique


def find_metaeditor_near(data_path: Path) -> Path | None:
    for parent in data_path.parents:
        if parent.name != "drive_c":
            continue
        for pattern in ("Program Files/**/metaeditor64.exe", "Program Files (x86)/**/metaeditor64.exe"):
            for path in parent.glob(pattern):
                if path.is_file():
                    return path
    return None


def find_metaeditor(explicit: str = "") -> Path | None:
    if explicit:
        path = Path(explicit).expanduser()
        return path if path.is_file() else None
    for name in ("METAEDITOR64", "METAEDITOR_PATH"):
        value = os.getenv(name, "")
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
        if root and Path(root).is_dir():
            for path in Path(root).glob("**/metaeditor64.exe"):
                return path
    return None


def expert_section() -> str:
    return f"<expert>\nname={EXPERT_NAME}\nflags=0\nwindow_num=0\n</expert>"


def ensure_template(text: str) -> str:
    section = expert_section()
    if "<expert>" in text:
        return re.sub(r"<expert>.*?</expert>", section, text, count=1, flags=re.DOTALL | re.IGNORECASE)
    if "</chart>" in text:
        return text.replace("</chart>", section + "\n</chart>", 1)
    return text.rstrip() + "\n" + section + "\n"


def compile_panel(metaeditor: Path | None, source: Path, log_file: Path) -> bool:
    if metaeditor is None:
        print("  MetaEditor64 tidak ditemukan; file .mq5 disalin, compile manual di MetaEditor.")
        return True
    command = [str(metaeditor), f"/compile:{source}", f"/log:{log_file}"]
    if platform_name() in {"Linux/Chromebook Wine", "macOS"}:
        wine = shutil.which("wine") or shutil.which("wine64")
        if wine:
            command = [wine] + command
    print("  Compile:", " ".join(command))
    result = subprocess.run(command, capture_output=True, text=True, timeout=240)
    if result.returncode != 0:
        print(f"  Compile exit {result.returncode}: {result.stdout.strip()} {result.stderr.strip()}".strip())
    return source.with_suffix(".ex5").exists()


def install(folder: Path, metaeditor: Path | None, dry_run: bool) -> int:
    experts = folder / "MQL5" / "Experts" / "Exelyn"
    template_target = folder / "MQL5" / "Profiles" / "Templates" / TEMPLATE_NAME
    print(f"  Panel  : {experts / PANEL.name}")
    print(f"  Template: {template_target}")
    if dry_run:
        return 0
    experts.mkdir(parents=True, exist_ok=True)
    template_target.parent.mkdir(parents=True, exist_ok=True)
    destination = experts / PANEL.name
    shutil.copy2(PANEL, destination)
    template = template_target.read_text(encoding="utf-8", errors="ignore") if template_target.exists() else TEMPLATE.read_text(encoding="utf-8")
    template_target.write_text(ensure_template(template), encoding="utf-8")
    compiled = compile_panel(metaeditor, destination, experts / "ExelynOfflineQuantAgent.log")
    if compiled and destination.with_suffix(".ex5").exists():
        print(f"  EA terkompilasi: {destination.with_suffix('.ex5')}")
    return 0 if compiled else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Install the Exelyn Offline Quant Agent in MetaTrader 5")
    parser.add_argument("--data-path", default="", help="MT5 data folder containing MQL5/")
    parser.add_argument("--metaeditor", default="", help="Path to metaeditor64.exe")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-compile", action="store_true")
    args = parser.parse_args(argv)
    if not PANEL.exists():
        print(f"Panel tidak ditemukan: {PANEL}", file=sys.stderr)
        return 1
    folders = find_data_folders(args.data_path)
    print(f"OS terdeteksi: {platform_name()}")
    if not folders:
        print("Folder data MT5 tidak ditemukan. Gunakan --data-path <folder> atau set MT5_DATA_PATH.")
        return 1
    metaeditor = None if args.no_compile else find_metaeditor(args.metaeditor)
    failures = 0
    for folder in folders:
        print(f"Install ke: {folder}")
        failures += install(folder, metaeditor, args.dry_run)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
