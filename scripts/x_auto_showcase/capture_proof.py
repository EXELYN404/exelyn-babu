#!/usr/bin/env python3
"""Render a real feature demo into a 1280x720 proof image."""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import textwrap
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from common import (  # noqa: E402
    LATEST_CAPTURE,
    LATEST_PROOF,
    OUTPUT_DIR,
    ROOT,
    atomic_write_json,
    ensure_dirs,
    iso_now,
    read_json,
    redact_secrets,
    run_command,
)

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
WIDTH = 1280
HEIGHT = 720


class CaptureError(RuntimeError):
    pass


def clean_output(text: str) -> str:
    value = ANSI.sub("", str(text or "")).replace("\r\n", "\n").replace("\r", "\n")
    value = redact_secrets(value).replace(str(ROOT), ".")
    return value.strip("\n")


def load_feature(feature_id: str | None, feature_json: str | None) -> dict:
    if feature_json:
        text = feature_json.strip()
        if text.startswith("{"):
            return json.loads(text)
        candidate = Path(text)
        if candidate.exists():
            return json.loads(candidate.read_text(encoding="utf-8"))
        raise CaptureError(f"feature JSON file not found: {text}")
    if not feature_id:
        raise CaptureError("provide --feature-id or --feature-json")
    payload = read_json(SCRIPT_DIR / "state" / "feature_backlog.json", {})
    for item in payload.get("features", []):
        if item.get("id") == feature_id:
            return item
    raise CaptureError(f"feature not found: {feature_id}")


def terminal_html(feature: dict, command: str, output: str, exit_code: int) -> str:
    title = html.escape(str(feature.get("title", "Feature proof")))
    category = html.escape(str(feature.get("category", "Repository feature")))
    command_text = html.escape(command)
    output_text = html.escape(output or "(no output)")
    status = "exit 0" if exit_code == 0 else f"exit {exit_code}"
    status_class = "ok" if exit_code == 0 else "warn"
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; width: {WIDTH}px; height: {HEIGHT}px; overflow: hidden; }}
  body {{
    background: radial-gradient(circle at 18% 0%, #17233a 0%, #0b1018 46%, #070a10 100%);
    color: #d7e2f0;
    font-family: "DejaVu Sans Mono", "SFMono-Regular", Consolas, monospace;
  }}
  .frame {{
    width: {WIDTH - 72}px; height: {HEIGHT - 72}px; margin: 36px;
    border: 1px solid #26344a; border-radius: 14px; overflow: hidden;
    background: #0d131d; box-shadow: 0 24px 80px rgba(0,0,0,.55);
  }}
  .bar {{
    height: 44px; display: flex; align-items: center; gap: 10px;
    padding: 0 18px; background: #111a27; border-bottom: 1px solid #233149;
  }}
  .dot {{ width: 10px; height: 10px; border-radius: 50%; display: inline-block; }}
  .red {{ background: #ff6b6b; }} .amber {{ background: #ffd166; }} .green {{ background: #5ee2a0; }}
  .bar-title {{ color: #8fa4bf; font-size: 13px; margin-left: 8px; letter-spacing: .02em; }}
  .badge {{
    margin-left: auto; color: #9fb3cc; border: 1px solid #2b3d57; border-radius: 999px;
    padding: 4px 10px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase;
  }}
  .content {{ padding: 24px 28px 20px; }}
  .kicker {{ color: #6ee7b7; font-size: 12px; letter-spacing: .16em; text-transform: uppercase; }}
  h1 {{ margin: 7px 0 4px; font-size: 25px; line-height: 1.2; color: #f4f8ff; font-weight: 650; }}
  .meta {{ color: #8fa4bf; font-size: 12px; margin-bottom: 17px; }}
  .meta span {{ color: #b9c9db; }}
  .cmd {{
    background: #0a1019; border: 1px solid #233149; border-left: 3px solid #6ee7b7;
    border-radius: 8px; padding: 11px 14px; color: #c7f9e5; font-size: 13px;
    white-space: pre-wrap; overflow-wrap: anywhere;
  }}
  .prompt {{ color: #6ee7b7; }}
  .out {{
    margin-top: 12px; height: 388px; overflow: hidden; background: #080d15;
    border: 1px solid #1d2a3d; border-radius: 8px; padding: 14px 16px;
    color: #c7d3e2; font-size: 11.5px; line-height: 1.45; white-space: pre-wrap;
    overflow-wrap: anywhere;
  }}
  .status {{ color: #6ee7b7; }} .status.warn {{ color: #ffd166; }}
  .foot {{ display: flex; justify-content: space-between; color: #61758d; font-size: 11px; margin-top: 9px; }}
  .brand {{ color: #8fa4bf; }}
</style>
</head>
<body>
  <div class="frame">
    <div class="bar">
      <span class="dot red"></span><span class="dot amber"></span><span class="dot green"></span>
      <span class="bar-title">exelyn-babu — live proof</span>
      <span class="badge">real output</span>
    </div>
    <div class="content">
      <div class="kicker">EXELYN // FEATURE PROOF</div>
      <h1>{title}</h1>
      <div class="meta">{category} &nbsp;·&nbsp; <span>EXELYN404/exelyn-babu</span> &nbsp;·&nbsp; {stamp}</div>
      <div class="cmd"><span class="prompt">$</span> {command_text}</div>
      <div class="out">{output_text}</div>
      <div class="foot"><span class="brand">terminal-native coding agent</span><span class="status {status_class}">{status}</span></div>
    </div>
  </div>
</body>
</html>"""


def _screenshot_html(markup: str, output: Path) -> None:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise CaptureError("playwright is not installed") from exc
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--no-sandbox"])
        try:
            page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
            page.set_content(markup, wait_until="load")
            page.wait_for_timeout(180)
            page.screenshot(path=str(output), type="png", full_page=False)
        finally:
            browser.close()


def _screenshot_url(url: str, output: Path) -> None:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise CaptureError("playwright is not installed") from exc
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--no-sandbox"])
        try:
            page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
            page.goto(url, wait_until="networkidle", timeout=30000)
            page.wait_for_timeout(250)
            page.screenshot(path=str(output), type="png", full_page=False)
        finally:
            browser.close()


def _font(size: int):
    from PIL import ImageFont
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _pillow_fallback(feature: dict, command: str, output: str, exit_code: int, path: Path) -> None:
    from PIL import Image, ImageDraw
    image = Image.new("RGB", (WIDTH, HEIGHT), "#080d15")
    draw = ImageDraw.Draw(image)
    title_font = _font(24)
    body_font = _font(17)
    small_font = _font(13)
    draw.rectangle([0, 0, WIDTH, 70], fill="#111a27")
    draw.text((28, 22), "EXELYN // LIVE FEATURE PROOF", fill="#6ee7b7", font=small_font)
    draw.text((28, 82), str(feature.get("title", "Feature proof"))[:80], fill="#f4f8ff", font=title_font)
    draw.text((28, 120), str(feature.get("category", ""))[:80], fill="#8fa4bf", font=small_font)
    draw.text((28, 154), f"$ {command}"[:118], fill="#c7f9e5", font=body_font)
    wrapped = []
    for line in (output or "(no output)").splitlines():
        wrapped.extend(textwrap.wrap(line, width=116) or [""])
    y = 192
    for line in wrapped[:22]:
        draw.text((28, y), line[:120], fill="#c7d3e2", font=body_font)
        y += 22
    draw.text((28, HEIGHT - 36), f"exit {exit_code} · EXELYN404/exelyn-babu", fill="#61758d", font=small_font)
    image.save(path, "PNG")


def _validate_image(path: Path) -> dict:
    try:
        from PIL import Image
    except ImportError as exc:
        raise CaptureError("pillow is not installed") from exc
    with Image.open(path) as image:
        width, height = image.size
        if (width, height) != (WIDTH, HEIGHT):
            resized = image.convert("RGB").resize((WIDTH, HEIGHT))
            resized.save(path, "PNG")
            width, height = resized.size
    size = path.stat().st_size
    if size < 8000:
        raise CaptureError(f"proof image is unexpectedly small: {size} bytes")
    return {"width": width, "height": height, "bytes": size}


def capture(feature: dict, output_path: Path = LATEST_PROOF, command_override: str = "", url_override: str = "", timeout: int = 90) -> dict:
    ensure_dirs()
    target = url_override or command_override or str(feature.get("target_demo_command_or_url", "")).strip()
    if not target:
        raise CaptureError("feature has no demo command or URL")
    output_path.parent.mkdir(parents=True, exist_ok=True)

    mode = "url" if target.startswith(("http://", "https://", "file://")) else "terminal"
    command = target
    exit_code = 0
    output = ""
    if mode == "terminal":
        try:
            exit_code, output = run_command(target, cwd=ROOT, timeout=timeout)
        except Exception as exc:  # timeout or process failure still gets a proof image
            exit_code = 1
            output = f"demo command failed: {exc}"
        output = clean_output(output)[-12000:]
        markup = terminal_html(feature, command, output, exit_code)
        try:
            _screenshot_html(markup, output_path)
        except Exception:
            _pillow_fallback(feature, command, output, exit_code, output_path)
    else:
        try:
            _screenshot_url(target, output_path)
        except Exception as exc:
            raise CaptureError(f"could not screenshot {target}: {exc}") from exc
        output = f"Screenshot captured from {target}"

    metadata = _validate_image(output_path)
    archive = OUTPUT_DIR / "proofs" / f"{datetime.now(timezone.utc).strftime('%Y%m%d')}-{feature.get('id', 'feature')}.png"
    archive.parent.mkdir(parents=True, exist_ok=True)
    archive.write_bytes(output_path.read_bytes())
    result = {
        "ok": True,
        "feature_id": feature.get("id"),
        "title": feature.get("title"),
        "mode": mode,
        "command": command,
        "exit_code": exit_code,
        "output_excerpt": output[-1200:],
        "proof": str(output_path.relative_to(ROOT)),
        "archive": str(archive.relative_to(ROOT)),
        "captured_at": iso_now(),
        **metadata,
    }
    atomic_write_json(LATEST_CAPTURE, result)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Capture a real screenshot proof for a showcase feature.")
    parser.add_argument("--feature-id")
    parser.add_argument("--feature-json")
    parser.add_argument("--command", default="")
    parser.add_argument("--url", default="")
    parser.add_argument("--output", default=str(LATEST_PROOF))
    parser.add_argument("--timeout", type=int, default=90)
    args = parser.parse_args()
    try:
        feature = load_feature(args.feature_id, args.feature_json)
        result = capture(
            feature,
            output_path=Path(args.output),
            command_override=args.command,
            url_override=args.url,
            timeout=args.timeout,
        )
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, indent=2))
        return 1
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
