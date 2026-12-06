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

Use ES modules, four-space JavaScript indentation, and single quotes. Use kebab-case for custom element tags and their module filenames. Reuse existing components and DOM helpers. Add JSDoc where ESLint requires it. For game data corrections, update the extractor and regenerate from a local game installation using the commands in `README.md`. Keep provenance in the generated source manifest.

## Testing

Install Python Playwright and Pillow, then run `py tests/check_app.py http://127.0.0.1:4173/` with the preview server running. It checks generated data and exercises the app in headless Microsoft Edge. Cover mobile and desktop interactions for shared UI changes. For combat arithmetic changes, run `py tests/check_native_damage.py INSTALL` with `pefile`, `unicorn`, and the installed game. See the README for details.

## Commits and Pull Requests

Use short, imperative commit subjects such as “Resolve item aliases against game templates.” Describe the behavior change and verification in the PR. Link relevant issues and attach before-and-after screenshots for visible UI changes. On the maintainer's Windows host, automated Git and GitHub contributions use `node D:/github-agent/identity.mjs git ...` or `node D:/github-agent/identity.mjs gh ...`.
