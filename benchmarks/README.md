# NVIDIA NIM benchmark

The suite runs the real agent loop against an OpenAI-compatible NIM endpoint. Each case gets a fresh copy of `fixtures/coding-task`, so cases cannot reuse files or working memory from an earlier case.

## Real endpoint

```bash
export AI_PROVIDER=nvidia
export NIM_BASE_URL=https://integrate.api.nvidia.com/v1
export NIM_API_KEY=nvapi-...

node benchmarks/run-nim-benchmark.js \
  --provider nvidia \
  --base-url "$NIM_BASE_URL" \
  --api-key "$NIM_API_KEY" \
  --model nvidia/nemotron-3.5-lightning-30b-a3b \
  --out benchmarks/results/nim.json
```

The report includes pass rate, coding pass rate, p50/p95 latency, tokens, tokens/sec, and tool accuracy. Results are written to `benchmarks/results/`, which is ignored by git.

## Deterministic protocol smoke test

The mock server exercises the same HTTP path, native tool-call parser, edit tool, command runner, audit log, and benchmark evaluator without spending tokens. It is a protocol test, not a model-quality score.

```bash
node benchmarks/mock-nim-server.js --port=18080 &
node benchmarks/run-nim-benchmark.js \
  --provider nvidia \
  --base-url http://127.0.0.1:18080/v1 \
  --api-key test-key \
  --model nvidia/nemotron-mock
```

Verified result on 2026-12-11:

```text
pass 2/2 (100%) · tool 100%
coding 1/1 (100%)
PASS tool-read-readme
PASS coding-fix-sum
```

`coding-fix-sum` reads `sum.js` and `test.js`, edits the bug, runs `npm test`, and reports the passing result. `tool-read-readme` proves a read-only request is answered without a write.

## Options

- `--providers nvidia,local` compares configured endpoints.
- `--keep-workspace` preserves the temporary fixture for inspection.
- `--out <path>` writes the JSON report.
- `--model <id>` pins the model for the run.

## Long-horizon benchmark

This deterministic suite measures the context and reasoning infrastructure without spending model tokens. It covers hybrid context recall, plan/reflection in a multi-step loop, task-boundary compaction, and evidence contradiction detection.

```bash
npm run benchmark:long
```

The command exits non-zero if a case fails. It is intended for CI and pre-release checks alongside `npm run benchmark:gate`.
