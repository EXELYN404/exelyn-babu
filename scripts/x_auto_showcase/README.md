# X Auto Showcase

Daily proof-driven posts for Exelyn. The pipeline selects one real feature, runs its live demo, renders a screenshot from the actual output, writes a short human-style post, publishes it, and replies with the repository link.

## What it posts

- **Phase 1: existing backlog.** `backlog_scanner.py` scans the repository, README, and git history, then stores high-impact features in `state/feature_backlog.json`. One pending feature is posted per day.
- **Phase 2: high-impact updates.** `detector.py` reads commits since `state/last_published_commit.txt` and promotes only meaningful features. Typo fixes, formatting, dependency bumps, docs-only changes, and small fixes are rejected.
- **Proof image.** `capture_proof.py` runs the feature demo and screenshots the real terminal output at 1280x720. The image is uploaded with the post and kept as a workflow artifact.

## Posting rules

- Maximum 2 posts per 24 hours.
- Minimum 4 hours between posts.
- Normal cadence is 1 post per day.
- Main post has no link; a self-reply carries `https://github.com/EXELYN404/exelyn-babu`.
- Copy is first-person, short, and checked for banned wording before publishing.
- A skipped run is a successful run. The scheduler never forces a post.

## Setup

Create an X developer app with read and write access, then add these repository secrets:

| Secret | Required | Purpose |
| --- | --- | --- |
| `X_API_KEY` | yes | OAuth 1.0a consumer key |
| `X_API_SECRET` | yes | OAuth 1.0a consumer secret |
| `X_ACCESS_TOKEN` | yes | User access token |
| `X_ACCESS_TOKEN_SECRET` | yes | User access token secret |
| `X_BEARER_TOKEN` | no | App bearer token |

```bash
gh secret set X_API_KEY --repo EXELYN404/exelyn-babu
gh secret set X_API_SECRET --repo EXELYN404/exelyn-babu
gh secret set X_ACCESS_TOKEN --repo EXELYN404/exelyn-babu
gh secret set X_ACCESS_TOKEN_SECRET --repo EXELYN404/exelyn-babu
gh secret set X_BEARER_TOKEN --repo EXELYN404/exelyn-babu
```

The workflow passes these secrets as environment variables. Local runs can use a `.env` file with the same names.

## Local dry run

```bash
python3 -m pip install -r scripts/x_auto_showcase/requirements.txt
python3 -m playwright install chromium
npm run x:backlog
npm run x:dry
```

The dry run prints the selected feature, the proof path, the main post, and the reply. It does not mutate history or publish anything.

## Manual commands

```bash
# Show the current rate-limit decision
python3 scripts/x_auto_showcase/detector.py --check-rate

# Show the next item without publishing
python3 scripts/x_auto_showcase/detector.py --select --mode auto

# Detect a major update since the last published commit
python3 scripts/x_auto_showcase/detector.py --detect-update

# Capture a proof image only
python3 scripts/x_auto_showcase/capture_proof.py --feature-id feat-durable-autonomy

# Publish the next item
python3 scripts/x_auto_showcase/publisher.py --mode auto
```

## State

| File | Meaning |
| --- | --- |
| `state/feature_backlog.json` | Scanned features and publish status |
| `state/post_history.json` | Published post IDs, timestamps, and links |
| `state/last_published_commit.txt` | Update detection watermark |

The workflow commits only `state/`. Proof images and drafts stay in `output/` and are uploaded as artifacts.

## Workflow

`.github/workflows/x-auto-showcase.yml` runs on:

- push to `main` (except state-only commits),
- published releases,
- a daily schedule at 12:00 UTC,
- manual dispatch with a dry-run switch.

A concurrency group prevents overlapping posts. State commits include `[skip x-showcase]` to avoid a loop.

## Tests

```bash
python3 -m unittest discover -s scripts/x_auto_showcase/tests -p 'test_*.py' -v
```
