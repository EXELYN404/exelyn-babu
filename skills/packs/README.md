# Skill Packs

Exelyn ships **719 imported skills** from nine public skill packs. They are ordinary `SKILL.md` packages, grouped by pack and category so the capability router can retrieve them without loading every body into the prompt.

| Pack | Skills | Source | License |
| --- | ---: | --- | --- |
| `hermes` | 44 | Hermes bundled skill catalog | MIT |
| `hermes-optional` | 140 | Hermes optional skill catalog | MIT |
| `openhands` | 76 | OpenHands extensions catalog | MIT |
| `openhands-plugins` | 19 | OpenHands extension plugins | MIT |
| `openhands-repo` | 8 | OpenHands repository skills | MIT |
| `alirezarezvani` | 406 | [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) | MIT |
| `extensions` | 93 | upstream MIT pack | MIT |
| `anthropic` | 14 | [anthropics/skills](https://github.com/anthropics/skills) | Apache-2.0 |
| `superpowers` | 15 | [obra/superpowers](https://github.com/obra/superpowers) | MIT |

`ATTRIBUTION.md` records the upstream commit for every pack. `PACK.json` in each pack records the same metadata. Upstream marketplace manifests and lifecycle hooks are excluded.

## How skills are loaded

1. `skills.list()` reads the frontmatter and caches a compact index.
2. The capability router ranks skills against the request and keeps the top few.
3. Only the selected `SKILL.md` bodies enter the prompt.
4. `skill_view` loads the full skill on demand; support files stay next to the skill.
5. Success and failure counts update the skill quality score.

## Commands

```text
/skills                         # list installed skills
/capabilities                   # 887 capabilities, profiles, counts
/capabilities search docker     # search tools and skills
/toolsearch kubernetes deploy   # search executable tools only
/hub install <id|url>           # install another skill
```

Regenerate the packs from local checkouts:

```bash
node scripts/import-skill-packs.js
node scripts/import-upstream-skill-packs.js
```

The second importer reads Hermes and OpenHands checkouts from `EXELYN_SKILL_HERMES`, `EXELYN_SKILL_HERMES_OPTIONAL`, `EXELYN_SKILL_OPENHANDS`, `EXELYN_SKILL_OPENHANDS_PLUGINS`, and `EXELYN_SKILL_OPENHANDS_REPO`.

The importer only copies `SKILL.md` plus `references/`, `templates/`, `scripts/`, and `assets/`; it skips hooks, plugin manifests, docs, and hidden directories. Review imported scripts before granting execution approval.
