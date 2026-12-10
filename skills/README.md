# Exelyn Skills

Skill disimpan sebagai `SKILL.md` dengan frontmatter YAML. Ada dua lokasi:

- `skills/<slug>/SKILL.md` — skill inti Exelyn
- `skills/packs/<pack>/<category>/<slug>/SKILL.md` — paket skill impor

Katalog hub ada di `skills/hub.json`; bundle ada di `skills/bundles/`.

Perintah TUI: `/skills`, `/skill <nama>`, `/hub`, `/hub install <id|url>`, `/capabilities`, `/toolsearch <query>`.
Tool agent: `skill_list`, `skill_view`, `skill_save`, `skill_install`, `skill_search`.

## Imported packs

Exelyn mengimpor **528 skill** dari empat repo publik. Detail, lisensi, dan commit ada di [`packs/ATTRIBUTION.md`](packs/ATTRIBUTION.md) dan [`packs/README.md`](packs/README.md).

| Pack | Skills | Source | License |
| --- | ---: | --- | --- |
| `alirezarezvani` | 406 | [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills) | MIT |
| `openhands` | 93 | [OpenHands/extensions](https://github.com/OpenHands/extensions) | MIT |
| `anthropic` | 14 | [anthropics/skills](https://github.com/anthropics/skills) | Apache-2.0 |
| `superpowers` | 15 | [obra/superpowers](https://github.com/obra/superpowers) | MIT |

Skill inti Exelyn tetap di root `skills/`, termasuk `systematic-debugging`, `verification-before-completion`, `writing-plans`, `executing-plans`, `test-driven-development`, `requesting-code-review`, dan `frontend-design`.

## Loading model

Hanya index ringkas yang masuk prompt. Skill yang relevan dipilih oleh capability router; isi lengkap dimuat lewat `skill_view`. Ini yang membuat 500+ skill tetap murah dan tidak membanjiri context window.

Script pendukung hanya berjalan jika agent memanggil tool dengan approval. Tidak ada hook upstream yang dieksekusi otomatis.
