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

Skill-linked items show the skill's localized description, fixed effects, ability requirements, and range where the game defines them. Scrolls display their item's use AP separately from the learned spell's AP, Source, memory and cooldown. Damage and other state-dependent values in descriptions are presented as scaling rather than given a character-specific total. Grenades, special arrows, and equipment that grants a skill use the same underlying skill data. Herbmix effects and durations come from the Dreamer Pipe story rules and the statuses they apply.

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

The game data and artwork ship with the project. Regenerating them from an installed copy of the game requires Python with lz4 and Pillow. From this folder in PowerShell:

```powershell
$install = 'C:\Games\steam\steamapps\common\Divinity Original Sin 2'
py -m pip install lz4 Pillow
py tools/mining/extract_artwork.py $install
py tools/mining/extract_book_art.py $install
py tools/mining/mine.py $install
```

## Project layout and checks

- `src/main.js` wires the catalog, filters, and views to the page. `src/catalog/` handles indexing, search, and acquisition data. `src/view/` handles the rendered entries, recipes, inspector, and scrollbar.
- `public/data/` holds the generated JSON and source manifest. `public/assets/` holds extracted artwork and fonts.
- `tools/mining/` contains the game extractors and their icon map. `tests/check_app.py` checks the catalog data and exercises the app in headless Microsoft Edge.

Run `npm run lint` to check the JavaScript with the published JavaScript and JSDoc configs and `--max-warnings 0`. For browser checks, install Python Playwright and Pillow, start `npm run preview`, then run `py tests/check_app.py http://127.0.0.1:4173/`. The check runs headlessly and never opens the game.

Both configuration packages are installed from the public npm registry. Run `npm outdated @notmike101/eslint-config-js @notmike101/eslint-config-jsdoc` to check for published updates. Use `npm update @notmike101/eslint-config-js @notmike101/eslint-config-jsdoc` to install compatible releases, then rerun lint.
