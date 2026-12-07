# The Rivellon Compendium

## Run locally

Use Node.js 24 LTS and run:

```powershell
npm ci
npm run dev
```

Open the loopback URL Vite prints. All item data, fonts, and artwork are served locally. Run `npm run build` to write the production site to `dist/`, and `npm run preview` to serve that build locally. The contents of `dist/` can also be served by a static host.

## Browse the compendium

**Crafting** switches between all items, craftable items, and items with no recipe in the enabled content. It combines with **Acquisition**, which filters by merchant stock, world placements, NPC loot, quest or scripted grants, or entries listed in loot tables. **Region** narrows placement and owner links. See **Acquisition** below the recipes for merchant and NPC names, regions, pickups, and map coordinates. Internal table names and roll weights are in **Game records**. Unlocated loot shows a single explanation in the main view. The compendium includes independent pickups and equipment in addition to crafting ingredients and outputs.

Direct placements describe what the campaign maps contain. Generated stock and drops list eligible tables and authored owners. A percentage is shown only as a share of listed weight on an eligible single-draw subtable. It does not establish the chance of getting the item in play. Unmapped entries remain browsable.

The item chapters separate skillbooks from scrolls and put materials, tools and containers, books and notes, and quest items in their own sections. Select **Weapons** for a weapon-type filter or **Armour** for a slot filter. Internal status-only definitions without recorded item evidence are excluded from the catalog.

The contents page shows every category and its item count. Each entry groups the methods for its named output. A method with several possible results or co-products is indexed under each distinct output name. Combinations that work on an existing item are marked **Use / effect**. Counts refer to unique display names, so variant IDs that share a name stay together.

Use the alphabet to jump within the filtered results, or search by item or crafting ingredient name. Search tries close spellings when the current filters produce no exact matches. The initial view includes all mapped add-ons. Open **Add-ons** to choose which ones to include, or pick **Disable all** for the base campaign. Choices are saved when the browser allows local storage. **Classic content** controls whether to include legacy definitions when browsing Classic.

The parchment, binding edges, scrollbar arrows, dot ornaments, diamond thumb, and Quadraat typeface are extracted from the installed Definitive Edition journal and GUI resources. The scrollbar bitmaps come from journal.swf in Patch8.pak. The floating inspector uses the nine frame tiles from tooltip.swf in the same archive. The browser draws the scrollbar track to fit the available height.

Index entries show a brief preview of the item. Select the name or icon to open its shareable page with properties, variants, crafting methods, and acquisition. **Used in** links to recipes' finished items and in-place combinations that accept this item. **Back to the index** restores the search and filters you came from. Type in the fixed header's search field on an item page to start a fresh search in the current edition. Each crafting method shows ingredient handling and outcomes directly. Select an ingredient's name or icon to open its item page. Ingredient categories list their concrete inputs under **Accepted items**. Open **Game data** for the original game record. Hover over or focus an ingredient, output, variant, or Used in link to inspect its available properties. Click or tap a recipe output to keep its tooltip open. Press Escape to dismiss it.

**items.json** records available item properties from the edition's inherited item stats, rune boosts, skill definitions and root templates. Displayed values describe the item definition. Rolled modifiers, character-dependent damage and armour totals, and merchant prices depend on the game state.

Skill-linked items show the skill's localized description, fixed effects, ability requirements, and range where the game defines them. Scrolls display their item's use AP separately from the learned spell's AP, Source, memory and cooldown. Grenades, special arrows, and equipment that grants a skill use the same underlying skill data. Herbmix effects and durations come from the Dreamer Pipe story rules and the statuses they apply.

**Character profiles** stores attributes, combat abilities, and combat conditions in browser local storage. Item pages and tooltips estimate supported direct hits using edition-specific constants mined from `Public/Shared/Stats/Generated/Data/Data.txt`. The level-to-base-damage routine follows the installed executable traces (Definitive Edition `0x141cf0340` and `0x141ceefd0`, Classic `0x1418b8ca0` and `0x1418b7e90`). Weapons default to character level and can use a separate item level. Weapon-based skills and arrows use the optional basic attack range from the character sheet. Armour-based skills use the relevant current armour or shield value. Applicable attacks can use an elevation setting and show a separate critical range. Final range assembly remains approximate and excludes target defences and random item rolls.

**Combat** searches mined attack definitions, including summon loadouts and the attacks added by infusions. The skill panel distinguishes direct-hit estimates from sourced coefficients, projectiles, surfaces, and recurring damage statuses. Summon and secondary damage coefficients describe the underlying game records, with final hit totals dependent on the active summon and target. Equipment pages save rune selections for the displayed edition and variant. Configured weapon runes are included in the damage-type components shown before character bonuses.

**Check damage with known inputs** in Combat uses the native direct-skill roll sequence with an explicit integer damage source, effective multipliers, post-roll boost, and damage-type ability bonus. It stops before later combat bonuses and target defences. It applies to supported direct spells, armour-based skills, and direct summon moves with a defined spread. Weapon-based skills and recurring statuses use separate damage paths. The native replay described below compares the discrete fixture rolls with the installed executable instructions in an emulator, independently of the live DOS2 session.

**Check weapon or status damage** fills the endpoints automatically for catalog weapons, mined summon weapons, and supported recurring effects once an effective level is set. It defaults to the active character’s level or the profile’s weapon item level for catalog weapons. A summon or status can use a different effective level. The weapon level map calls different base curves for player weapons, monster weapons, and effects such as Burning, then applies the record’s spread, damage percentages, named boosts, and rounding. The Classic and Definitive Edition replay checks the level map and weapon initializer against every distinct mined damage profile across levels 1–35. Burning ticks use the integer midpoint of the resolved component with the source’s damage-type bonus. For catalog weapons, select observed base and elemental damage bonuses from the installed DeltaModifier and Weapon tables. The options model the selected damage rolls alongside fixed bonuses and runes. Item generation odds and rarity combinations remain outside the model.

**Active effects and target defences** uses effective attacker and target stats. It includes Flesh Sacrifice, effective outgoing and incoming percentages, the target’s armour and resistance, and the edition’s resistance changes from Burning and Wet. The target resolver applies the incoming adjustment, truncates resistance’s contribution, then distributes the result to armour and vitality or reports healing above 100% resistance. The native replay checks both editions’ resistance and armour instructions at `0x1418c8b9a` and `0x1418c8c8c` in Definitive Edition, and `0x1414a7532` and `0x1414a7656` in Classic.

**Hit and critical rolls** shows the weapon hit threshold from effective accuracy, dodge and flat adjustments. Enter rolls from 0 through 99 to resolve the hit and critical checks. The first ten failed weapon roll values, starting at the hit threshold, produce the game's Dodge result when the target has Duck Duck Goose. The critical toggle covers an already established guaranteed critical, such as a valid backstab. The spell rules support Savage Sortilege. Effective accuracy and critical stats come from the attacker, and a hit's contextual damage bonuses are added before truncating each component. The engine routines checked for this are `0x141c902e0` and `0x141c8a1b0` in Definitive Edition, and `0x14185ff20` and the hit resolution code starting at `0x14185a247` in Classic. Hit and critical rolls are supplied or compared as thresholds. The calculator does not try to predict the game's next random value.

**Additional damage components** accepts other damage types for the same hit. A catalog weapon's other damage types can populate the rows, and each entry takes its own resistance. The physical and magic armour pools are shared across the hit. Corrosive and armour-only Magic consume their pool before ordinary damage, and piercing goes to vitality. The native replay checks armour allocation in `0x141cba170` and `0x141cba230` in Definitive Edition, and `0x14185a576` and `0x1418db8b0` in Classic.

**Shield Blocking** is checked after a weapon hit connects and before the critical roll. A positive Blocking stat succeeds when the zero-based block roll is equal to or below that stat. A blocked attack contributes zero damage. These branches are replayed at `0x141c8a65a` and `0x14185a33c`.

**Damage transfers** supports active links between configured targets. On the normal hit path, Guardian Angel rounds the transferred share of each component after the original target's resistance and leaves the remainder on that target. Shackles of Pain truncates its copied components and preserves the original hit. Normal hit transfers use the already adjusted components. The direct resolver, also used by status ticks, forwards the full signed component through Guardian Angel, including the healing value produced by resistance above 100%. Each recipient evaluates its defences. The Shackles flags permit two copies of a packet and suppress a third, including when Guardian Angel sits between two copies. The corresponding direct Guardian copies are at `0x1418c8d50` and `0x1414a7732`, and the direct Shackles flag checks are at `0x1418c93a2` and `0x1414a7f8e`. Configure one effective link per target. The calculator stops and reports a repeated Guardian link because it has no runtime eligibility state for resolving that cycle.

**Independent strikes** uses distinct hit, block, critical and optional damage values for each strike. A target carries forward its own armour, including armour consumed by an earlier transfer. The Onslaught, Blitz Attack and Barrage counts come from the installed skill records. Blitz Attack starts with two targets selected. Provide the observed strike order for forks or skills that choose their next target from the battlefield. Blank rolls leave the result conditional on an ordinary connected strike unless the thresholds force another outcome. Position, target acquisition, deaths, and status changes between strikes still require game context.

The native weapon check runs the level-map dispatch, the weapon record’s endpoint initializer, and the component aggregation routine. Their addresses in the verified builds are `0x141cf02e0`, `0x141d62f03`, and `0x141cc6d00` for Definitive Edition, and `0x1418b8c40`, `0x141947b63`, and `0x1418c8b90` for Classic. The fixtures supply the installed edition’s stat constants and inherited damage records and replay those routines independently of the live process.

## Source and coverage

The miner indexes the installed v13 Larian archives in each edition, selects each virtual crafting table by package-header priority, and retains different ingredient combinations even when they produce the same item. The manifest in **sources.json** records the edition, archive, path, priority, SHA-256 of the extracted table, and number of records.

| Installed tables | Records |
| --- | ---: |
| Definitive Edition campaign, including Armour Sets | 798 |
| Definitive Edition optional modules | 207 |
| Classic generated crafting tables | 897 |
| Classic legacy definitions | 32 |

Counts refer to combination records. A record can have several outputs or modify an existing item. The legacy table ships alongside the generated Classic tables and can overlap with them. Its availability during play is unverified.

Names come from the English localization, root templates, crafting previews, and item progression tables of each edition. Equipment with multiple progression names uses the first ordinary name. The legacy Classic outputs Bread and Omelet have readable names but no assigned icon in their item definitions. Vulture Feather is a descriptive label for the undefined VUL_Feather_Normal intermediate referenced by a Definitive Edition crafting table. Illustrations come from the Definitive Edition loading screen and patched inventory and object portrait atlases for each edition. Crafted items use the icon referenced by their output ID. Poisoned and flaming weapon entries use the game's weapon category art or an eligible weapon from the edition's crafting data. Other in-place effects can use their authored recipe illustration. Shared stat records with conflicting template art and no clear match use a neutral glyph, as do outputs with no verified icon. Acquisition coverage includes named pickup templates, inventory stats, recorded crafting outputs, placed items, authored container/NPC/trade loot references, and directly recoverable story links. Remaining gaps include unresolved script variables and conditional events, imported level-template instances, and generated gear or loot whose runtime eligibility cannot be established from the tables. Named table-backed sources can require particular levels, conditions, or loot rolls.

## Regenerate from a local installation

The game data and artwork ship with the project. To regenerate them, run `npm ci` and pass the root of a local installation with both editions to the Node extractor.

```powershell
npm run regenerate -- "<DOS2 install>"
```

Regeneration stages and validates the data, artwork, and icon map before replacing the managed files. If backup cleanup fails, the command can report an error after publishing the new files. If `.regenerate-publish/` remains, inspect the outputs and retained backups before clearing that directory and retrying. A failed rollback also leaves backups there for recovery.

## Project layout and checks

- `src/main.js` wires the catalog, filters, and views to the page. `src/catalog/` handles indexing, search, and acquisition data. `src/view/` handles the rendered entries, recipes, inspector, and scrollbar.
- `public/data/` holds the generated JSON and source manifest. `public/assets/` holds extracted artwork and fonts.
- `tools/mining/` contains the game extractors and their icon map. `tests/` contains the unit, browser, and native replay checks.

After `npm ci`, run `npm run lint` to check the JavaScript with the published JavaScript and JSDoc configs and `--max-warnings 0`. Run `npm test` for the unit suite, including checks on the shipped catalog and artwork. With Microsoft Edge installed, run `npm run test:e2e` to build and serve the production site on loopback and exercise it in headless Edge.

For native combat replay on Windows, run `npm run test:native -- "<DOS2 install>"`. The replay uses the x86 Unicorn.js WebAssembly backend (`@alexaltea/unicorn-js` 2.1.4) installed by `npm ci`. It reads both executables from disk and checks their SHA-256 before replay.

| Edition | Executable relative to the install root | File version | SHA-256 |
| --- | --- | --- | --- |
| Classic | `Classic/EoCApp.exe` | `3.0.226.993` | `effbb37d738329372e7285d2388bccc051f363e75523e333e5f67d1fbb00dd2b` |
| Definitive Edition | `DefEd/bin/EoCApp.exe` | `3.6.117.3735` | `1d14a07cb7f22eba64559789f826c9fc3a6c54c420fe6f1c8532316b5e33a33d` |

Both configuration packages are installed from the public npm registry. Run `npm outdated @notmike101/eslint-config-js @notmike101/eslint-config-jsdoc` to check for published updates. Use `npm update @notmike101/eslint-config-js @notmike101/eslint-config-jsdoc` to install compatible releases, then rerun lint.
