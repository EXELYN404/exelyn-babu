# Local SWE benchmark

Reproducible hidden-test benchmark for the Exelyn coding loop. Each case copies a small repository into a temporary workspace, runs Exelyn with the task text, then runs a verifier that the agent never sees.

Run all cases:

```bash
npm run benchmark:swe-local
```

Run one case, with a specific model:

```bash
node scripts/swe-local-bench.js --case api-csv --model nvidia/nemotron-3.5-super-vl-120b-a12b
```

Options:

- `--list` — list cases.
- `--case <name>` — run one case.
- `--max-steps <n>` — agent step budget, default 18.
- `--judge` — enable the independent judge during the run.
- `--keep` — keep the temporary workspace for inspection.
- `--verify-timeout <ms>` — hidden-test timeout.

The verifier is copied into the workspace only after the agent finishes. A case passes only when the hidden verifier exits 0; the agent's own success claim is not enough.

Current cases:

- `bugfix-sum` — fix a wrong arithmetic operator.
- `feature-slug` — add a documented string-normalization function.
- `multifile-add` — fix a bug used through a second file.
- `refactor-rename` — rename a function and update every reference.
- `api-csv` — implement quoted-field CSV parsing with escaped quotes.
- `security-path` — reject path traversal and absolute paths.
- `counter-state` — fix stale primitive state with a getter.

Same-model baseline: OpenHands SDK passed the same seven cases in the local comparison, so this benchmark measures parity, not a universal win.

A fair comparison with another agent must use the same model, step budget, and verifier. This benchmark measures local task completion, not a public leaderboard score.
