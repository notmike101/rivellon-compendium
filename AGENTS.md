# Repository Guidelines

## Project Structure

The Rivellon Compendium is a static Vite app for Divinity: Original Sin 2 Classic and Definitive Edition. `index.html` is the entry point. `src/catalog/` owns indexing, search, and acquisition logic. `src/components/` contains reusable custom elements, and `src/view/` renders item and combat views. Generated JSON and its source manifest live in `public/data/`, extracted artwork and fonts in `public/assets/`, extraction scripts in `tools/mining/`, and checks in `tests/`.

## Build and Run

Use Node.js 24 LTS and run commands from the repository root.

- `npm ci` installs locked dependencies.
- `npm run dev` starts Vite on loopback. Open the URL it prints.
- `npm run lint` runs the published `@notmike101` JavaScript and JSDoc ESLint configs with zero warnings allowed.
- `npm run build` writes the static site to `dist/`. `npm run preview` serves that build locally.

## Coding Style and Data

Use ES modules, four-space JavaScript indentation, and single quotes. Use kebab-case for custom element tags and their module filenames. Reuse existing components and DOM helpers. Add JSDoc where ESLint requires it. For game data corrections, update the extractor and run `npm run regenerate -- "<DOS2 install>"` with both editions installed. Keep provenance in the generated source manifest.

## Testing

- `npm test` runs the unit suite, including shipped catalog and artwork checks.
- `npm run test:e2e` builds and serves the production app for headless browser checks. Install Microsoft Edge and cover mobile and desktop interactions for shared UI changes.
- `npm run test:native -- "<DOS2 install>"` replays combat arithmetic on Windows using the x86 Unicorn.js WebAssembly backend from `npm ci`. It requires both supported executables. See the [README](README.md#project-layout-and-checks) for the executable paths and SHA-256 fingerprints.

## Commits and Pull Requests

Use short, imperative commit subjects such as “Resolve item aliases against game templates.” Describe the behavior change and verification in the PR. Link relevant issues and attach before-and-after screenshots for visible UI changes. On the maintainer's Windows host, automated Git and GitHub contributions use `node D:/github-agent/identity.mjs git ...` or `node D:/github-agent/identity.mjs gh ...`.
