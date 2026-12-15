#!/usr/bin/env python3
"""Drive the real TUI as a user through a PTY and capture the final screen.

This is intentionally a development tool, not a unit test: it starts
`node main.js`, types a prompt, waits for the screen to settle, and writes the
screen log to disk. Use it when a change must be proven from the user-facing TUI.
"""

import argparse
import fcntl
import os
import pty
import re
import select
import struct
import sys
import termios
import time

try:
    import pyte
except ImportError:  # pragma: no cover - fallback for minimal environments
    pyte = None

ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def plain(raw: bytes) -> str:
    return ANSI.sub("", raw.decode("utf-8", "replace"))


def run(prompt: str, cwd: str, idle: float, max_wait: float, rows: int, cols: int):
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    env = os.environ.copy()
    env.update({"TERM": "xterm-256color", "EXELYN_AMBIENT": "0"})
    pid = os.fork()
    if pid == 0:
        os.setsid()
        os.dup2(slave, 0)
        os.dup2(slave, 1)
        os.dup2(slave, 2)
        os.close(master)
        os.chdir(cwd)
        os.execvpe("node", ["node", os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "main.js"))], env)
    os.close(slave)

    screen = pyte.Screen(cols, rows) if pyte else None
    stream = pyte.Stream(screen) if pyte else None
    raw = bytearray()

    def read_for(seconds: float):
        end = time.time() + seconds
        while time.time() < end:
            ready, _, _ = select.select([master], [], [], 0.2)
            if not ready:
                continue
            try:
                chunk = os.read(master, 65536)
            except OSError:
                return
            if not chunk:
                return
            raw.extend(chunk)
            if stream:
                stream.feed(chunk.decode("utf-8", "replace"))

    def display() -> str:
        if screen:
            return "\n".join(screen.display)
        return plain(bytes(raw))

    read_for(6.0)
    os.write(master, prompt.encode() + b"\r")
    last = None
    stable_since = None
    started = time.time()
    while time.time() - started < max_wait:
        read_for(1.0)
        current = display()
        if current == last:
            if stable_since is None:
                stable_since = time.time()
            elif time.time() - stable_since >= idle:
                break
        else:
            last = current
            stable_since = None
    result = display()
    os.write(master, b"\x1b")
    read_for(0.8)
    os.write(master, b"/exit\r")
    read_for(3.0)
    try:
        os.close(master)
    except OSError:
        pass
    try:
        done, _ = os.waitpid(pid, os.WNOHANG)
        if done == 0:
            os.kill(pid, 15)
            time.sleep(0.3)
            os.waitpid(pid, 0)
    except OSError:
        pass
    return result, bytes(raw)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("prompt", help="user message to type into the TUI")
    parser.add_argument("--cwd", default=os.getcwd())
    parser.add_argument("--idle", type=float, default=8.0)
    parser.add_argument("--max-wait", type=float, default=180.0)
    parser.add_argument("--rows", type=int, default=50)
    parser.add_argument("--cols", type=int, default=150)
    parser.add_argument("--screen-log", default="/tmp/exelyn-tui-screen.log")
    parser.add_argument("--raw-log", default="/tmp/exelyn-tui-raw.log")
    args = parser.parse_args()

    screen, raw = run(args.prompt, os.path.abspath(args.cwd), args.idle, args.max_wait, args.rows, args.cols)
    with open(args.screen_log, "w", encoding="utf-8") as handle:
        handle.write(screen)
    with open(args.raw_log, "wb") as handle:
        handle.write(raw)
    print(screen)
    print(f"\n[screen] {args.screen_log}\n[raw] {args.raw_log}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
