#!/usr/bin/env python3
"""Guided MetaTrader 5 setup for Exelyn.

Two modes are offered:

* ``ai``    - install the visual panel and write the local bridge settings.
* ``local`` - install the standalone offline EA, with no Python bridge.

The wizard keeps secrets out of the terminal output and updates ``.env`` for
the user, so no manual file editing is required.
"""

from __future__ import annotations

import argparse
import getpass
import os
import re
import shutil
import sys
import time
from pathlib import Path

try:
    from . import install_mt5_oneshot, install_offline_agent, setup_mt5_panel
except ImportError:  # direct script execution
    import install_mt5_oneshot
    import install_offline_agent
    import setup_mt5_panel

PACKAGE_DIR = Path(__file__).resolve().parent
ROOT = PACKAGE_DIR.parents[1]
DEFAULT_ENV_FILE = ROOT / ".env"
PANEL = PACKAGE_DIR / "mql5" / "ExelynTradingPanel.mq5"

DEFAULTS = {
    "symbol": "XAUUSD",
    "risk": "0.5",
    "max_positions": "1",
    "max_spread": "50",
    "api_host": "127.0.0.1",
    "api_port": "8765",
    "magic": "202699",
}

BANNER = """
  EXELYN · TRADING SETUP
  ======================
  1. Trading AI     panel + analisis + agent
  2. Trading Local  EA offline di MT5, tanpa Python
"""


def say(message: str = "") -> None:
    print(message)


def ask(label: str, default: str = "", secret: bool = False, noninteractive: bool = False) -> str:
    if noninteractive:
        return default
    try:
        value = getpass.getpass(f"{label}: ") if secret else input(f"{label}: ")
    except EOFError:
        return default
    value = value.strip()
    return value or default


def ask_yes(label: str, default: bool = True, noninteractive: bool = False) -> bool:
    if noninteractive:
        return default
    hint = "Y/n" if default else "y/N"
    value = ask(f"{label} [{hint}]", "y" if default else "n", noninteractive=False).lower()
    if value in {"y", "ya", "yes", "1", "true"}:
        return True
    if value in {"n", "tidak", "no", "0", "false"}:
        return False
    return default


def env_value(value: object) -> str:
    text = str(value if value is not None else "")
    if text == "":
        return ""
    if re.search(r"[\s#\"']", text):
        return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return text


def update_env_file(path: Path, updates: dict[str, object], dry_run: bool = False) -> None:
    planned = {key: env_value(value) for key, value in updates.items()}
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    remaining = dict(planned)
    output: list[str] = []
    for line in lines:
        match = re.match(r"^([^#=\s][^=]*)=(.*)$", line)
        if not match:
            output.append(line)
            continue
        key = match.group(1).strip()
        if key in remaining:
            output.append(f"{key}={remaining.pop(key)}")
        else:
            output.append(line)
    if remaining:
        if output and output[-1].strip():
            output.append("")
        output.append("# ─── Trading Agent (MetaTrader 5) ─────────────────────────")
        for key, value in remaining.items():
            output.append(f"{key}={value}")
    if dry_run:
        say("  Perubahan .env yang akan ditulis:")
        for key, value in planned.items():
            shown = "<disembunyikan>" if key == "MT5_PASSWORD" and value else value
            say(f"    {key}={shown}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(output).rstrip() + "\n", encoding="utf-8")
    try:
        path.chmod(0o600)
    except OSError:
        pass
    say(f"  Konfigurasi disimpan: {path}")


def pick_folder(folders: list[Path], noninteractive: bool) -> Path:
    folders = sorted(folders, key=lambda item: item.stat().st_mtime, reverse=True)
    if len(folders) == 1 or noninteractive:
        return folders[0]
    say("\n  Folder MT5 ditemukan:")
    for index, folder in enumerate(folders, 1):
        say(f"    {index}. {folder}")
    picked = ask(f"  Pilih folder [1-{len(folders)}]", "1", noninteractive=False)
    try:
        return folders[max(0, min(len(folders) - 1, int(picked) - 1))]
    except ValueError:
        return folders[0]


def choose_data_folder(explicit: str, noninteractive: bool) -> Path | None:
    if explicit:
        folders = install_offline_agent.find_data_folders(explicit)
        if folders:
            chosen = pick_folder(folders, noninteractive)
            say(f"  Folder MT5: {chosen}")
            return chosen
        say(f"  Path tidak berisi folder MQL5: {explicit}")
        return None

    folders = install_offline_agent.find_data_folders("")
    if folders:
        chosen = pick_folder(folders, noninteractive)
        say(f"  Folder MT5: {chosen}")
        return chosen
    if noninteractive:
        say("  Folder data MT5 tidak ditemukan.")
        return None

    say("")
    say("  MT5 belum terdeteksi otomatis.")
    say("  Buka MetaTrader 5, login akun demo, lalu kembali ke sini.")
    say("  Wizard akan mencari folder MT5 sendiri; tidak perlu tahu path-nya.")
    for attempt in range(3):
        say("")
        say("  [Enter] cari lagi   [m] path manual   [b] batal")
        choice = ask("  Pilihan", "", noninteractive=False).strip().lower()
        if choice in {"b", "batal", "q", "quit"}:
            return None
        if choice in {"m", "manual", "path"}:
            entered = ask("  Path folder data MT5 (berisi MQL5)", "")
            if entered:
                folders = install_offline_agent.find_data_folders(entered)
                if folders:
                    chosen = pick_folder(folders, noninteractive)
                    say(f"  Folder MT5: {chosen}")
                    return chosen
                say("  Path itu belum berisi folder MQL5.")
            continue
        say("  Mencari MT5...")
        for _ in range(10):
            time.sleep(1)
            folders = install_offline_agent.find_data_folders("")
            if folders:
                chosen = pick_folder(folders, noninteractive)
                say(f"\n  Folder MT5: {chosen}")
                return chosen
            print(".", end="", flush=True)
        print("")
        if attempt < 2:
            say("  Belum ditemukan. Pastikan MT5 sudah terbuka dan login demo.")
    say("  MT5 belum ditemukan. Jalankan lagi setelah terminal MT5 terbuka.")
    return None


def choose_mode(mode: str, noninteractive: bool) -> str:
    if mode:
        return mode
    say(BANNER)
    picked = ask("  Pilih mode [1/2]", "1", noninteractive=noninteractive).lower()
    return "local" if picked in {"2", "local", "offline"} else "ai"


def configure_panel(panel: Path, dry_run: bool) -> None:
    if dry_run:
        say(f"  Panel akan memakai AgentWorkingDir={ROOT} dan PythonExecutable={sys.executable}")
        return
    setup_mt5_panel.update_panel(panel, ROOT, sys.executable)


def run_ai(args: argparse.Namespace, data_path: Path, metaeditor: Path | None) -> int:
    noninteractive = args.yes
    say("\n  Mode: Trading AI")
    say("  Panel akan terhubung ke server lokal Exelyn di 127.0.0.1:8765.")
    say("")

    already_logged_in = ask_yes("  Sudah login akun demo di terminal MT5?", True, noninteractive)
    login = "0"
    password = ""
    server = ""
    if not already_logged_in:
        login = ask("  MT5 login demo", "", noninteractive=noninteractive) or "0"
        password = ask("  MT5 password", "", secret=True, noninteractive=noninteractive)
        server = ask("  MT5 server", "", noninteractive=noninteractive)

    symbol = ask("  Simbol chart", DEFAULTS["symbol"], noninteractive=noninteractive).upper()
    risk = ask("  Risiko per trade (%)", DEFAULTS["risk"], noninteractive=noninteractive)
    max_positions = ask("  Maksimal posisi terbuka", DEFAULTS["max_positions"], noninteractive=noninteractive)
    max_spread = ask("  Maksimal spread (poin)", DEFAULTS["max_spread"], noninteractive=noninteractive)
    allow_execution = ask_yes("  Izinkan eksekusi order di akun demo?", False, noninteractive)

    updates = {
        "DEFAULT_AGENT_MODE": "coding",
        "ENABLE_TRADING_AGENT": "false",
        "MT5_MAGIC": DEFAULTS["magic"],
        "MT5_MAX_RISK_PCT": risk,
        "MT5_MAX_OPEN_TRADES": max_positions,
        "MT5_MAX_SPREAD": max_spread,
        "MT5_ALLOW_LIVE_EXECUTION": "true" if allow_execution else "false",
        "MT5_API_HOST": DEFAULTS["api_host"],
        "MT5_API_PORT": DEFAULTS["api_port"],
        "EXELYN_TRADING_AUTOSTART_API": "1",
        "MT5_PYTHON": sys.executable,
    }
    if already_logged_in:
        updates["MT5_LOGIN"] = "0"
    else:
        updates.update({"MT5_LOGIN": login, "MT5_PASSWORD": password, "MT5_SERVER": server})
    env_path = Path(args.env_file).expanduser()
    example = ROOT / ".env.example"
    if not env_path.exists() and example.exists() and not args.dry_run:
        env_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(example, env_path)
    update_env_file(env_path, updates, dry_run=args.dry_run)

    panel = Path(args.panel).expanduser() if args.panel else PANEL
    if not panel.exists():
        say(f"  Panel tidak ditemukan: {panel}")
        return 1
    configure_panel(panel, args.dry_run)
    if args.dry_run:
        say(f"  Panel akan disalin ke: {data_path / 'MQL5' / 'Experts' / 'Exelyn' / panel.name}")
        return 0
    result = install_mt5_oneshot.install(
        data_path,
        metaeditor,
        dry_run=False,
        panel=panel,
        template=install_mt5_oneshot.TEMPLATE,
    )
    if result != 0:
        say("  Panel belum terkompilasi. Buka MetaEditor dan compile manual.")
        return result
    say("\n  Trading AI siap.")
    say("  1. Buka MT5 > Navigator > Expert Advisors > Exelyn > ExelynTradingPanel.")
    say(f"  2. Attach ke chart {symbol}; gunakan InpSymbol={symbol}.")
    say("  3. Izinkan WebRequest http://127.0.0.1:8765 di Tools > Options > Expert Advisors.")
    runner = "python" if os.name == "nt" else "python3"
    say(f"  4. Jalankan: {runner} main.py --agent trading")
    say("  5. Klik ANALISA & GAMBAR di panel.")
    if allow_execution:
        say("  Catatan: eksekusi demo aktif. Mulai dari InpAutoTrade=false.")
    else:
        say("  Catatan: eksekusi masih read-only. Aktifkan nanti setelah analisis benar.")
    return 0


def run_local(args: argparse.Namespace, data_path: Path, metaeditor: Path | None) -> int:
    noninteractive = args.yes
    say("\n  Mode: Trading Local")
    say("  EA offline berjalan penuh di MT5; tidak perlu Python atau API key.")
    if args.dry_run:
        say(f"  EA akan disalin ke: {data_path / 'MQL5' / 'Experts' / 'Exelyn'}")
        return 0
    result = install_offline_agent.install(data_path, metaeditor, dry_run=False)
    if result != 0:
        say("  EA belum terkompilasi. Buka MetaEditor dan compile manual.")
        return result
    say("\n  Trading Local siap.")
    say("  1. Buka MT5 > Navigator > Expert Advisors > Exelyn > ExelynOfflineQuantAgent.")
    say("  2. Attach ke chart dan aktifkan Algo Trading.")
    say("  3. Klik ANALISA & GAMBAR di panel EA.")
    say("  4. Gunakan MODE: ANALISIS ONLY sampai hasil analisis terasa benar.")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Guided MetaTrader 5 setup for Exelyn")
    parser.add_argument("--mode", choices=("ai", "local"), help="Trading AI atau Trading Local")
    parser.add_argument("--yes", action="store_true", help="Non-interactive; pakai nilai default")
    parser.add_argument("--data-path", default="", help="Folder data MT5 yang berisi MQL5/")
    parser.add_argument("--metaeditor", default="", help="Path metaeditor64.exe")
    parser.add_argument("--panel", default="", help=argparse.SUPPRESS)
    parser.add_argument("--env-file", default=str(DEFAULT_ENV_FILE), help=argparse.SUPPRESS)
    parser.add_argument("--dry-run", action="store_true", help="Tampilkan rencana tanpa menulis")
    parser.add_argument("--no-compile", action="store_true", help="Salin .mq5 tanpa compile")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    mode = choose_mode(args.mode, args.yes)
    data_path = choose_data_folder(args.data_path, args.yes)
    if data_path is None:
        return 1
    metaeditor = None if args.no_compile else install_offline_agent.find_metaeditor(args.metaeditor)
    if metaeditor is None and not args.no_compile:
        metaeditor = install_offline_agent.find_metaeditor_near(data_path)
    say(f"  MT5 data: {data_path}")
    if metaeditor:
        say(f"  MetaEditor: {metaeditor}")
    else:
        say("  MetaEditor: tidak ditemukan; .mq5 akan disalin untuk compile manual.")
    if mode == "local":
        return run_local(args, data_path, metaeditor)
    return run_ai(args, data_path, metaeditor)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        say("\n  Dibatalkan.")
        raise SystemExit(130)
