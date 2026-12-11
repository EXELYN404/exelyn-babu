# Skill Pack Attribution

These packs are imported from public Agent Skills repositories. Only skill instructions and optional reference/template/script/assets files are copied; upstream hooks and marketplace metadata are excluded.

| Pack | Source | Commit | License | Imported |
| --- | --- | --- | --- | ---: |
| hermes | https://github.com/NousResearch/hermes-agent | `9c2fd4d` | MIT | 44 |
| hermes-optional | https://github.com/NousResearch/hermes-agent | `9c2fd4d` | MIT | 140 |
| openhands | https://github.com/OpenHands/extensions | `c40a36f` | MIT | 76 |
| openhands-plugins | https://github.com/OpenHands/extensions | `c40a36f` | MIT | 19 |
| openhands-repo | https://github.com/OpenHands/OpenHands | `73d5cea` | MIT | 8 |
| alirezarezvani | https://github.com/alirezarezvani/claude-skills | `40b19f3` | MIT | 406 |
| extensions | https://github.com/EXELYN404/exelyn-skills | `c40a36f` | MIT | 93 |
| anthropic | https://github.com/anthropics/skills | `c82f95b` | Apache-2.0 | 14 |
| superpowers | https://github.com/obra/superpowers | `22f0b46` | MIT | 15 |

Total imported: **719** unique skill slugs after deduplication. Duplicate slugs from later packs are skipped at runtime to avoid ambiguous routing. The Hermes optional pack excludes the `security/godmode` jailbreak skill; all other upstream skill directories are copied unchanged.
