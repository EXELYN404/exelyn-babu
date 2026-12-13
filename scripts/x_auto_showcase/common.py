"""Shared helpers for the X showcase pipeline."""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHOWCASE_DIR = Path(__file__).resolve().parent
STATE_DIR = SHOWCASE_DIR / "state"
OUTPUT_DIR = SHOWCASE_DIR / "output"
BACKLOG_FILE = STATE_DIR / "feature_backlog.json"
HISTORY_FILE = STATE_DIR / "post_history.json"
LAST_COMMIT_FILE = STATE_DIR / "last_published_commit.txt"
LATEST_PROOF = OUTPUT_DIR / "latest_proof.png"
LATEST_DRAFT = OUTPUT_DIR / "latest_draft.json"
LATEST_CAPTURE = OUTPUT_DIR / "latest_capture.json"

DEFAULT_REPO_URL = "https://github.com/EXELYN404/exelyn-babu"
MAX_POSTS_PER_24H = 2
MIN_GAP_HOURS = 4

_SECRET_PATTERNS = [
    re.compile(r"(?i)\b(sk-[a-z0-9_-]{12,})\b"),
    re.compile(r"(?i)\b(ghp_[a-z0-9]{20,})\b"),
    re.compile(r"(?i)\b(github_pat_[a-z0-9_]{20,})\b"),
    re.compile(r"(?i)\b(xox[baprs]-[a-z0-9-]{10,})\b"),
    re.compile(r"(?i)\b(AIza[0-9A-Za-z_-]{20,})\b"),
    re.compile(r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}\b"),
    re.compile(r"(?i)\b((?:api[_-]?key|token|secret|password)\s*[:=]\s*)([^\s,;]{8,})"),
]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso_now() -> str:
    return now_utc().isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def ensure_dirs() -> None:
    for path in (STATE_DIR, OUTPUT_DIR, OUTPUT_DIR / "proofs"):
        path.mkdir(parents=True, exist_ok=True)


def read_json(path: Path, fallback):
    try:
        raw = path.read_text(encoding="utf-8").strip()
        return json.loads(raw) if raw else fallback
    except (OSError, json.JSONDecodeError):
        return fallback


def atomic_write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
        os.replace(temp_name, path)
    finally:
        try:
            os.unlink(temp_name)
        except OSError:
            pass


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(temp_name, path)
    finally:
        try:
            os.unlink(temp_name)
        except OSError:
            pass


def slugify(value: str, limit: int = 70) -> str:
    text = re.sub(r"[^a-z0-9]+", "-", str(value or "").lower()).strip("-")
    return (text[:limit].strip("-") or "feature")


def redact_secrets(text: str) -> str:
    value = str(text or "")
    for pattern in _SECRET_PATTERNS:
        if pattern.groups >= 2:
            value = pattern.sub(lambda match: f"{match.group(1)}<redacted>", value)
        else:
            value = pattern.sub("<redacted>", value)
    return value


def run_command(command: str, cwd: Path = ROOT, timeout: int = 90) -> tuple[int, str]:
    env = os.environ.copy()
    env.update({
        "NO_COLOR": "1",
        "FORCE_COLOR": "0",
        "TERM": "dumb",
        "PYTHONUNBUFFERED": "1",
        "EXELYN_SHOWCASE": "1",
    })
    completed = subprocess.run(
        command,
        cwd=str(cwd),
        shell=True,
        text=True,
        capture_output=True,
        timeout=timeout,
        env=env,
    )
    output = (completed.stdout or "") + (completed.stderr or "")
    return completed.returncode, redact_secrets(output).replace(str(cwd), ".")


def git_output(args: list[str], cwd: Path = ROOT, timeout: int = 20) -> str:
    try:
        completed = subprocess.run(
            ["git", *args],
            cwd=str(cwd),
            text=True,
            capture_output=True,
            timeout=timeout,
        )
        return completed.stdout.strip() if completed.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def repo_url() -> str:
    return os.environ.get("X_SHOWCASE_REPO_URL", DEFAULT_REPO_URL).rstrip("/")


def load_dotenv(path: Path = ROOT / ".env") -> None:
    """Load simple KEY=VALUE pairs without overriding the real environment."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        key, value = text.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value
