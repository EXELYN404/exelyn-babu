#!/usr/bin/env python3
"""Build a searchable index of SKILL.md files.

Scans .agents/skills (curated, priority 1) and .agents/skill-catalogs
(reference only, priority 9), extracts name/description from YAML
frontmatter, and writes .agents/skills_index.json.
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AGENTS = ROOT / ".agents"
ROOTS = [
    (AGENTS / "skills", "skills", 1),
    (AGENTS / "skill-catalogs", "skill-catalogs", 9),
]
OUTPUT = AGENTS / "skills_index.json"
SKIP_DIRS = {".git", "node_modules", "dist", "build", ".venv", "__pycache__"}
BOOK_SKILLS = {
    "clean-code",
    "refactoring",
    "domain-driven-design",
    "clean-architecture",
    "designing-data-intensive-applications",
}


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value


def _frontmatter(text: str) -> dict[str, str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    end = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end = i
            break
    if end is None:
        return {}

    data: dict[str, str] = {}
    i = 1
    while i < end:
        line = lines[i]
        match = re.match(r"^([A-Za-z0-9_-]+):\s*(.*)$", line)
        if not match:
            i += 1
            continue
        key, raw = match.group(1), match.group(2).strip()
        if raw in {">", "|", ">-", "|-", ">+", "|+"}:
            block: list[str] = []
            i += 1
            while i < end and (lines[i].startswith(" ") or lines[i].startswith("\t")):
                block.append(lines[i].strip())
                i += 1
            data[key] = " ".join(part for part in block if part).strip()
            continue
        data[key] = _unquote(raw)
        i += 1
    return data


def _skill_entry(path: Path, source: str, priority: int) -> dict:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    meta = _frontmatter(text)
    name = (meta.get("name") or path.parent.name).strip()
    description = (meta.get("description") or "").strip()
    dir_name = path.parent.name
    if source == "skills":
        if dir_name.endswith("-addyosmani"):
            priority = 2
        elif dir_name in BOOK_SKILLS:
            priority = 3
    return {
        "name": name,
        "description": description,
        "path": str(path.relative_to(ROOT)),
        "source": source,
        "priority": priority,
    }


def build() -> dict:
    skills: list[dict] = []
    for base, source, priority in ROOTS:
        if not base.exists():
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            if "SKILL.md" not in filenames:
                continue
            skills.append(_skill_entry(Path(dirpath) / "SKILL.md", source, priority))

    skills.sort(key=lambda item: (item["priority"], item["name"].lower(), item["path"]))
    by_name: dict[str, list[int]] = {}
    for index, item in enumerate(skills):
        by_name.setdefault(item["name"], []).append(index)
    duplicates = {
        name: [skills[i]["path"] for i in indexes]
        for name, indexes in by_name.items()
        if len(indexes) > 1
    }

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "roots": [str(base.relative_to(ROOT)) for base, _, _ in ROOTS],
        "total": len(skills),
        "skills": skills,
        "by_name": by_name,
        "duplicates": duplicates,
    }


def main() -> None:
    index = build()
    OUTPUT.write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({
        "output": str(OUTPUT.relative_to(ROOT)),
        "total": index["total"],
        "curated": sum(1 for s in index["skills"] if s["source"] == "skills"),
        "catalog": sum(1 for s in index["skills"] if s["source"] == "skill-catalogs"),
        "duplicates": len(index["duplicates"]),
    }, indent=2))


if __name__ == "__main__":
    main()
