# Skill Packs

Exelyn ships **528 imported skills** from four public Agent Skills repositories. They are ordinary `SKILL.md` packages, grouped by pack and category so the capability router can retrieve them without loading every body into the prompt.

| Pack | Skills | Source | License |
| --- | ---: | --- | --- |
| `alirezarezvani` | 406 | [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) | MIT |
| `openhands` | 93 | [OpenHands/extensions](https://github.com/OpenHands/extensions) | MIT |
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
/capabilities                   # 660 capabilities, profiles, counts
/capabilities search docker     # search tools and skills
/toolsearch kubernetes deploy   # search executable tools only
/hub install <id|url>           # install another skill
```

Regenerate the packs from a local checkout:

```bash
node scripts/import-skill-packs.js
```

The importer only copies `SKILL.md` plus `references/`, `templates/`, `scripts/`, and `assets/`; it skips hooks, plugin manifests, docs, and hidden directories. Review imported scripts before granting execution approval.
