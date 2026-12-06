# DOS2 JavaScript Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — replace the project's Python tooling and test suites with Node.js and Vitest while preserving generated data, artwork, browser behavior, and native damage replay.

**Architecture** — one Vitest config provides the `unit`, `browser`, and opt-in `native` projects. The Node miner shares a v13 archive reader and stages output before publication. The original tools and a same-install scratch baseline remain available until the replacement gates pass.

**Tech stack** — Node.js 24 LTS, npm, JavaScript ES modules, Vite, Vitest, Vitest Browser Mode with its Playwright provider, Sharp, and one verified Unicorn backend.

**Spec** — [2026-12-06 JavaScript migration design](../specs/2026-12-06-javascript-migration-design.md)

## Global constraints

- Begin execution only after the user approves this plan. Use the Git worktree skill, then the selected Superpowers execution workflow. Use the repository's `node D:/github-agent/identity.mjs git ...` helper for commits. Each commit step is local.
- Use Node.js 24 LTS and the project's four-space ES module style. Pin a matching Vitest and browser-provider release in the lockfile. New dependencies must install with prebuilt artifacts or JavaScript on the required platforms, without a Python build step.
- Keep the static application, game coverage, schemas, output paths, and hosting behavior. Ship no generated-content changes from this migration. Keep scratch outputs, game binaries, and emulator binaries out of Git and the site artifact.
- `npm test` uses only shipped files and Node. `npm run test:e2e` uses headless Microsoft Edge. `npm run regenerate -- "<DOS2 install>"` uses local game data without a browser. `npm run test:native -- "<DOS2 install>"` requires supported executables and the selected emulator.
- Retire Python only after same-install regeneration and both-edition native replay pass, and after the original browser and shipped-data coverage is accounted for. A native backend failure or an unexplained staged difference blocks the full cutover.

## Review focus

| Failure mode | Owning check |
| --- | --- |
| An updated executable has the expected image base but different bytes. | Task 3 rejects its fingerprint before mapping or emulation. |
| A port collision points browser tests at an old build. | Task 4 holds the preview port open and expects setup to fail. |
| A multipart archive entry is truncated even though its table looks valid. | Task 5 checks the member, expected size, and path in the failure. |
| Lossless encoding changes color data under fully transparent journal pixels. | Task 6 round-trips a transparent pixel with nonzero RGB. |
| A generation failure after artwork extraction gives the checkout mixed outputs. | Task 8 forces failure after staging artwork and verifies prior files byte for byte. |

---

### Task 1 — Capture the comparison baseline

**Files** — read the existing `tests/check_app.py`, `tests/check_native_damage.py`, `tools/mining/{extract_artwork,extract_book_art,mine,names}.py`, `public/data/`, `public/assets/`, and `tools/mining/icon-map.json`. Write evidence only to the scratch workspace.

**Produces** — a scratch checkout at the approved design revision, `DOS2_INSTALL` pointing to the same install throughout verification, SHA-256 for `Classic/EoCApp.exe` and `DefEd/bin/EoCApp.exe`, and baseline browser, replay, dataset, and asset evidence.

- [ ] In the scratch checkout on Windows, run `npm ci` and `npm run build`. Start a loopback preview, then run `py tests/check_app.py http://127.0.0.1:4173/` against the shipped files. Record any pre-existing failures and the assertion sites.
- [ ] Run `py tests/check_native_damage.py "$env:DOS2_INSTALL"` and hash both executable paths with `Get-FileHash -Algorithm SHA256`. Capture both editions' observed values at the original replay assertion boundaries with a scratch-only instrumented copy if needed. Establish a passing reference for both layouts before accepting a Node backend.
- [ ] Run `py tools/mining/extract_artwork.py "$env:DOS2_INSTALL"`, `py tools/mining/extract_book_art.py "$env:DOS2_INSTALL"`, and `py tools/mining/mine.py "$env:DOS2_INSTALL"` in that order. Run the existing name checks with `py tools/mining/names.py "$env:DOS2_INSTALL/DefEd/Data" "$env:DOS2_INSTALL/Data"`. Record the archive and output manifests, original banner crop pixels, and the regenerated JSON, images, font, and icon map. Rebuild and run the browser check from the regenerated scratch tree. Keep shipped and regenerated outcomes labeled separately. No tracked commit for this task.

### Task 2 — Port the shipped-data checks to Vitest

**Files** — create `vitest.config.js` and `tests/unit/catalog-data.test.js`. Modify `package.json`, `package-lock.json`, and `eslint.config.js` only if the Node and browser test files need scoped globals. Source checklist is `tests/check_app.py:9–90`.

**Produces** — `npm test` runs `vitest run --project unit`. The `unit` project includes `tests/unit/**/*.test.js` and resolves data and image paths relative to the source checkout under test.

- [ ] Pin Vitest and Sharp and add the `unit` project and `test` script.
- [ ] Write `checks shipped sprite exceptions` and assert the sorted identifiers equal `['Classic:QUEST_MusticalOmelet_A', 'Classic:Quest_Food_SurvivalBread', 'Definitive Edition:VUL_Feather_Normal']` (use code-point order). Assert every mapped recipe sprite is in bounds and has an alpha byte above zero within its rectangle. Port every other file-backed assertion, including metadata links and Lockpick's 40% loot evidence.
- [ ] Implement the atlas checks with one Sharp RGBA decode per sheet. Reuse the existing JSON and icon map as fixtures. Run `npm test` and `npm run lint` against shipped files. In a scratch copy, move a mapped sprite past the atlas bounds in both the recipe and icon map. Confirm the suite fails at that rectangle, then restore and rerun green. Commit the Vitest unit suite.

### Task 3 — Port native replay and select the emulator

**Files** — create `tests/native/{builds,pe-image,replay,unicorn-backend,native-damage.test}.js`, `tests/unit/pe-image.test.js`, and `scripts/test-native.js`. Modify `vitest.config.js`, `package.json`, and `package-lock.json`. Read `tests/check_native_damage.py:22–728` and the current exports in `src/{damage,hit,strikes}.js`.

**Consumes** — Task 1 hashes and raw replay results. **Produces** — `mapPeImage(buffer, build) -> { bytes, base, sizeOfImage }`, `openEmulator() -> Promise<Emulator>`, `createReplay(image, build) -> Promise<Replay>`, and the `native` project scoped to `tests/native/**/*.test.js`. `Replay` exposes the fixture operations from the Python closure and `close()`. Keep the emulator adapter scoped to the memory, register, hook, execution, and teardown operations the replay calls.

- [ ] Write `rejects an unknown executable before emulation` with `expect(() => mapPeImage(changedBytes, build)).toThrow(/unsupported.*executable/i)` even when the image base remains `0x140000000`. Add a synthetic accepted-fingerprint PE fixture whose truncated raw section throws with the section named. Run `npm test -- tests/unit/pe-image.test.js` and confirm missing mapping fails.
- [ ] Implement PE validation and bounded mapped-image construction for the verified layouts. Check the whole-file digest before interpreting fixed offsets. Run the focused unit tests and verify the rejection paths without the game or Unicorn installed.
- [ ] Add `tests/native/native-damage.test.js` fixtures by preserving the loops, inputs, and assertions from Python. For each edition compare the observed replay values to Task 1, then compare the same results to direct calls to `src/damage.js`, `src/hit.js`, and `src/strikes.js`. Include signed rounding, hit and critical thresholds, shield blocks, mixed armour, transfer flags and routing, statuses, weapon endpoints, and all three level-map modes at levels 1–35. Confirm the suite fails before a usable backend is supplied.
- [ ] Try the published x86-only WASM build first. Check a 64-bit memory round trip, XMM register bits, code-hook address and stop position, then the rounding-sensitive fixtures. If the WASM candidate fails full parity, test the pinned prebuilt Unicorn Windows DLL via a Node FFI adapter with checksum verification, and use Windows UCRT `powf` where required. Keep only the backend that passes. If neither passes, report the failure and retain the Python replay. Do not take the cutover step.
- [ ] Implement `scripts/test-native.js` to require one install path and run only the `native` Vitest project, passing it through `DOS2_INSTALL` with argument-safe process invocation and returning Vitest's status. Run `npm run test:native -- "$env:DOS2_INSTALL"` and require every assertion for both editions. Run `npm run test:native` and require a clear usage error and nonzero status. Run `npm test` and `npm run lint`, then commit the replay and its single selected backend.

### Task 4 — Port the full Edge browser check

**Files** — create `tests/browser/{setup,commands,scenarios,app.test}.js` and `tests/unit/browser-setup.test.js`. Modify `vitest.config.js`, `package.json`, and `package-lock.json`. Use `tests/check_app.py:91–921` as the coverage checklist.

**Consumes** — the `unit` project and local production build entry point. **Produces** — `startProductionPreview() -> Promise<{ url, close }>` from `setup.js`, and `runAppScenario(scenario, url) -> Promise<{ observations, pageErrors, consoleErrors }>` as a Vitest browser command. `npm run test:e2e` runs `vitest run --project browser`.

- [ ] Write `rejects a stale preview server` with `await expect(startProductionPreview()).rejects.toThrow(/port|already in use/i)` while another process owns `127.0.0.1:4173`. Add a browser diagnostics scenario that throws an uncaught error and calls `console.error` in the app page. Assert that both unique messages appear in their respective result arrays. Confirm red before wiring the harness.
- [ ] Configure Browser Mode with the matching Playwright provider, Chromium `msedge` channel, and headless execution. Register `setup.js` as global setup for the browser project. Build and serve `dist/` on `127.0.0.1:4173` with strict port handling. Provide `appUrl` to the project and close the preview on teardown. Open a fresh top-level app page with the provider, attach error listeners before navigation, and close the page in `finally`. Reset app storage between independent scenarios and preserve it during navigation within a scenario. Keep the runner page at its own origin.
- [ ] Port each original scenario and expected value into `scenarios.js` and `app.test.js`. Keep state-dependent chains together, use locator waits for observations, and include the alias sweeps, add-on persistence, back and forward navigation, input and focus, both editions' combat calculations, and the exact responsive width sweep `[320, 480, 650, 800, 1000, 1280, 1920]`. Assert empty page and console errors for normal scenarios. Use Vitest assertions and Playwright only as the provider.
- [ ] Run `npm test`, `npm run test:e2e`, and `npm run lint`. Verify the browser flow uses the new build and the preview releases its port after success and after a deliberate failure. Compare the scenario checklist against the Python baseline before committing the browser suite.

### Task 5 — Port archive reading

**Files** — create `tools/mining/pak.js` and `tests/unit/pak.test.js`. Modify `package.json` and its lockfile for the selected raw LZ4 decoder. Reference `tools/mining/pak.py` and the package overlays in `mine.py` and `names.py`.

**Produces** — `openPak(path) -> { path, priority, entries, read(member) }` with an insertion-ordered `Map` of members and `read(member) -> Buffer`, plus `archives(dataDir) -> Iterable<Pak>` in current discovery order. Keep reads synchronous and bounded for these local CLI tools.

- [ ] Write a synthetic v13 archive fixture using the 40-byte footer and 280-byte directory entry. Assert raw, zlib, and raw LZ4 members decode to the exact input bytes. For a member in `_1.pak`, assert `expect(() => pak.read('Public/test.txt')).toThrow(/_1\.pak.*Public\/test\.txt.*(size|truncat)/i)` after truncating the part. Cover invalid magic, unsupported codecs, an out-of-range directory, and discovery order for packages with tied priorities. Confirm red with `npm test -- tests/unit/pak.test.js`.
- [ ] Implement buffer decoding, range and output-length checks, sorted archive discovery including `Localization/English.pak`, and multipart reads. Preserve highest priority wins and existing tie order at the lookup sites. Use Node `zlib` and a raw LZ4 block decoder.
- [ ] Run `npm test -- tests/unit/pak.test.js`, then compare member bytes or SHA-256 against the Python reader for real raw, compressed, localized, and multipart inputs available in the install. If the install has no multipart input, use the explicit synthetic fixture. Run lint and commit the reader.

### Task 6 — Port artwork and the icon map

**Files** — create `tools/mining/{extract_artwork,extract_book_art}.js` and `tests/unit/artwork.test.js`. Update npm dependencies for the DDS/XML readers as needed. Reference the two same-named Python modules and the tracked icon map.

**Consumes** — Task 5 `openPak` and `archives`. **Produces** — `extractArtwork(install, assetsDir) -> Promise<IconMap>` and `extractBookArt(install, assetsDir) -> Promise<void>`. Both write only to the supplied output directory. `IconMap` has the existing edition, key, and `[filename, x, y, width, height]` structure.

- [ ] Write a small compressed SWF bitmap and a constructed RGBA round-trip test with `[17, 29, 43, 0]`. Assert the journal output retains all four bytes. Test atlas UV rounding at a fractional edge and a malformed bitmap length. Confirm red with `npm test -- tests/unit/artwork.test.js`.
- [ ] Port the atlas and banner extraction, supported SWF tags, premultiplied alpha conversion, tooltip tile layout, and font extraction. Choose DDS and XML decoders against actual installed formats. Use Sharp lossless/exact WebP for the journal and quality 92 for the 1920 × 528 banner crop.
- [ ] Run focused tests and the artwork extractors into scratch. Compare icon map coordinates, sprite bounds, decoded journal RGBA, visible atlas pixels and alpha, and font bytes against Task 1. Verify the original banner crop pixels before encoding, output dimensions after encoding, and visual parity. Run lint and commit the artwork port without generated media.

### Task 7 — Port catalog and acquisition generation

**Files** — create `tools/mining/{names,item_stats,placements,story_sources,loot,catalog,mine}.js` and `tests/unit/mining-data.test.js`. Each Node module replaces the corresponding Python module. Use the existing parsers and their order as the semantic reference.

**Consumes** — `archives(dataDir)` and the artwork `IconMap`. **Produces** — `resolver(dataDir) -> Lookup`, `placements(files, lookup) -> { items, owners }`, `storySources(files, lookup) -> Sources`, `lootSources(files, owners, lookup) -> Sources`, `buildCatalog(rows, files, lookup, sprites, scans, moduleNames) -> Catalog`, `damageRules(files) -> Rules`, `itemDetails(rows, files, lookup, sprites, catalog, virtual) -> { items, attacks }`, and `mine(install, iconMap) -> Datasets`. `Datasets` contains `recipes`, `items`, `damage`, `attacks`, `catalog`, `acquisition`, and `sources`. `files` and `virtual` map virtual paths to the winning archives. Preserve the current source representation until the final acquisition encoding.

- [ ] Write small parser fixtures asserting a UTF-8 BOM leaves the first `new` record readable, an unknown lookup ID returns itself, a missing icon has no value, a placement at `(2.5, -1.5)` emits `X 2, Z -2`, and a simple 2-of-3 loot row emits `2/3 of listed row weight`. Assert matching patch priority selects an entire winning file. Run `npm test -- tests/unit/mining-data.test.js` and confirm red.
- [ ] Port localization, templates and aliases, stats and inheritance, and placement/loot/story recovery. Preserve rational loot labels, explicitly match Python tie-to-even coordinate formatting, and retain first-seen acquisition string indexing with `null` at index `0`. Use ordered collections where order is observable. Port the original `names.py` known-ID lookups as checks on both real edition inputs during migration verification.
- [ ] Port catalog and recipe assembly and the seven-dataset manifest interface. Keep source order, SHA-256 of raw recipe table bytes, the original addon and legacy scope rules, and duplicate resolution. Run the focused tests, then call `mine()` on the installed data and Task 6 staged icon map. Deep-compare parsed outputs to Task 1, preserving arrays and source references. Run lint and commit the catalog port without regenerated data.

### Task 8 — Integrate staged Node regeneration

**Files** — create `tools/mining/regenerate.js` and `tests/unit/regenerate.test.js`. Modify `package.json`. Keep the file set defined by the assets, seven datasets, and `tools/mining/icon-map.json`.

**Consumes** — `extractArtwork`, `extractBookArt`, and `mine`. **Produces** — `regenerate(install, outputRoot) -> Promise<void>` and `npm run regenerate -- "<DOS2 install>"`. The CLI uses the repository root as `outputRoot`, while acceptance can call the function against a scratch checkout. The install path is read-only.

- [ ] Write `preserves prior outputs when generation fails after artwork staging`. Use a temporary output root with sentinel data, assets and icon map. Mock the artwork module to stage a changed image and `mine()` to throw. Assert each original sentinel buffer is unchanged and the command rejects. Include a staged icon reference to a missing atlas and assert it blocks publication. Run `npm test -- tests/unit/regenerate.test.js` and confirm red before wiring the staging path.
- [ ] Implement staging, artwork-first sequencing, cross-file validation and publication. Verify all datasets parse, recipe IDs and source indices resolve, and sprite references have existing assets and in-bounds rectangles. Keep the existing public paths, publish only managed outputs, and preserve prior output on generation or validation failure. Keep Edge out of the command.
- [ ] Run the focused test and lint. In a scratch checkout containing the Node port run `npm run regenerate -- "$env:DOS2_INSTALL"`, compare all generated files against the baseline rules, then run `npm test` and `npm run test:e2e` from that scratch checkout. A shipped-data expectation that also fails with identical semantics against the same-install Python output can be recorded as a source-data difference. Require the unchanged shipped-data assertions to pass against shipped files and explain every staged discrepancy before committing the CLI. Do not stage generated artifacts.

### Task 9 — Remove Python and verify the clean workflow

**Files** — remove both `tests/check_*.py` files and the ten tracked `tools/mining/*.py` modules. Modify `README.md`, `AGENTS.md`, `.gitignore`, and `.github/workflows/pages.yml`. Keep the committed spec, plan, lockfile, and tracked generated output.

- [ ] Review each coverage checklist while the originals are still present. Require evidence for Tasks 1–8, including both native builds and browser checks on staged output. If native parity or another cutover gate is missing, retain the affected original and report the unfulfilled acceptance criterion.
- [ ] Remove the superseded scripts and `__pycache__/` ignore. Document `npm test`, `npm run test:e2e`, `npm run test:native -- "<DOS2 install>"`, and `npm run regenerate -- "<DOS2 install>"`, including Edge and selected backend prerequisites. Add `npm test` between lint and build in the existing Pages job. Check that tracked `.py` files and Python execution references in operational scripts, workflows, README and AGENTS are gone. Historical design and plan references are expected.
- [ ] In a clean Node 24 environment without Python available, run `npm ci`, `npm run lint`, `npm test`, and `npm run build` and require zero exit failures. Inspect `dist/` for the static application and confirm it excludes test code, emulator code, and game executables.
- [ ] On Windows run `npm run test:e2e` against shipped files and `npm run test:native -- "$env:DOS2_INSTALL"` against both supported executables. Run `npm run regenerate -- "$env:DOS2_INSTALL"` in scratch, compare against the same-install baseline, and exercise the staged build with Node and Edge. Confirm the migration diff has no changes under `src/`, `public/data/`, `public/assets/`, or to `tools/mining/icon-map.json`. Commit the cutover and record the exact verification results and any evidenced baseline differences.
