"use strict";

const fs = require("fs");
const path = require("path");

const MARKER = "# >>> exelyn-ambient";
const END_MARKER = "# <<< exelyn-ambient";

function hookBody() {
  return [
    "",
    MARKER,
    "if [ -f \".agents/ambient_state/ambient.pid\" ]; then",
    "  kill -USR2 \"$(cat .agents/ambient_state/ambient.pid 2>/dev/null)\" 2>/dev/null || true",
    "fi",
    "mkdir -p .agents/ambient_state 2>/dev/null || true",
    "touch .agents/ambient_state/git-trigger 2>/dev/null || true",
    END_MARKER,
    "",
  ].join("\n");
}

function installHook(root, name) {
  const hooks = path.join(root, ".git", "hooks");
  if (!fs.existsSync(path.join(root, ".git"))) return { installed: false, reason: "not a git repository" };
  fs.mkdirSync(hooks, { recursive: true });
  const file = path.join(hooks, name);
  let existing = "";
  try { existing = fs.readFileSync(file, "utf8"); } catch {}
  if (existing.includes(MARKER)) return { installed: false, unchanged: true, file };
  const next = existing.trim()
    ? `${existing.replace(/\s*$/, "")}\n${hookBody()}`
    : `#!/bin/sh\n${hookBody()}`;
  fs.writeFileSync(file, next, { mode: 0o755 });
  try { fs.chmodSync(file, 0o755); } catch {}
  return { installed: true, file };
}

function installGitHooks(root) {
  return ["post-commit", "post-merge"].map((name) => ({ name, ...installHook(root, name) }));
}

module.exports = { installGitHooks, installHook, MARKER };
