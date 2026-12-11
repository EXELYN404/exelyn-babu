---
name: web-quality
description: Build and audit websites with security, accessibility, responsive, and anti-slop gates. Use for landing pages, dashboards, web apps, UI redesigns, and frontend reviews.
tags: [web, frontend, ui, design, security, accessibility, anti-slop]
triggers: [website, web app, landing page, dashboard, frontend, ui, ux, anti-slop, accessibility, responsive]
version: 1.0.0
author: EXELYN404
license: MIT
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

## Verification

Run `web_audit` on the source before final. If a dev server is available, run `web_verify` on the rendered page at 390, 768, and 1440 px. Fix every high finding and rerun until the gate passes.
