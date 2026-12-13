#!/usr/bin/env python3
"""Scan the repository and build the scheduled showcase backlog."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from common import (  # noqa: E402
    BACKLOG_FILE,
    ROOT,
    ensure_dirs,
    git_output,
    iso_now,
    read_json,
    slugify,
    atomic_write_json,
)

CATALOG = [
    {
        "title": "Durable autonomy",
        "category": "Architecture & orchestration",
        "priority": 100,
        "summary": "Jobs, Kanban cards, cron runs, batches, and subagents live in local memory, so queued work survives a restart and can still be steered or cancelled.",
        "evidence": ["agent/command_jobs.js", "agent/batch.js", "agent/cron.js", "agent/agents.js", "agent/goals.js"],
        "demo": "feat-durable-autonomy",
    },
    {
        "title": "Multi-agent crew",
        "category": "Architecture & orchestration",
        "priority": 98,
        "summary": "A planner, architect, researcher, builder, and QA reviewer share one project brief and return structured handoffs instead of one long chat.",
        "evidence": ["agent/crew/index.js", "agent/crew/ProjectManagerAgent.js", "agent/roles/planner.js", "agent/roles/verifier.js"],
        "demo": "feat-multi-agent-crew",
    },
    {
        "title": "Background learning loop",
        "category": "Memory & skills",
        "priority": 96,
        "summary": "After a turn finishes, a background reviewer turns durable lessons into memory entries and class-level skill updates without interrupting the conversation.",
        "evidence": ["agent/background_review.js", "agent/curator.js", "agent/skill_store.js", "agent/skills.js"],
        "demo": "feat-background-learning-loop",
    },
    {
        "title": "Evidence gate",
        "category": "Reliability",
        "priority": 94,
        "summary": "Mutations, verification, and sources are recorded in one ledger, and the final answer is rejected when it claims success after a failed check.",
        "evidence": ["agent/evidence.js", "agent/modern_loop.js", "agent/judge.js"],
        "demo": "feat-evidence-gate",
    },
    {
        "title": "Predictive provider failover",
        "category": "Zero-friction engine",
        "priority": 92,
        "summary": "The router watches rate limits, first-token latency, and provider health, then swaps to a healthy free model before a coding session breaks.",
        "evidence": ["provider/router.js", "agent/offline.js", "utils/timeouts.js"],
        "demo": "feat-predictive-provider-failover",
    },
    {
        "title": "Skill intelligence",
        "category": "Memory & skills",
        "priority": 90,
        "summary": "Hundreds of curated skills are ranked with BM25, task triggers, path triggers, and tool filters; the full procedure loads only when it is needed.",
        "evidence": ["agent/skills.js", "agent/skill_store.js", "agent/tool_router.js"],
        "demo": "feat-skill-intelligence",
    },
    {
        "title": "Hybrid repo context",
        "category": "Performance & efficiency",
        "priority": 88,
        "summary": "Path matches, symbol matches, file content, and a semantic index are merged, then only the best six files are kept in the working context.",
        "evidence": ["agent/auto_context.js", "agent/repo_map.js", "agent/semantic_index.js"],
        "demo": "feat-hybrid-repo-context",
    },
    {
        "title": "Replay and fork",
        "category": "Execution & integrations",
        "priority": 86,
        "summary": "Traces, job events, and trajectories merge into one timeline; jump to a step, inspect state, or fork a new job from that checkpoint.",
        "evidence": ["agent/replay.js", "agent/trace.js", "agent/checkpoints.js"],
        "demo": "feat-replay-fork",
    },
    {
        "title": "Verified web work",
        "category": "Execution & integrations",
        "priority": 84,
        "summary": "Web tasks use a task frame, source audit, and Chromium render checks at mobile, tablet, and desktop widths before the answer can finish.",
        "evidence": ["agent/browser.js", "agent/web_quality.js", "agent/audit.js"],
        "demo": "feat-verified-web-work",
    },
    {
        "title": "MCP integration",
        "category": "Architecture & orchestration",
        "priority": 82,
        "summary": "Local and remote MCP servers plug into the same tool router, with health checks, tool discovery, and a curated catalog.",
        "evidence": ["agent/mcp.js", "mcp.catalog.json", "mcp.json.example"],
        "demo": "feat-mcp-integration",
    },
    {
        "title": "Live Telegram telemetry",
        "category": "Execution & integrations",
        "priority": 80,
        "summary": "Telegram replies stream thinking, tool activity, terminal output, and the final answer with throttled HTML edits and automatic pagination.",
        "evidence": ["gateway/telegram_live.js", "gateway/telegram.js", "telegram_topics.json"],
        "demo": "feat-live-telegram-telemetry",
    },
    {
        "title": "Benchmark gate",
        "category": "Performance & efficiency",
        "priority": 78,
        "summary": "A release gate compares pass rate, latency, and token use against a baseline so a faster-looking change cannot quietly make the agent worse.",
        "evidence": ["scripts/benchmark-gate.js", "benchmarks/README.md", "agent/eval_suite.js"],
        "demo": "feat-benchmark-gate",
    },
    {
        "title": "Terminal UI",
        "category": "Interface & experience",
        "priority": 76,
        "summary": "A terminal-native workspace with a command palette, live activity, todo state, tool output, and a compact layout that works over SSH.",
        "evidence": ["tui/app.js", "ui/TuiRenderer.js", "ui/syntax.js"],
        "demo": "feat-terminal-ui",
    },
    {
        "title": "Security policy and sandbox",
        "category": "Security",
        "priority": 74,
        "summary": "Tool calls pass through path, command, and risk policies; Docker or process sandboxing is optional, and secrets are redacted from logs.",
        "evidence": ["agent/policy_engine.js", "agent/sandbox.js", "agent/security_analyzer.js", "agent/access_policy.js"],
        "demo": "feat-security-policy-sandbox",
    },
    {
        "title": "Skill curator",
        "category": "Memory & skills",
        "priority": 72,
        "summary": "Agent-created skills are reviewed on an idle cadence, marked stale, archived when unused, and consolidated into class-level umbrellas.",
        "evidence": ["agent/curator.js", "agent/skill_store.js"],
        "demo": "feat-skill-curator",
    },
    {
        "title": "Worktree isolation",
        "category": "Execution & integrations",
        "priority": 70,
        "summary": "Each risky change can run in its own git worktree, keeping experiments away from the main checkout until they are ready.",
        "evidence": ["agent/worktree.js", "test/worktree.test.js"],
        "demo": "feat-worktree-isolation",
    },
    {
        "title": "Background command jobs",
        "category": "Architecture & orchestration",
        "priority": 68,
        "summary": "Long builds and test suites run as background jobs with live output, status, and a stop control instead of blocking the current turn.",
        "evidence": ["agent/command_jobs.js", "agent/modern_tools.js"],
        "demo": "feat-command-jobs",
    },
    {
        "title": "Semantic repo map",
        "category": "Performance & efficiency",
        "priority": 66,
        "summary": "A local symbol and reference index gives the agent codebase-aware search without sending the whole repository to a model.",
        "evidence": ["agent/repo_map.js", "agent/repo_map_worker.js", "agent/semantic_index.js"],
        "demo": "feat-semantic-repo-map",
    },
    {
        "title": "Goal mode",
        "category": "Architecture & orchestration",
        "priority": 64,
        "summary": "A goal can carry gates, pause and resume, and keep working across turns until the completion criteria are met or a blocker is recorded.",
        "evidence": ["agent/goals.js", "orchestrator.js"],
        "demo": "feat-goal-mode",
    },
    {
        "title": "Session search and resume",
        "category": "Memory & skills",
        "priority": 62,
        "summary": "Past sessions are indexed for search and resume, so a new turn can recover the files, decisions, and context from earlier work.",
        "evidence": ["agent/session_index.js", "agent/AgentMemory.js"],
        "demo": "feat-session-search-resume",
    },
    {
        "title": "Bounded speed and recovery",
        "category": "Performance & efficiency",
        "priority": 60,
        "summary": "Prompt caching, first-token watchdogs, output pruning, and a bounded recovery loop keep normal turns fast without hiding a real blocker.",
        "evidence": ["agent/modern_loop.js", "agent/stuck_detector.js", "agent/cache.js", "utils/timeouts.js"],
        "demo": "feat-bounded-speed-recovery",
    },
    {
        "title": "Provider-agnostic, local-first",
        "category": "Zero-friction engine",
        "priority": 58,
        "summary": "Hosted providers, local Ollama, and any OpenAI-compatible server share one workflow, with keys kept in a local vault.",
        "evidence": ["provider/router.js", "agent/offline.js", "tui/features.js"],
        "demo": "feat-provider-agnostic-local-first",
    },
]

CATEGORY_RULES = [
    ("Architecture & orchestration", [
        "multi-agent", "sub-agent", "subagent", "orchestrat", "autonomous", "planning",
        "mcp", "crew", "kanban", "job", "cron", "goal", "delegate",
    ]),
    ("Zero-friction engine", [
        "fallback", "failover", "auto-free", "free model", "auto route", "auto-login",
        "one-click", "installer", "setup wizard", "zero-config", "provider",
    ]),
    ("Performance & efficiency", [
        "latency", "speed", "faster", "cache", "token", "compress", "context",
        "parallel", "benchmark", "semantic", "repo map", "index", "prun",
    ]),
    ("Execution & integrations", [
        "sandbox", "browser", "playwright", "pentest", "security scan", "knowledge graph",
        "image", "media", "telegram", "gateway", "web ui", "worktree", "replay",
        "fork", "batch", "command",
    ]),
    ("Interface & experience", [
        "tui", "terminal ui", "command palette", "dashboard", "theme", "interface",
        "web ui", "ux",
    ]),
    ("Memory & skills", [
        "memory", "skill", "curator", "learning", "session", "recall", "context",
    ]),
    ("Security", [
        "security", "policy", "sandbox", "secret", "permission", "guardrail",
    ]),
]

TARGET_ALIASES = {
    "durable-autonomy": "feat-durable-autonomy",
    "multi-agent-crew": "feat-multi-agent-crew",
    "background-learning-loop": "feat-background-learning-loop",
    "evidence-gate": "feat-evidence-gate",
    "predictive-provider-failover": "feat-predictive-provider-failover",
    "skill-intelligence": "feat-skill-intelligence",
    "hybrid-repo-context": "feat-hybrid-repo-context",
    "replay-and-fork": "feat-replay-fork",
    "verified-web-work": "feat-verified-web-work",
    "mcp-integration": "feat-mcp-integration",
    "live-telegram-telemetry": "feat-live-telegram-telemetry",
    "benchmark-gate": "feat-benchmark-gate",
    "terminal-ui": "feat-terminal-ui",
    "security-policy-and-sandbox": "feat-security-policy-sandbox",
    "skill-curator": "feat-skill-curator",
    "worktree-isolation": "feat-worktree-isolation",
    "background-command-jobs": "feat-command-jobs",
    "semantic-repo-map": "feat-semantic-repo-map",
    "goal-mode": "feat-goal-mode",
    "session-search-and-resume": "feat-session-search-resume",
    "bounded-speed-and-recovery": "feat-bounded-speed-recovery",
    "provider-agnostic-local-first": "feat-provider-agnostic-local-first",
}

IGNORED_FEATURE = re.compile(r"\b(mt5|metatrader|trading|typo|lint|format|dependency|deps|readme|changelog)\b", re.I)


def classify(title: str, summary: str = "") -> str:
    text = f"{title} {summary}".lower()
    best = ("Interface & experience", 0)
    for category, words in CATEGORY_RULES:
        score = sum(1 for word in words if word in text)
        if score > best[1]:
            best = (category, score)
    return best[0]


def demo_command(title: str) -> str:
    key = slugify(title)
    demo = TARGET_ALIASES.get(key)
    if not demo:
        demo = f"feat-{key}"
    return f"node scripts/x_auto_showcase/demo_feature.js {demo}"


def make_feature(title: str, category: str, priority: int, summary: str, evidence: list[str], source: str) -> dict:
    title = re.sub(r"\s+", " ", title).strip().rstrip(".")
    summary = re.sub(r"\s+", " ", summary).strip()
    return {
        "id": f"feat-{slugify(title)}",
        "title": title,
        "category": category,
        "summary": summary[:420],
        "target_demo_command_or_url": demo_command(title),
        "priority": int(priority),
        "status": "pending",
        "source": source,
        "evidence": [item for item in evidence if item],
        "created_at": iso_now(),
        "published_at": None,
    }


def readme_features() -> list[dict]:
    try:
        text = (ROOT / "README.md").read_text(encoding="utf-8")
    except OSError:
        return []
    match = re.search(r"^## What makes it different\s*$(.*?)(?=^## )", text, re.M | re.S)
    if not match:
        return []
    features = []
    for index, line in enumerate(match.group(1).splitlines()):
        item = re.match(r"^-\s+\*\*(.+?)\*\*\s*(.*)$", line.strip())
        if not item:
            continue
        title, summary = item.group(1).strip(), item.group(2).strip()
        if IGNORED_FEATURE.search(f"{title} {summary}"):
            continue
        category = classify(title, summary)
        features.append(make_feature(
            title=title,
            category=category,
            priority=max(30, 72 - index * 2),
            summary=summary,
            evidence=["README.md#what-makes-it-different"],
            source="readme",
        ))
    return features


def git_features(limit: int = 8) -> list[dict]:
    raw = git_output(["log", "--pretty=format:%H%x1f%ad%x1f%s%x1e", "--date=short", "-n", "160"])
    if not raw:
        return []
    features = []
    for record in raw.split("\x1e"):
        parts = [part.strip() for part in record.strip().split("\x1f")]
        if len(parts) < 3:
            continue
        sha, date, subject = parts[0], parts[1], parts[2]
        if not re.match(r"^(feat|perf|refactor)(\(|:)", subject, re.I):
            continue
        if IGNORED_FEATURE.search(subject):
            continue
        title = re.sub(r"^(feat|perf|refactor)(\([^)]+\))?:\s*", "", subject, flags=re.I).strip()
        if not title or len(title) < 8:
            continue
        category = classify(title)
        if category == "Interface & experience" and not re.search(r"\b(tui|ui|ux|interface|terminal)\b", title, re.I):
            continue
        features.append(make_feature(
            title=title[:90],
            category=category,
            priority=50,
            summary=f"Shipped in the repository history on {date}.",
            evidence=[f"git:{sha[:12]}"],
            source="git",
        ))
        if len(features) >= limit:
            break
    return features


def merge(existing: list[dict], scanned: list[dict]) -> list[dict]:
    by_id = {item.get("id"): item for item in existing if item.get("id")}
    by_slug = {slugify(item.get("title", "")): item for item in existing if item.get("title")}
    merged = []
    seen = set()
    for item in scanned:
        slug = slugify(item["title"])
        previous = by_id.get(item["id"]) or by_slug.get(slug)
        if previous:
            item["id"] = previous.get("id", item["id"])
            item["status"] = previous.get("status", "pending")
            item["published_at"] = previous.get("published_at")
            item["created_at"] = previous.get("created_at") or item["created_at"]
            item["priority"] = max(int(previous.get("priority", 0)), int(item["priority"]))
        if item["id"] in seen:
            continue
        seen.add(item["id"])
        merged.append(item)
    for item in existing:
        if item.get("id") and item["id"] not in seen:
            merged.append(item)
            seen.add(item["id"])
    merged.sort(key=lambda item: (-int(item.get("priority", 0)), item.get("title", "")))
    return merged


def _tokens(value: str) -> set[str]:
    stop = {
        "the", "and", "for", "with", "from", "into", "that", "this", "your", "you",
        "add", "adds", "new", "support", "using", "more", "less", "work", "works",
    }
    return {word for word in re.findall(r"[a-z0-9]+", str(value).lower()) if len(word) > 3 and word not in stop}


def _overlaps(title: str, known: list[str]) -> bool:
    tokens = _tokens(title)
    if not tokens:
        return False
    covered = {
        "nvidia", "nim", "provider", "fallback", "latency", "telegram", "context",
        "recovery", "evidence", "web", "skill", "tool", "planning", "autonomy",
        "community", "runtime", "agent", "model", "mcp", "memory", "sandbox",
    }
    if tokens & covered:
        return True
    known_tokens = set().union(*(_tokens(item) for item in known)) if known else set()
    return bool(tokens & known_tokens)


def scan() -> list[dict]:
    existing = read_json(BACKLOG_FILE, {}).get("features", [])
    catalog = [
        make_feature(
            title=item["title"],
            category=item["category"],
            priority=item["priority"],
            summary=item["summary"],
            evidence=item["evidence"],
            source="catalog",
        )
        for item in CATALOG
    ]
    readme = readme_features()
    known_titles = [item["title"] for item in catalog + readme]
    git_items = [item for item in git_features() if not _overlaps(item["title"], known_titles)]
    scanned = catalog + readme + git_items
    return merge(existing, scanned)


def write_backlog(features: list[dict]) -> dict:
    ensure_dirs()
    payload = {
        "schema_version": 1,
        "generated_at": iso_now(),
        "repository": "EXELYN404/exelyn-babu",
        "features": features,
    }
    atomic_write_json(BACKLOG_FILE, payload)
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the X showcase feature backlog.")
    parser.add_argument("--json", action="store_true", help="Print the full backlog as JSON.")
    parser.add_argument("--summary", action="store_true", help="Print a compact table.")
    args = parser.parse_args()

    features = scan()
    payload = write_backlog(features)
    if args.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0

    pending = [item for item in features if item.get("status") == "pending"]
    published = [item for item in features if item.get("status") == "published"]
    print(f"Backlog: {len(features)} features ({len(pending)} pending, {len(published)} published)")
    for item in features[:25]:
        mark = "x" if item.get("status") == "published" else " "
        print(f"[{mark}] {item['priority']:>3}  {item['id']:<38} {item['title']}")
    print(f"Saved: {BACKLOG_FILE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
