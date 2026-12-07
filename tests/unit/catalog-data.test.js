import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { expect, test } from 'vitest';

const root = new URL('../../', import.meta.url);

/**
 * Read a shipped JSON fixture from this checkout.
 *
 * @param {string} path - Fixture path relative to the checkout.
 * @returns {object} Parsed fixture.
 */
function readJson(path) {
    return JSON.parse(readFileSync(new URL(path, root), 'utf8'));
}

const recipes = readJson('public/data/recipes.json');
const iconMaps = readJson('tools/mining/icon-map.json');
const metadata = readJson('public/data/items.json');
const catalog = readJson('public/data/catalog.json');
const definitive = 'Definitive Edition';
const definitiveItems = catalog[definitive];

test('checks shipped sprite exceptions', () => {
    const missing = new Set();

    for (const { edition, results } of recipes) {
        for (const output of results) {
            if (!output.sprite) {
                missing.add(`${edition}:${output.id}`);
            }
        }
    }

    expect([...missing].sort()).toEqual([
        'Classic:QUEST_MusticalOmelet_A',
        'Classic:Quest_Food_SurvivalBread',
        'Definitive Edition:VUL_Feather_Normal',
    ]);

    const feathers = recipes.flatMap(({ results }) => results.filter(({ id }) => id === 'VUL_Feather_Normal'));

    expect(feathers.length).toBeGreaterThan(0);

    for (const { name } of feathers) {
        expect(name).toBe('Vulture Feather');
    }
});

test('checks mapped recipe sprites against atlas pixels', async () => {
    const mapped = recipes.flatMap((recipe) => {
        const { edition, results } = recipe;
        const items = results.length ? results : [recipe];

        return items.filter(({ sprite }) => sprite).map(({ id, iconKey, sprite }) => ({ edition, id, iconKey, sprite }));
    });
    const sheetNames = new Set(mapped.map(({ sprite }) => sprite[0]));
    const sheets = new Map(await Promise.all([...sheetNames].map(async (sheet) => {
        const path = fileURLToPath(new URL(`public/assets/${sheet}`, root));
        const atlas = await sharp(path).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });

        expect(atlas.info.channels, sheet).toBe(4);

        return [sheet, atlas];
    })));

    for (const { edition, id, iconKey, sprite } of mapped) {
        const identity = `${edition}:${id}`;

        expect(sprite, identity).toEqual(iconMaps[edition][iconKey.toLowerCase()]);

        const [sheet, x, y, width, height] = sprite;
        const { data, info } = sheets.get(sheet);
        const rectangle = `${identity} in ${sheet} at (${x}, ${y}, ${width}, ${height})`;
        const inBounds = [x, y, width, height].every(Number.isInteger)
            && x >= 0 && y >= 0 && width > 0 && height > 0
            && x + width <= info.width && y + height <= info.height;

        expect(inBounds, `${rectangle} must fit inside the ${info.width}×${info.height} atlas`).toBe(true);

        let hasAlpha = false;

        for (let row = y; row < y + height && !hasAlpha; row++) {
            const start = (row * info.width + x) * 4 + 3;

            for (let offset = start; offset < start + width * 4; offset += 4) {
                if (data[offset] > 0) {
                    hasAlpha = true;
                    break;
                }
            }
        }

        expect(hasAlpha, `${rectangle} must contain a pixel with nonzero alpha`).toBe(true);
    }
});

test('links recipe outputs and catalog items to edition metadata', () => {
    for (const { edition, results } of recipes) {
        for (const { id } of results) {
            expect(Object.hasOwn(metadata[edition], id), `${edition}:${id}`).toBe(true);
        }
    }

    for (const [edition, items] of Object.entries(catalog)) {
        for (const id of Object.keys(items)) {
            expect(Object.hasOwn(metadata[edition], id), `${edition}:${id}`).toBe(true);
        }
    }

    expect(metadata.Classic.SCROLL_Haste.skills[0].name).toBe('Haste');
    expect(metadata[definitive].LOOT_Rune_Thunder_Small.groups['Socketed in armour']).toEqual(['+5% Air resistance']);
    expect(metadata[definitive].SCROLL_Target_TentacleLash.skills[0].hit.attribute).toBe('Strength');
});

test('checks catalog sprites against the icon map', () => {
    for (const [edition, items] of Object.entries(catalog)) {
        for (const [id, { sprite, iconKey }] of Object.entries(items)) {
            if (sprite) {
                expect(sprite, `${edition}:${id}`).toEqual(iconMaps[edition][iconKey.toLowerCase()]);
            }
        }

        expect(items.Gen_Container_Indestructible).not.toHaveProperty('sprite');

        expect(items.LTS_Campfire_A.sprite).toBeDefined();
        expect(items.LTS_Campfire_A.sprite).toEqual(iconMaps[edition].portrait_lts_campfire_a);
    }

    expect(definitiveItems.CON_GYH_Empty_Bucket.sprite).toBeDefined();
    expect(definitiveItems.CON_GYH_Empty_Bucket.sprite).toEqual(iconMaps[definitive].herb_pot);
    expect(definitiveItems.WPN_FTJ_UNIQUE_AncientEmpireSword.sprite).toBeDefined();
    expect(definitiveItems.WPN_FTJ_UNIQUE_AncientEmpireSword.sprite).toEqual(iconMaps[definitive].item_wpn_lizards_sword_1h_b_var);
});

test('shows the weapon as the coating recipe icon', () => {
    const coatingNotes = [
        'Equipment effect: Weapon Crafting Damage Poison.',
        'Equipment effect: Weapon Crafting Damage Fire.',
    ];
    const coatings = recipes.filter(({ results, notes }) =>
        results.length === 0 && coatingNotes.some((prefix) => notes.startsWith(prefix)));

    expect(coatings.length).toBeGreaterThan(0);

    const axes = new Map();

    for (const recipe of coatings) {
        expect(recipe.iconKey, `${recipe.edition}:${recipe.id}`).not.toBe(recipe.previewIconKey);

        if (recipe.id === 'Poison_Axe') {
            axes.set(recipe.edition, recipe);
        }
    }

    expect(axes.get(definitive).iconKey).toBe('Item_WPN_Human_Normal_Axe_A');
    const classicAxe = axes.get('Classic');

    expect(classicAxe.ingredients[1].alternatives).toContain(classicAxe.iconExample);
});

test('preserves catalog coverage and display names', () => {
    const itemCount = Object.values(definitiveItems).reduce((count, item) => count + 1 + (item.templateIds?.length ?? 0), 0);

    expect(itemCount).toBeGreaterThan(2_500);
    expect(definitiveItems).not.toHaveProperty('Stats_Burning');
    expect(definitiveItems).not.toHaveProperty('Stats_Hasted');
    expect(definitiveItems.TOOL_Dye_Black.category).toBe('Materials');
    expect(definitiveItems.FUR_BoilingPot_A.category).toBe('Tools & Containers');
    expect(definitiveItems.SCROLL_Haste.category).toBe('Scrolls');
    expect(definitiveItems.SKILLBOOK_Ranger_FirstAid.category).toBe('Skillbooks');
    expect(definitiveItems.CON_GYH_Empty_Bucket.name).toBe('Clay-Filled Bucket');

    for (const { edition, id, ingredients } of recipes) {
        for (const { name } of ingredients) {
            expect(name, `${edition}:${id}`).not.toContain('_');
        }
    }

    for (const items of Object.values(catalog)) {
        expect(items).not.toHaveProperty('0560542d-03f4-4267-b46f-36423862422d');
    }
});

test('keeps Dreamer Pipe effects in sync with item metadata', () => {
    for (const edition of Object.keys(catalog)) {
        const mixes = recipes.filter((recipe) => recipe.edition === edition && recipe.scriptedEffect);

        expect(mixes.filter(({ scope }) => scope === 'Base game'), edition).toHaveLength(7);

        for (const { ingredients, scriptedEffect: { lines } } of mixes) {
            const [{ id }] = ingredients;
            const details = metadata[edition][id].groups['Dreamer Pipe effects'];

            expect(details, `${edition}:${id}`).toEqual(lines);
            expect(lines.at(-1), `${edition}:${id}`).toBe(id.endsWith('_Potent') ? 'Duration: 600 seconds' : 'Duration: 300 seconds');
        }

        const ferocity = metadata[edition].QUEST_Herbmix_Ferocity.groups['Dreamer Pipe effects'];

        expect(ferocity.slice(0, 2), edition).toEqual(['+2 starting AP', '+2 AP recovery per turn']);
    }
});

test('describes Lockpick loot weight and unknown world drop chance', () => {
    const { strings } = readJson('public/data/acquisition.json');
    const lootDetails = definitiveItems.TOOL_Lockpick.sources
        .filter(([kind]) => strings[kind] === 'Loot table')
        .map(([, , , detail]) => strings[detail]);

    expect(lootDetails.some((detail) =>
        detail.includes('40% of listed row weight') && detail.includes('World drop chance is unknown'))).toBe(true);
});
