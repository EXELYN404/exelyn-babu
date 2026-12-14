# React 18 + Vite + TypeScript Frontend Scaffolding

Durable pattern for scaffolding a React frontend that proxies to a live backend, with Vitest + React Testing Library, accessibility guards, and production build verification.

## package.json (core deps)

```json
{
  "name": "taskflow-frontend",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "test": "vitest run",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.0",
    "@testing-library/react": "^16.0.0",
    "@testing-library/jest-dom": "^6.4.0",
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "typescript": "^5.5.0",
    "vite": "^5.4.0",
    "vitest": "^2.1.0",
    "jsdom": "^24.0.0"
  }
}
```

## vite.config.ts — proxy /api to backend

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3101',
        changeOrigin: true,
      },
    },
  },
});
```

## tsconfig.json — bundler resolution, no React import needed

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true
  },
  "include": ["src"]
}
```

## Common fixes (pitfalls)

- **TS6133 unused `React` import**: With `jsx: "react-jsx"` (Vite default), do not `import React from 'react'`. Import only hooks: `import { useState, useEffect } from 'react';`.
- **TS2322 on `<label>`**: Use `htmlFor`, never `htmlForm`. `htmlForm` is not a valid React/HTML attribute.
- **Accessibility**: Every `<input>` needs a `<label htmlFor="...">` or `aria-label`. Placeholder is not a substitute for an accessible name.
- **Reduced motion**: Wrap CSS animations/transitions in `@media (prefers-reduced-motion: reduce) { ... }` and set `animation-duration: 0.01s` there.

## Verification commands

```bash
npm --prefix <frontend-dir> install
npm --prefix <frontend-dir> test -- --run
npm --prefix <frontend-dir> run build
web_audit({"path":"<frontend-dir>"})
```

Build must pass `tsc` + `vite build`. Tests must pass. `web_audit` must score 100/100 with zero high findings before declaring done.