import { catalog, itemInfo, records, searchText } from '../data.js';
import { collator } from '../dom.js';
import { disabledAddons } from '../filters.js';
import { indexAcquisition, tableRoutes } from './sources.js';

const chapters = ['Potions', 'Food', 'Arrows', 'Grenades', 'Weapons', 'Armour', 'Runes', 'Skillbooks', 'Scrolls',
    'Materials', 'Tools & Containers', 'Books & Notes', 'Quest Items', 'Miscellaneous',
    'Equipment upgrades', 'Other combinations', 'Legacy combinations'];
const chapterArt = {
    Potions: 'Air Resistance Potion', Food: 'Apple Pie', Arrows: 'Arrowhead', Grenades: 'Nailbomb Grenade',
    Weapons: 'Improvised Staff', Armour: 'Armour of the Eternals', Runes: 'Small Thunder Rune',
    Skillbooks: 'Acid Infusion Skillbook', Scrolls: 'Haste Scroll', 'Tools & Containers': 'Lockpicks',
    Materials: 'Long Branch', 'Books & Notes': 'Book',
};
const variants = new Map(catalog.map((item) => [`${item.edition}|${item.id}`, item]));
const namesByEdition = new Map();

for (const item of catalog) {
    const key = `${item.edition}|${item.name.trim().toLowerCase()}`;
    const names = namesByEdition.get(key) || [];

    names.push(item);
    namesByEdition.set(key, names);
}

/**
 * Find an available recipe ingredient by game ID or its recorded display name.
 *
 * @param {string} edition - Game edition that supplies the recipe.
 * @param {string} name - Ingredient or accepted alternative name.
 * @param {string} [id] - Ingredient game ID, when available.
 * @returns {object|undefined} The linked item, if the catalog has a matching record.
 */
function ingredientItem(edition, name, id) {
    const exact = variants.get(`${edition}|${id}`);

    if (exact && !disabledAddons.has(exact.addon)) {
        return exact;
    }

    return namesByEdition.get(`${edition}|${name.trim().toLowerCase()}`)?.find((item) => !disabledAddons.has(item.addon));
}

/**
 * Resolve a recipe output against its own edition's catalog.
 *
 * @param {object} recipe - Crafting record from the installed game.
 * @param {object} output - Recipe output with an item ID.
 * @returns {object|undefined} The catalog variant when it is indexed.
 */
function resultItem(recipe, output) {
    return variants.get(`${recipe.edition}|${output.id}`);
}

/**
 * Translate legacy recipe buckets into current catalog chapters.
 *
 * @param {object} recipe - Crafting record from the installed game.
 * @returns {string} The chapter used when an output has no item record.
 */
function fallbackCategory(recipe) {
    if (recipe.category === 'Objects') {
        return 'Miscellaneous';
    }

    if (recipe.category === 'Grimoire') {
        return recipe.name.includes('Scroll') ? 'Scrolls' : 'Skillbooks';
    }

    return recipe.category;
}

/**
 * Check whether a method belongs to a named result in the selected chapter.
 *
 * @param {object} recipe - Crafting record from the installed game.
 * @param {string} name - Displayed output name.
 * @param {string} chapter - Selected catalog chapter.
 * @returns {boolean} Whether the method belongs in the chapter.
 */
function recipeInChapter(recipe, name, chapter) {
    const outputs = recipe.results.filter((i) => i.name === name);

    return outputs.length
        ? outputs.some((i) => (resultItem(recipe, i)?.category || fallbackCategory(recipe)) === chapter)
        : fallbackCategory(recipe) === chapter;
}

const symbols = new Map(chapters.map((cat) => [cat,
    (catalog.find((i) => i.category === cat && i.name === chapterArt[cat] && i.sprite)
        || catalog.find((i) => i.category === cat && i.sprite) || records.find((r) => r.category === cat && r.sprite))?.sprite]));

// Index each actual output, including co-products. Keep in-place uses under their preview name.
/**
 * Group recipes under their output names and keep effect-only methods searchable.
 *
 * @param {object[]} rows - Recipes visible for the selected content.
 * @param {string} gear - Equipment type, or an empty string for all types.
 * @returns {Map<string, object>} Recipe groups keyed by item display name.
 */
function groupItems(rows, gear) {
    const groups = new Map();

    for (const r of rows) {
        if (gear && !r.results.length) {
            continue;
        }

        const names = r.results.length
            ? r.results.filter((i) => !gear || resultItem(r, i)?.gear === gear).map((i) => i.name)
            : [r.name];

        for (const name of new Set(names)) {
            if (!groups.has(name)) {
                groups.set(name, { name, recipes: [] });
            }

            groups.get(name).recipes.push(r);
        }
    }

    return groups;
}

/**
 * Join the item catalog to recipe groups and build the acquisition index.
 *
 * @param {Map<string, object>} groups - Item groups in the current index.
 * @param {object[]} items - Catalog variants available in the active edition and add-ons.
 * @param {Map} routes - Owner links keyed by edition and loot table.
 * @param {string} acquisition - Selected acquisition kind, or an empty string.
 * @param {string} region - Selected region, or an empty string.
 * @returns {object[]} The joined groups in alphabetical order.
 */
function addCatalog(groups, items, routes, acquisition, region) {
    for (const item of items) {
        if (!groups.has(item.name)) {
            groups.set(item.name, { name: item.name, recipes: [] });
        }

        (groups.get(item.name).items ||= []).push(item);
    }

    for (const group of groups.values()) {
        group.items ||= [];
        group.nameText = searchText(group.name).trim();
        group.aliasText = group.items.flatMap((item) => (item.aliases || []).map((name) => searchText(name).trim()));
        const methodCategories = group.recipes.flatMap((r) => r.results.length
            ? r.results.filter((i) => i.name === group.name).map((i) => resultItem(r, i)?.category || fallbackCategory(r))
            : [fallbackCategory(r)]);

        group.categories = [...new Set([...group.items.map((i) => i.category), ...methodCategories])];
        indexAcquisition(group, routes, acquisition, region);
        group.craftable = group.recipes.some((r) => r.results.some((i) => i.name === group.name));
    }

    return [...groups.values()].sort((a, b) => collator.compare(a.name, b.name));
}

let viewKey;
let indexedGroups;

/**
 * Check whether a recipe is available in the player's selected game content.
 *
 * @param {object} recipe - Crafting record from the installed game.
 * @param {string} edition - Game edition, or an empty string for all editions.
 * @param {boolean} legacy - Whether to include Classic legacy recipes.
 * @returns {boolean} Whether the recipe is in scope.
 */
function recipeAvailable(recipe, edition, legacy) {
    return (!edition || recipe.edition === edition)
        && (recipe.scope !== 'Optional add-on' || !disabledAddons.has(recipe.module))
        && (recipe.scope !== 'Legacy definition' || legacy);
}

/**
 * Find recipes that use any variant of the item and collect their distinct outputs.
 *
 * @param {object} group - Item whose ingredient uses should be listed.
 * @param {string} edition - Game edition, or an empty string for all editions.
 * @param {boolean} legacy - Whether to include Classic legacy recipes.
 * @returns {object[]} Named results or in-place combination previews, with their icons.
 */
function craftingUses(group, edition, legacy) {
    const idsByEdition = new Map();
    const name = group.name.toLowerCase();
    const uses = new Map();

    for (const item of group.items) {
        const ids = idsByEdition.get(item.edition) || new Set();

        ids.add(item.id.toLowerCase());

        for (const id of item.templateIds || []) {
            ids.add(id.toLowerCase());
        }

        if (item.stat) {
            ids.add(item.stat.toLowerCase());
        }

        idsByEdition.set(item.edition, ids);
    }

    for (const recipe of records) {
        const ids = idsByEdition.get(recipe.edition);

        if (!ids || !recipeAvailable(recipe, edition, legacy) || !recipe.ingredients.some((ingredient) =>
            ids.has(ingredient.id.toLowerCase()) || ingredient.alternatives?.some((alternative) => alternative.toLowerCase() === name))) {
            continue;
        }

        const outputs = recipe.results.length ? recipe.results : [recipe];

        for (const output of outputs) {
            if (output.name === group.name) {
                continue;
            }

            const previous = uses.get(output.name);
            const item = recipe.results.length ? resultItem(recipe, output) : ingredientItem(recipe.edition, output.name);
            const preview = previous?.item && (!item || (!previous.effect && previous.item.sprite)) ? previous.item : item;

            uses.set(output.name, {
                name: output.name,
                sprite: preview?.sprite || previous?.sprite || output.sprite,
                item: preview,
                effect: !recipe.results.length && (previous?.effect ?? true),
            });
        }
    }

    return [...uses.values()].sort((a, b) => collator.compare(a.name, b.name));
}

/**
 * Find craftable books teaching the exact skill of a scroll without a recipe.
 *
 * @param {object} scroll - Scroll entry to match.
 * @param {object[]} groups - Catalog entries for the active editions and add-ons.
 * @returns {object[]} Craftable skillbook entries, using the same skill and edition.
 */
function relatedSkillbooks(scroll, groups) {
    if (scroll.craftable || !scroll.categories.includes('Scrolls')) {
        return [];
    }

    const skills = new Set(scroll.items.flatMap((item) =>
        (itemInfo[item.edition]?.[item.id]?.skills || []).filter((skill) => skill.kind === 'Casts skill' && skill.id)
            .map((skill) => `${item.edition}|${skill.id}`)));

    if (!skills.size) {
        return [];
    }

    return groups.filter((group) => group.categories.includes('Skillbooks') && group.recipes.some((recipe) =>
        recipe.results.some((output) => output.name === group.name
            && itemInfo[recipe.edition]?.[output.id]?.skills?.some((skill) =>
                skill.kind === 'Teaches skill' && skills.has(`${recipe.edition}|${skill.id}`)))));
}

/**
 * Reuse the combined index until an edition, source, or equipment filter changes.
 *
 * @param {string} edition - Game edition, or an empty string when both are active.
 * @param {string} acquisition - Selected acquisition kind, or an empty string.
 * @param {string} region - Selected region, or an empty string.
 * @param {string} gear - Equipment type, or an empty string for all types.
 * @param {string} chapter - Current chapter, used to scope equipment filtering.
 * @param {boolean} legacy - Whether to include Classic legacy recipes.
 * @returns {object[]} Groups for the active catalog filters.
 */
function currentIndex(edition, acquisition, region, gear, chapter, legacy) {
    const key = JSON.stringify([edition, acquisition, region, gear, gear && chapter, legacy, [...disabledAddons]]);

    if (key === viewKey) {
        return indexedGroups;
    }

    const rows = records.filter((r) => recipeAvailable(r, edition, legacy));
    const items = catalog.filter((i) => (!edition || i.edition === edition) && !disabledAddons.has(i.addon)
        && (!gear || (i.category === chapter && i.gear === gear)));

    indexedGroups = addCatalog(groupItems(rows, gear), items, tableRoutes(acquisition, region), acquisition, region);
    viewKey = key;

    return indexedGroups;
}

export { chapters, resultItem, recipeInChapter, symbols, currentIndex, craftingUses, ingredientItem, relatedSkillbooks };
