import json
import sys
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHOWCASE = HERE.parent
if str(SHOWCASE) not in sys.path:
    sys.path.insert(0, str(SHOWCASE))

import backlog_scanner  # noqa: E402
import detector  # noqa: E402
import publisher  # noqa: E402
from common import now_utc  # noqa: E402


class RateLimitTests(unittest.TestCase):
    def test_two_posts_in_24h_blocks(self):
        now = now_utc()
        history = [
            {"posted_at": (now - timedelta(hours=2)).isoformat()},
            {"posted_at": (now - timedelta(hours=8)).isoformat()},
        ]
        status = detector.rate_limit_status(now, history)
        self.assertFalse(status["allowed"])
        self.assertIn("daily limit", status["reason"])

    def test_four_hour_gap_blocks(self):
        now = now_utc()
        history = [{"posted_at": (now - timedelta(hours=1)).isoformat()}]
        status = detector.rate_limit_status(now, history)
        self.assertFalse(status["allowed"])
        self.assertIn("minimum gap", status["reason"])

    def test_old_posts_allow(self):
        now = now_utc()
        history = [{"posted_at": (now - timedelta(hours=5)).isoformat()}]
        status = detector.rate_limit_status(now, history)
        self.assertTrue(status["allowed"])


class UpdateFilterTests(unittest.TestCase):
    def test_major_architecture_passes(self):
        verdict = detector.classify_update(
            "feat: add multi-agent planner with MCP",
            "Subagents share one plan and return structured handoffs.",
            ["agent/crew/planner.js", "agent/mcp.js"],
            180,
            30,
        )
        self.assertTrue(verdict["major"])
        self.assertEqual(verdict["category"], "Architecture & orchestration")

    def test_typo_and_dependency_do_not_pass(self):
        for subject in ("fix: typo in readme", "chore: bump dependency versions"):
            verdict = detector.classify_update(subject, "", ["README.md"], 2, 2)
            self.assertFalse(verdict["major"], subject)

    def test_memory_and_removal_filters(self):
        memory = detector.classify_update(
            "feat: rebuild the learning loop with memory and skill review",
            "The curator keeps durable lessons.",
            ["agent/background_review.js", "agent/curator.js"],
            120,
            40,
        )
        self.assertTrue(memory["major"])
        self.assertEqual(memory["category"], "Memory & skills")
        removal = detector.classify_update(
            "feat: remove MT5 trading mode",
            "",
            ["main.js", "README.md"],
            1,
            120,
        )
        self.assertFalse(removal["major"])

    def test_performance_passes(self):
        verdict = detector.classify_update(
            "perf: reduce latency with context compression",
            "Measured token use and first-token latency.",
            ["agent/modern_loop.js", "agent/cache.js"],
            90,
            40,
        )
        self.assertTrue(verdict["major"])
        self.assertEqual(verdict["category"], "Performance & efficiency")


class CopyTests(unittest.TestCase):
    feature = {
        "id": "feat-sample",
        "title": "Predictive provider failover",
        "category": "Zero-friction engine",
        "summary": "The router watches rate limits and swaps to a healthy free model before a session breaks.",
    }

    def test_copy_is_safe_and_fits(self):
        copy = publisher.generate_copy(self.feature)
        publisher.validate_copy(copy["main"], copy["reply"])
        self.assertLessEqual(len(copy["main"]), 280)
        self.assertNotIn("http", copy["main"])
        self.assertIn("https://github.com/EXELYN404/exelyn-babu", copy["reply"])
        self.assertRegex(copy["main"], r"\b(I|we|my|our)\b")

    def test_forbidden_wording_is_rejected(self):
        with self.assertRaises(ValueError):
            publisher.validate_copy("Excited to announce this OpenHands bot.", "https://example.test")
        with self.assertRaises(ValueError):
            publisher.validate_copy("I built a bot that posts.", "https://example.test")
        with self.assertRaises(ValueError):
            publisher.validate_copy("I built this. https://example.test", "https://example.test")


class BacklogTests(unittest.TestCase):
    def test_published_status_survives_rescan(self):
        existing = [{
            "id": "feat-durable-autonomy",
            "title": "Durable autonomy",
            "status": "published",
            "published_at": "2026-12-13T00:00:00Z",
            "priority": 100,
            "created_at": "2026-12-12T00:00:00Z",
        }]
        scanned = [{
            "id": "feat-durable-autonomy",
            "title": "Durable autonomy",
            "status": "pending",
            "published_at": None,
            "priority": 100,
            "created_at": "2026-12-13T00:00:00Z",
            "category": "Architecture & orchestration",
            "summary": "Durable work.",
            "target_demo_command_or_url": "node demo.js",
            "source": "catalog",
            "evidence": [],
        }]
        merged = backlog_scanner.merge(existing, scanned)
        self.assertEqual(merged[0]["status"], "published")
        self.assertEqual(merged[0]["published_at"], "2026-12-13T00:00:00Z")

    def test_mark_published_updates_state(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            old = (detector.HISTORY_FILE, detector.BACKLOG_FILE, detector.LAST_COMMIT_FILE)
            try:
                detector.HISTORY_FILE = base / "history.json"
                detector.BACKLOG_FILE = base / "backlog.json"
                detector.LAST_COMMIT_FILE = base / "last.txt"
                detector.save_history([])
                detector.save_backlog({"schema_version": 1, "features": [{
                    "id": "feat-sample",
                    "title": "Sample",
                    "status": "pending",
                    "source": "catalog",
                    "priority": 10,
                }]})
                feature = detector.load_backlog()["features"][0]
                entry = detector.mark_published(feature, {"tweet_id": "123", "reply_id": "124"}, "proof.png")
                self.assertEqual(entry["tweet_id"], "123")
                self.assertEqual(detector.load_history()[0]["id"], "feat-sample")
                self.assertEqual(detector.load_backlog()["features"][0]["status"], "published")
            finally:
                detector.HISTORY_FILE, detector.BACKLOG_FILE, detector.LAST_COMMIT_FILE = old

    def test_backlog_has_unique_ids(self):
        payload = json.loads((SHOWCASE / "state" / "feature_backlog.json").read_text())
        ids = [item["id"] for item in payload["features"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertGreaterEqual(len(ids), 15)


if __name__ == "__main__":
    unittest.main()
