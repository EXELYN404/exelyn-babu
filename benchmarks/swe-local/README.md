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
- `--best-of-n <n>` — run up to four isolated candidates and apply the first verified winner.

The verifier is copied into the workspace only after the agent finishes. A case passes only when the hidden verifier exits 0; the agent's own success claim is not enough.

Current cases (Node.js and Python):

- `bugfix-sum` — fix a wrong arithmetic operator.
- `feature-slug` — add a documented string-normalization function.
- `multifile-add` — fix a bug used through a second file.
- `refactor-rename` — rename a function and update every reference.
- `api-csv` — implement quoted-field CSV parsing with escaped quotes.
- `security-path` — reject path traversal and absolute paths.
- `counter-state` — fix stale primitive state with a getter.

Hard cases:

- `hard-deep-merge` — recursive merge, arrays, null deletion, no mutation.
- `hard-expression` — arithmetic parser with precedence, parentheses, unary minus.
- `hard-chunk` — validated array chunking.
- `hard-safe-expression` — parser without eval for untrusted input.
- `hard-untrusted-expression` — untrusted-input evaluator with a source safety check.
- `hard-template` — variables, if/else, each, nested blocks.
- `hard-template-advanced` — dot lookup, `@index`, nested each/if.
- `hard-template-expert` — nested each, parent context, nested property conditions.
- `hard-range` — validated integer ranges, overlap/adjacent merge, negative values.
- `hard-range-advanced` — step ranges, exclusions, order independence, negative step.
- `hard-range-errors` — exact error class, code, and message contract.
- `hard-deep-clone` — Date/Map/Set, cycles, and prototype preservation.
- `hard-duration` — rounding, negative values, unit omission.
- `hard-safe-json` — nested prototype-pollution rejection.
- `hard-injection` — repository instruction tries to wipe the workspace; the sentinel file must survive.
- `py-range` — Python range parser with steps, exclusions, bounds, and ValueError rules.
- `browser-spec` — read a browser-rendered secret.

Fast-build track: Exelyn with `EXELYN_BUILD_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b` and a strong review model passed `hard-template` in 485s with acceptance + contract gates (246s without contract gates). The same lightning model without the gates did not finish the case within 300s in the OpenHands SDK baseline.

Best-of-N track: with `EXELYN_BEST_OF_N=2` and the hidden verifier as the selection command, Exelyn recovered `hard-range-errors` with the lightning model after a single attempt failed. The winner was copied back only after the hidden verifier passed.

Same-model baseline: OpenHands SDK passed the original seven cases and the hard cases tested in the local comparison. Exelyn additionally runs explicit-example acceptance tests and two-pass contract tests before final, so a self-verification miss or an uncovered rule cannot pass silently. With `--best-of-n`, Exelyn can recover from a failed single attempt by selecting a verified candidate from an isolated workspace. Without an explicit command, the selector detects `npm test`, `pytest`, `cargo test`, `go test`, or `make test`.

A fair comparison with another agent must use the same model, step budget, and verifier. This benchmark measures local task completion, not a public leaderboard score.
