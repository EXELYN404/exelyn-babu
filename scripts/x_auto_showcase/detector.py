#!/usr/bin/env python3
"""Select the next showcase item and enforce the anti-spam schedule."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import timedelta
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from common import (  # noqa: E402
    BACKLOG_FILE,
    HISTORY_FILE,
    LAST_COMMIT_FILE,
    MAX_POSTS_PER_24H,
    MIN_GAP_HOURS,
    ROOT,
    atomic_write_json,
    atomic_write_text,
    ensure_dirs,
    git_output,
    iso_now,
    now_utc,
    parse_iso,
    read_json,
    slugify,
)

UPDATE_PATTERNS = {
    "Architecture & orchestration": [
        (r"\bmulti[- ]?agent\b", 6),
        (r"\bsub[- ]?agent\b", 5),
        (r"\bsubagent\b", 5),
        (r"\borchestrat", 5),
        (r"\bautonomous\b", 4),
        (r"\bplanning\b", 4),
        (r"\bmcp\b", 5),
        (r"\bmodel context protocol\b", 5),
        (r"\bcrew\b", 4),
        (r"\bkanban\b", 3),
        (r"\bdelegate\b", 3),
        (r"\bgoal mode\b", 4),
    ],
    "Zero-friction engine": [
        (r"\bfallback\b", 5),
        (r"\bfailover\b", 6),
        (r"\bauto[- ]?free\b", 5),
        (r"\bfree model", 4),
        (r"\bauto[- ]?route\b", 4),
        (r"\bauto[- ]?login\b", 5),
        (r"\bone[- ]?click\b", 4),
        (r"\binstaller\b", 3),
        (r"\bsetup wizard\b", 4),
        (r"\bzero[- ]config\b", 5),
        (r"\bprovider\b", 2),
    ],
    "Memory & skills": [
        (r"\bmemory\b", 6),
        (r"\bskill\b", 5),
        (r"\blearning loop\b", 6),
        (r"\bcurator\b", 5),
        (r"\bsession search\b", 5),
        (r"\brecall\b", 4),
        (r"\bknowledge\b", 4),
        (r"\blesson\b", 4),
        (r"\breview\b", 3),
    ],
    "Reliability": [
        (r"\bevidence\b", 6),
        (r"\bverification\b", 6),
        (r"\bgate\b", 4),
        (r"\breplay\b", 5),
        (r"\brecovery\b", 5),
        (r"\bretry\b", 4),
        (r"\bcheckpoint\b", 4),
        (r"\bconsisten", 3),
    ],
    "Performance & efficiency": [
        (r"\blatency\b", 6),
        (r"\bspeed\b", 4),
        (r"\bfaster\b", 4),
        (r"\bcache\b", 4),
        (r"\btoken\b", 3),
        (r"\bcontext compression\b", 6),
        (r"\bcompress", 4),
        (r"\bparallel\b", 4),
        (r"\bbenchmark\b", 4),
        (r"\bthroughput\b", 4),
        (r"\bprun", 3),
    ],
    "Execution & integrations": [
        (r"\bsandbox\b", 6),
        (r"\bbrowser\b", 5),
        (r"\bplaywright\b", 5),
        (r"\bpentest", 6),
        (r"\bsecurity scan\b", 5),
        (r"\bknowledge graph\b", 5),
        (r"\brepo map\b", 4),
        (r"\bsemantic index\b", 4),
        (r"\bimage\b", 3),
        (r"\bmedia\b", 3),
        (r"\btelegram\b", 5),
        (r"\bgateway\b", 4),
        (r"\bweb ui\b", 5),
        (r"\bworktree\b", 4),
        (r"\bcode exec", 4),
    ],
    "Interface & experience": [
        (r"\btui\b", 6),
        (r"\bterminal ui\b", 6),
        (r"\bcommand palette\b", 5),
        (r"\bdashboard\b", 5),
        (r"\btheme\b", 3),
        (r"\binterface\b", 3),
        (r"\bweb ui\b", 5),
        (r"\bux\b", 4),
    ],
    "Security": [
        (r"\bsecurity\b", 4),
        (r"\bpolicy\b", 4),
        (r"\bsandbox\b", 5),
        (r"\bsecret", 4),
        (r"\bpermission", 3),
        (r"\bguardrail", 4),
    ],
}

MINOR_PATTERNS = [
    r"\btypo\b", r"\blint", r"\bformat", r"\beslint\b", r"\bprettier\b",
    r"\bbump\b", r"\bdependenc", r"\bdeps\b", r"\bchore\b", r"\bdocs?\b",
    r"\breadme\b", r"\bcomment\b", r"\bwip\b", r"\bversion\b",
]

STRONG_PATHS = {
    "agent/": 2, "provider/": 2, "gateway/": 2, "tui/": 2, "ui/": 2,
    "mcp": 2, "scripts/benchmark": 2, "agent/skills": 2, "agent/crew": 2,
    "agent/autonomy": 2, "server/": 1, "public/": 1,
}
WEAK_PATHS = ("test/", "tests/", "docs/", "README", "package-lock", "node_modules/")


def load_history() -> list[dict]:
    raw = read_json(HISTORY_FILE, [])
    if isinstance(raw, dict):
        raw = raw.get("posts", [])
    return [item for item in raw if isinstance(item, dict)] if isinstance(raw, list) else []


def save_history(posts: list[dict]) -> None:
    ensure_dirs()
    atomic_write_json(HISTORY_FILE, {"schema_version": 1, "posts": posts})


def load_backlog() -> dict:
    raw = read_json(BACKLOG_FILE, {})
    if isinstance(raw, list):
        return {"schema_version": 1, "features": raw}
    if not isinstance(raw, dict):
        return {"schema_version": 1, "features": []}
    raw.setdefault("features", [])
    return raw


def save_backlog(payload: dict) -> None:
    ensure_dirs()
    atomic_write_json(BACKLOG_FILE, payload)


def post_times(posts: list[dict]) -> list:
    values = []
    for item in posts:
        parsed = parse_iso(item.get("posted_at"))
        if parsed:
            values.append(parsed)
    return sorted(values)


def rate_limit_status(now=None, history: list[dict] | None = None) -> dict:
    now = now or now_utc()
    posts = history if history is not None else load_history()
    times = post_times(posts)
    recent = [item for item in times if now - item < timedelta(hours=24)]
    last = times[-1] if times else None
    if len(recent) >= MAX_POSTS_PER_24H:
        oldest = min(recent)
        return {
            "allowed": False,
            "reason": f"daily limit reached: {len(recent)} posts in the last 24 hours",
            "next_allowed_at": (oldest + timedelta(hours=24)).isoformat(timespec="seconds"),
            "posts_last_24h": len(recent),
        }
    if last and now - last < timedelta(hours=MIN_GAP_HOURS):
        return {
            "allowed": False,
            "reason": f"minimum gap not reached: last post was {int((now - last).total_seconds() // 60)} minutes ago",
            "next_allowed_at": (last + timedelta(hours=MIN_GAP_HOURS)).isoformat(timespec="seconds"),
            "posts_last_24h": len(recent),
        }
    return {
        "allowed": True,
        "reason": "schedule allows a post",
        "next_allowed_at": None,
        "posts_last_24h": len(recent),
    }


def git_head() -> str:
    return git_output(["rev-parse", "HEAD"])


def read_last_commit() -> str:
    try:
        return LAST_COMMIT_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def write_last_commit(commit: str) -> None:
    ensure_dirs()
    atomic_write_text(LAST_COMMIT_FILE, f"{commit.strip()}\n")


def ensure_last_commit() -> str:
    current = read_last_commit()
    if current:
        return current
    head = git_head()
    if head:
        write_last_commit(head)
    return head


def _is_ancestor(commit: str) -> bool:
    result = subprocess.run(
        ["git", "merge-base", "--is-ancestor", commit, "HEAD"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    return result.returncode == 0


def _commit_records(since: str) -> list[dict]:
    if since and not _is_ancestor(since):
        return []
    if since:
        raw = git_output([
            "log", f"{since}..HEAD",
            "--pretty=format:%H%x1f%ad%x1f%s%x1f%b%x1e",
            "--date=iso-strict",
        ])
    else:
        raw = git_output([
            "log", "-n", "60",
            "--pretty=format:%H%x1f%ad%x1f%s%x1f%b%x1e",
            "--date=iso-strict",
        ])
    records = []
    for block in raw.split("\x1e"):
        parts = block.strip().split("\x1f")
        if len(parts) < 4:
            continue
        sha, date, subject, body = parts[0].strip(), parts[1].strip(), parts[2].strip(), parts[3].strip()
        if sha and subject:
            records.append({"sha": sha, "date": date, "subject": subject, "body": body})
    return records


def _commit_stats(sha: str) -> tuple[list[str], int, int]:
    raw = git_output(["show", "--numstat", "--format=", sha])
    paths, added, removed = [], 0, 0
    for line in raw.splitlines():
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        add, delete, path = parts[0], parts[1], parts[2]
        paths.append(path)
        try:
            added += int(add)
            removed += int(delete)
        except ValueError:
            pass
    return paths, added, removed


def classify_update(subject: str, body: str, paths: list[str], added: int, removed: int) -> dict:
    text = f"{subject}\n{body}".lower()
    if re.search(r"\b(mt5|metatrader|trading|remove|removed|retire|retired|deprecat|revert)\b", text):
        return {"major": False, "reason": "removal or retirement is not a new feature", "score": 0}
    scores = {}
    reasons = {}
    for category, patterns in UPDATE_PATTERNS.items():
        score = 0
        hits = []
        for pattern, weight in patterns:
            if re.search(pattern, text):
                score += weight
                hits.append(pattern.strip("\\b"))
        if score:
            scores[category] = score
            reasons[category] = hits
    path_text = " ".join(paths).lower()
    for prefix, weight in STRONG_PATHS.items():
        if prefix in path_text:
            for category in scores:
                scores[category] += weight
            if not scores:
                scores["Execution & integrations"] = weight
                reasons["Execution & integrations"] = [prefix]
            break

    minor_hit = next((pattern for pattern in MINOR_PATTERNS if re.search(pattern, text)), "")
    if re.search(r"^(feat|perf)(\(|:)", subject, re.I):
        for category in scores:
            scores[category] += 2
    elif re.search(r"^refactor(\(|:)", subject, re.I):
        for category in scores:
            scores[category] += 1
    elif re.search(r"^(chore|docs?|test|build|ci)(\(|:)", subject, re.I):
        for category in scores:
            scores[category] -= 4
    if minor_hit and not re.search(r"^(feat|perf)(\(|:)", subject, re.I):
        for category in scores:
            scores[category] -= 3

    if not scores:
        return {"major": False, "reason": "no high-impact feature category matched", "score": 0}

    category, score = max(scores.items(), key=lambda item: item[1])
    size = added + removed
    if score < 4:
        return {"major": False, "reason": f"score too low ({score}) for {category}", "score": score}
    if size < 8 and not re.search(r"^(feat|perf)(\(|:)", subject, re.I):
        return {"major": False, "reason": f"diff too small ({size} changed lines)", "score": score}
    if re.search(r"^fix(\(|:)", subject, re.I) and score < 8:
        return {"major": False, "reason": "small fix, not a high-impact update", "score": score}
    return {
        "major": True,
        "category": category,
        "score": score,
        "reasons": reasons.get(category, []),
        "minor_signal": minor_hit,
    }


def detect_major_update(last_commit: str | None = None) -> dict | None:
    since = last_commit if last_commit is not None else ensure_last_commit()
    if since == git_head():
        return None
    candidates = []
    for record in _commit_records(since):
        paths, added, removed = _commit_stats(record["sha"])
        verdict = classify_update(record["subject"], record["body"], paths, added, removed)
        if not verdict.get("major"):
            continue
        title = re.sub(
            r"^(feat|perf|refactor|fix)(\([^)]+\))?:\s*",
            "",
            record["subject"],
            flags=re.I,
        ).strip()
        summary = record["body"].splitlines()[0].strip() if record["body"] else record["subject"]
        candidates.append({
            "id": f"update-{record['sha'][:12]}",
            "title": title[:110] or record["subject"][:110],
            "category": verdict["category"],
            "summary": summary[:420],
            "target_demo_command_or_url": f"git show --stat --oneline {record['sha']}",
            "priority": 200 + int(verdict["score"]),
            "status": "pending",
            "source": "update",
            "evidence": paths[:12],
            "commit": record["sha"],
            "commit_date": record["date"],
            "score": verdict["score"],
            "reasons": verdict["reasons"],
            "created_at": iso_now(),
            "published_at": None,
        })
    if not candidates:
        return None
    candidates.sort(key=lambda item: (item["score"], item["commit_date"]), reverse=True)
    return candidates[0]


def published_ids(history: list[dict] | None = None) -> set[str]:
    posts = history if history is not None else load_history()
    return {str(item.get("id")) for item in posts if item.get("id")}


def select_backlog_item(history: list[dict] | None = None) -> dict | None:
    payload = load_backlog()
    seen = published_ids(history)
    pending = [
        item for item in payload.get("features", [])
        if item.get("status") == "pending" and item.get("id") not in seen
    ]
    pending.sort(key=lambda item: (-int(item.get("priority", 0)), item.get("title", "")))
    return pending[0] if pending else None


def select_next(mode: str = "auto", ignore_rate_limit: bool = False) -> dict:
    status = rate_limit_status()
    if not status["allowed"] and not ignore_rate_limit:
        return {"ok": True, "skipped": True, "reason": status["reason"], "rate_limit": status}
    update = None
    if mode in ("auto", "update"):
        update = detect_major_update()
    if update:
        return {"ok": True, "skipped": False, "kind": "update", "feature": update, "rate_limit": status}
    if mode == "update":
        return {"ok": True, "skipped": True, "reason": "no high-impact update found", "rate_limit": status}
    backlog = select_backlog_item()
    if backlog:
        return {"ok": True, "skipped": False, "kind": "backlog", "feature": backlog, "rate_limit": status}
    return {"ok": True, "skipped": True, "reason": "no update and no pending backlog item", "rate_limit": status}


def mark_published(feature: dict, tweet: dict, proof_path: str, now=None) -> dict:
    now = now or now_utc()
    posts = load_history()
    entry = {
        "id": feature.get("id"),
        "title": feature.get("title"),
        "category": feature.get("category"),
        "source": feature.get("source", "backlog"),
        "commit": feature.get("commit"),
        "tweet_id": tweet.get("tweet_id"),
        "reply_id": tweet.get("reply_id"),
        "posted_at": now.isoformat(timespec="seconds"),
        "image": proof_path,
        "reply_error": tweet.get("reply_error"),
    }
    posts = [item for item in posts if item.get("id") != entry["id"]]
    posts.append(entry)
    save_history(posts)

    if feature.get("source") != "update":
        payload = load_backlog()
        for item in payload.get("features", []):
            if item.get("id") == feature.get("id"):
                item["status"] = "published"
                item["published_at"] = entry["posted_at"]
                break
        save_backlog(payload)
    elif feature.get("commit"):
        write_last_commit(feature["commit"])
    return entry


def main() -> int:
    parser = argparse.ArgumentParser(description="Select the next X showcase item.")
    parser.add_argument("--mode", choices=["auto", "backlog", "update"], default="auto")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--select", action="store_true")
    parser.add_argument("--check-rate", action="store_true")
    parser.add_argument("--detect-update", action="store_true")
    parser.add_argument("--list-backlog", action="store_true")
    parser.add_argument("--init-last-commit", action="store_true")
    parser.add_argument("--ignore-rate-limit", action="store_true")
    args = parser.parse_args()

    if args.init_last_commit:
        head = git_head()
        if head:
            write_last_commit(head)
        print(json.dumps({"last_published_commit": head}, indent=2))
        return 0
    if args.check_rate:
        status = rate_limit_status()
        print(json.dumps(status, indent=2))
        return 0
    if args.detect_update:
        update = detect_major_update()
        print(json.dumps(update, indent=2, ensure_ascii=False) if update else "null")
        return 0
    if args.list_backlog:
        payload = load_backlog()
        print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0

    result = select_next(args.mode, ignore_rate_limit=args.ignore_rate_limit)
    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    if result.get("skipped"):
        print(f"skip: {result.get('reason')}")
        return 0
    feature = result["feature"]
    print(f"{result['kind']}: {feature['id']} — {feature['title']}")
    print(f"demo: {feature['target_demo_command_or_url']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
