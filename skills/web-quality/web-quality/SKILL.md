---
name: web-quality
description: "Build and audit websites with security, accessibility, responsive, and anti-slop gates. Use for landing pages, dashboards, web apps, UI redesigns, and frontend reviews."
triggers: [website, "web app", "landing page", dashboard, frontend, ui, ux, anti-slop, accessibility, responsive]
disable_model_invocation: false
version: 1.0.0
author: EXELYN404
created: "2026-12-14T10:48:50.608Z"
updated: "2026-12-14T11:08:34.946Z"
uses: 0
successes: 0
failures: 0
quality: 1
created_by: user
auto: false
category: web-quality
---
# Web Quality

Use this skill whenever the task creates or changes a website, web app, dashboard, landing page, or frontend component.

## Contract

1. Read `package.json`, entry files, design tokens, components, and routes before writing.
2. Name the surface: Monitor, Operate, Compare, Configure, Explore, Command/Inspect, or Decide/Learn. Do not use a marketing hero for an Operate surface.
3. Define one palette, one type scale, one spacing scale, one radius scale, and one primary action. Reuse existing tokens.
4. Implement real states: loading, empty, error, disabled, focus, hover, and mobile.
5. Use semantic HTML, `lang`, alt text, labels, accessible names, heading order, 24px targets, visible focus, 4.5:1 text contrast, and `prefers-reduced-motion`.
6. Reject client secrets, unsanitized raw HTML, `eval`, insecure URLs, and unsafe `target=_blank`.
7. Reject AI-slop: purple/indigo gradient defaults, emoji icons, placeholder copy, fake metrics, card-in-card, `100vw`, and `transition: all`.
8. When using Vite/Rspack automatic JSX transform, do not import `React` — it triggers TS6133 unused import.
9. Use `htmlFor` on `<label>`, never `htmlForm` — the latter is invalid and causes TS2322 type errors.
10. Every `<input>` needs an associated `<label>` or `aria-label`; wrap animations in `@media (prefers-reduced-motion: reduce)` fallback.

## Verification

Run `web_audit` on the source before final; for redesign/anti-generic work run `web_audit({"path":".","design":true})` so default-template typography, cards, and palettes are reported. If a dev server is available, run `web_verify` on the rendered page at 390, 768, and 1440 px. Fix every high finding and rerun until the gate passes. Run `npm test -- --run` and `npm run build` (which includes `tsc`) before declaring done; fix all TypeScript and test failures.

## References

See `references/react-vite-typescript-frontend.md` for the React 18 + Vite + TypeScript scaffolding pattern, proxy config, and common fixes.

## Learned Guardrails

- **`as any` on event targets**: Avoid `as any` (or `as HTMLSelectElement`) on `e.target` in React change handlers; it bypasses TypeScript and hides type errors at compile time. Type the event target properly or narrow the union instead.
- **Inline styles vs design tokens**: Prefer CSS classes/design tokens over inline `style={{...}}` in JSX. Inline styles are hard to maintain, not responsive at 390/768/1440 px, and risk overriding existing design variables.
- **Accessible names on status elements**: Non-interactive elements that convey status (badges, spans, tags) need an accessible name (`aria-label`, `aria-labelledby`) or an appropriate role so screen readers can announce what they represent.
