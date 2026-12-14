# AGENTS.md

This file provides guidance to Codex (Codex.ai/code) when working with code in this repository.

## Build Commands

```bash
npm run build        # Full build: CSS + JS
npm run build:css    # node scripts/build-css.js → dist/vitra.css + dist/vitra.min.css
npm run build:js     # esbuild src/vitra.js → dist/vitra.js (iife, global Vitra) + sourcemap
npm run dev          # npx serve . (serves from root, loads index.html demo)
```

No test framework. Validate manually via `index.html` demo page in browser.

## Architecture

**CSS-only core** with optional vanilla JS. Zero runtime dependencies.

### CSS Layer Order (must be preserved)

Defined in `src/01-tokens.css`, concatenated by `scripts/build-css.js` in this order:

```
tokens, glass, particles, motion, layout, components, utilities
```

Source files: `src/00-themes.css` → `src/01-tokens.css` → `src/02-glass.css` → `src/03-particles.css` → `src/04-motion.css` → `src/05-layout.css` → `src/06-components.css` → `src/07-utilities.css`

`dist/` files are committed (framework distribution). Never use `@import` in CSS source — build concatenates files.

### JavaScript Module (`src/vitra.js`)

Single IIFE exposing `window.Vitra` with five submodules:

| Module | Lines | Public API |
|--------|-------|------------|
| `Vitra.theme` | ~35–226 | `get()`, `set()`, `toggle()`, `init()` |
| `Vitra.particles` | ~233–374 | `spawn()`, `destroy()`, `limits()` |
| `Vitra.reveal` | ~381–471 | `init()`, `count()`, `reset()` |
| `Vitra.modal` | ~478–629 | `open()`, `close()` |
| `Vitra.tooltip` | ~636–806 | `show()`, `hide()`, `init()` |

Auto-initializes on `DOMContentLoaded` via `_parseDataConfig()` reading JSON from `data-config` attribute.

### Theme System

`[data-theme="name"]` on `<html>`. 8 presets: `light`, `dark`, `auto`, `pastel`, `neon`, `earth`, `mono`, `midnight`. Adding a new theme requires: `src/00-themes.css` (CSS block) + `VALID_THEMES` array in `src/vitra.js` + `<option>` in `index.html`.

### Key Constraints

- All CSS classes prefixed `.vitra-`, all tokens prefixed `--vitra-`
- Particle limits: 40 desktop / 15 mobile (enforced in JS)
- All animation layers must include `@media (prefers-reduced-motion: reduce)` blocks
- `@supports (backdrop-filter: ...)` guards all glassmorphism — always provide solid-color fallback
- Console warnings use `[Vitra Module]` prefix pattern, never `console.error()`
- Private JS members prefixed `_`

### Where to Add New Code

- **New component:** `src/06-components.css` + JS in `src/vitra.js` IIFE + `docs/integration.md`
- **New utility:** `src/07-utilities.css` inside `@layer utilities { ... }`
- **New theme:** `src/00-themes.css` + `VALID_THEMES` in JS + demo `<option>`
- **New CSS layer:** new `src/NN-name.css` + update `@layer` directive in `src/01-tokens.css` + add to `sourceFiles` in `scripts/build-css.js`
