import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';

import { buildCatalog } from './catalog.js';
import { damageRules, itemDetails } from './item_stats.js';
import { lootSources } from './loot.js';
import { compare, decodeText, endsWithAny, humanize, priorityFiles, records, resolver, startsWithAny, trimPipes } from './names.js';
import { archives } from './pak.js';
import { placements } from './placements.js';
import { storySources } from './story_sources.js';

const moduleNames = {
    Shared: 'Shared',
    ArmorSets: 'Armour Sets',
    CMP_CraftingOverhaul: 'Crafter’s Kit',
    CMP_SummoningImproved_Kamil: 'Pet Power',
    AS_GrowYourHerbs: 'Herb Gardens',
    CMP_LevelUpEquipment: 'Equipment Upgrades',
    CMP_OrganizedContainers_Marek: 'Organized Containers',
    AS_BlackCatPlus: 'Black Cat Plus',
    AS_ToggleSpeedAddon: 'Toggle Speed',
    CMP_EnemyRandomizer_Kamil: 'Enemy Randomizer',
    CMP_DivineTalents_Kamil: 'Divine Talents',
    CMP_FTJRespec_Kamil: 'Fort Joy Magic Mirror',
};
const actions = {
    Consume: 'Consumed',
    Transform: 'Transformed',
    None: 'Retained',
    Poison: 'Poisoned',
    Boost: 'Enhanced',
    LevelUp: 'Leveled up',
};
const editions = [['Definitive Edition', 'DefEd/Data'], ['Classic', 'Data']];
const itemStatFiles = ['Armor.txt', 'Weapon.txt', 'Object.txt', 'Potion.txt', 'Shield.txt'];
const acquisitionFields = ['kind', 'name', 'region', 'detail', 'source', 'addon'];

/**
 * Read crafting tables containing new records and data fields.
 *
 * @param {string} text - Crafting table text.
 * @yields {Array} Record kind, ID and data fields.
 */
function* blocks(text) {
    for (const block of text.split(/^new /mu).slice(1)) {
        const header = /^(\w+)(?: "([^"]*)")?[^\S\n]*$/mu.exec(block);

        if (header?.index === 0) {
            const fields = Object.fromEntries([...block.matchAll(/^data "([^"]+)" "([^"]*)"/gmu)]
                .map(([, key, value]) => [key, value]));

            yield [header[1], header[2], fields];
        }
    }
}

/**
 * Resolve recipe categories, properties, and their preview names.
 *
 * @param {Map} files - Winning stats archives.
 * @param {import('./names.js').Lookup} lookup - Item name resolver.
 * @returns {object} Category, property and preview lookups.
 */
function supportingTables(files, lookup) {
    const categories = new Map();
    const properties = new Map();
    const previews = new Map();
    const categoryRows = new Map();

    for (const [member, pak] of files) {
        if (member.includes('/Stats/Generated/Data/') && itemStatFiles.includes(basename(member))) {
            for (const [key, data, parent] of records(pak.read(member))) {
                categoryRows.set(key, [data.ComboCategory, parent]);
            }
        } else if (member.endsWith('ItemComboPreviewData.txt')) {
            for (const [, key, data] of blocks(decodeText(pak.read(member)))) {
                if (data.Tooltip) {
                    previews.set(key, trimPipes(data.Tooltip));
                }
            }
        }
    }

    for (const key of categoryRows.keys()) {
        let ancestor = key;
        const seen = new Set();

        while (categoryRows.has(ancestor) && !seen.has(ancestor)) {
            seen.add(ancestor);

            const [category, parent] = categoryRows.get(ancestor);

            if (category !== undefined) {
                for (const value of category.split(/[;,]/u).filter(Boolean)) {
                    const label = value.trim();

                    if (!categories.has(label)) {
                        categories.set(label, new Set());
                    }

                    categories.get(label).add(key);
                }

                break;
            }

            ancestor = parent;
        }
    }

    for (const [member, pak] of files) {
        if (!member.endsWith('/ItemComboProperties.txt')) {
            continue;
        }

        let prop;

        for (const [kind, key, data] of blocks(decodeText(pak.read(member)))) {
            if (kind === 'ItemComboProperty') {
                prop = key;
                previews.set(key, trimPipes(data.PreviewTooltip ?? humanize(key)));
            } else if (kind === 'ItemComboPropertyEntry') {
                if (!properties.has(prop)) {
                    properties.set(prop, new Set());
                }

                const object = data.ObjectID;
                const candidates = categories.get(object);
                let values = [lookup(object)];

                if (data.Type === 'Category') {
                    values = candidates?.size ? [...candidates].map(lookup) : [previews.get(object) ?? humanize(object)];
                }

                for (const label of values) {
                    properties.get(prop).add(label);
                }
            }
        }
    }

    return { categories, properties, previews };
}

/**
 * Read generated crafting combinations and result variants.
 *
 * @param {string} text - Generated ItemCombos table.
 * @returns {object} Recipes and variants in file order.
 */
function parseCombinations(text) {
    const recipes = new Map();
    const outcomes = new Map();

    for (const [kind, key, fields] of blocks(text)) {
        if (kind === 'ItemCombination') {
            assert(!recipes.has(key), `Duplicate recipe ${key}`);
            recipes.set(key, fields);
        } else if (kind === 'ItemCombinationResult') {
            const split = key.lastIndexOf('_');
            const parent = key.slice(0, split);
            const number = Number(key.slice(split + 1));

            assert(split !== -1 && Number.isInteger(number), `Invalid recipe variant ${key}`);

            if (!outcomes.has(parent)) {
                outcomes.set(parent, []);
            }

            outcomes.get(parent).push([number, fields]);
        } else {
            throw new Error(`Unknown record ${kind}`);
        }
    }

    for (const parent of outcomes.keys()) {
        assert(recipes.has(parent), `Missing recipe for variant ${parent}`);
    }

    return { recipes, outcomes };
}

/**
 * Use the authored preview or a representative ingredient icon for an equipment effect.
 *
 * @param {Array<string>} affected - Ingredient IDs affected by the recipe.
 * @param {Array<string>} modifiers - Stat modifiers applied.
 * @param {string} previewIcon - Authored preview icon.
 * @param {import('./names.js').Lookup} lookup - Item name and icon resolver.
 * @param {Map} categories - Items by crafting category.
 * @param {object} sprites - Icon map for the edition.
 * @returns {Array} Selected icon and optional example item name.
 */
function effectIcon(affected, modifiers, previewIcon, lookup, categories, sprites) {
    const coating = modifiers.some((modifier) => modifier.startsWith('Boost_Weapon_Crafting_Damage_'));

    if (!coating && previewIcon) {
        return [previewIcon];
    }

    for (const ingredient of affected) {
        const icon = lookup.icon(ingredient);

        if (icon && Object.hasOwn(sprites, icon.toLowerCase())) {
            return [icon];
        }

        if (coating) {
            for (const example of [...(categories.get(ingredient) ?? [])].sort(compare)) {
                const key = lookup.icon(example);

                if (key && Object.hasOwn(sprites, key.toLowerCase())) {
                    return [key, lookup(example)];
                }
            }
        }
    }

    return [];
}

/**
 * Build one recipe using its ordered ingredients and result variants.
 *
 * @param {string} key - Recipe ID.
 * @param {object} fields - Authored recipe fields.
 * @param {Array} variants - Numbered result variants.
 * @param {import('./names.js').Lookup} lookup - Item name and icon resolver.
 * @param {object} tables - Categories, properties and preview labels.
 * @param {object} sprites - Icon map for the edition.
 * @param {string} module - Recipe module.
 * @returns {object} Recipe.
 */
function makeRecipe(key, fields, variants, lookup, tables, sprites, module) {
    const { categories, properties, previews } = tables;
    const ingredients = [];

    for (let index = 1; index <= 5; index += 1) {
        const id = fields[`Object ${index}`];

        if (!id) {
            continue;
        }

        const kind = fields[`Type ${index}`];
        const label = kind === 'Object' ? lookup(id) : (previews.get(id) ?? humanize(id));
        const rarity = fields[`ItemRarity ${index}`] ?? '';
        const action = actions[fields[`Transform ${index}`]];

        assert(action, `Unknown ingredient transform for ${key} ingredient ${index}`);

        const item = { id, name: `${rarity} ${label}`.trim(), action };
        let options = [];

        if (kind === 'Category') {
            options = [...(categories.get(id) ?? [])].map(lookup);
        } else if (kind === 'Property') {
            options = [...(properties.get(id) ?? [])];
        }

        if (options.length) {
            item.alternatives = [...new Set(options)].sort(compare);
        }

        ingredients.push(item);
    }

    const notes = [];
    const results = [];
    const modifiers = [];
    const affected = ingredients.filter(({ action }) => ['Enhanced', 'Poisoned', 'Leveled up', 'Transformed'].includes(action))
        .map(({ id }) => id);
    let title;
    let previewIcon;

    for (const [number, result] of variants.sort(([left], [right]) => left - right)) {
        for (const index of [1, 2]) {
            const id = result[`Result ${index}`];

            if (id) {
                const item = { id, name: lookup(id), amount: Number(result[`ResultAmount ${index}`] ?? 1) };

                if (variants.length > 1) {
                    item.variant = number;
                }

                results.push(item);
            }
        }

        const preview = result.PreviewStatsID;

        title ||= trimPipes(result.PreviewTooltip ?? '') || (preview && lookup(preview));
        previewIcon ||= [result.PreviewIcon, lookup.icon(preview || '')].find((icon) => icon && Object.hasOwn(sprites, icon.toLowerCase()));

        const modifier = result['Boost 1'];

        if (modifier) {
            modifiers.push(modifier);
            notes.push(`Equipment effect: ${humanize(modifier.replace(/^Boost_/u, ''))}.`);
        }
    }

    if (variants.length > 1) {
        notes.push(`The game lists ${variants.length} possible outcomes.`);
    }

    if (!results.length && !notes.length) {
        notes.push('This combination acts on the ingredients. The recipe table specifies no separate output item.');
    }

    if (fields.AutoLevel === '1') {
        notes.push('The game sets the crafted item’s level automatically.');
    }

    if (!title) {
        if (results.length) {
            title = results[0].name;
        } else if (fields['Transform 1'] === 'LevelUp') {
            title = `${ingredients[0].name.replace(/ Upgrade$/u, '')} Upgrade`;
        } else {
            title = ingredients.map(({ name }) => name).join(' + ');
        }
    }

    let category = fields.RecipeCategory;

    if (!category || category === 'None') {
        category = module === 'CMP_LevelUpEquipment' ? 'Equipment upgrades' : 'Other combinations';
    }

    const recipe = {
        id: key,
        name: title,
        category,
        ingredients,
        results,
        notes: notes.join(' '),
        station: previews.get(fields.CraftingStation) ?? humanize(fields.CraftingStation ?? ''),
        sprite: null,
    };

    if (!results.length) {
        const [icon, example] = effectIcon(affected, modifiers, previewIcon, lookup, categories, sprites);

        if (icon) {
            recipe.sprite = sprites[icon.toLowerCase()];
            recipe.iconKey = icon;
        }

        if (example) {
            recipe.iconExample = example;
        }

        if (previewIcon && previewIcon !== icon) {
            recipe.previewIconKey = previewIcon;
        }
    }

    return recipe;
}

/**
 * Read Classic's legacy recipes with their separate scope and transform notes.
 *
 * @param {string} text - Legacy ItemCombos table.
 * @param {import('./names.js').Lookup} lookup - Item name resolver.
 * @yields {object} Legacy recipe.
 */
function* legacyRecipes(text, lookup) {
    for (const line of text.split(/\r\n?|\n/u)) {
        if (!line.trim() || line.trimStart().startsWith('//')) {
            continue;
        }

        const match = /^use (\w+) (\S+) on (\w+) (\S+) with transform code (\w+) parameters ([\w,]+) autolevel \d+ autoValue \d+\s*$/u.exec(line);

        assert(match, `Invalid Classic recipe: ${line}`);

        const [, aKind, a, bKind, b, action, params] = match;
        const ingredients = [[a, aKind], [b, bKind]].map(([id, kind]) =>
            ({ id, name: kind === 'object' ? lookup(id) : humanize(id), action: '' }));
        const results = params.split(',').slice(0, 2).filter((id) => id !== '0').map((id) => ({ id, name: lookup(id), amount: 1 }));

        yield {
            id: `legacy_${a}_${b}`,
            name: results[0]?.name ?? ingredients.map(({ name }) => name).join(' + '),
            category: 'Legacy combinations',
            ingredients,
            results,
            station: '',
            sprite: null,
            notes: `From the legacy Classic table. Availability in play is unverified. Transform code: ${action}.`,
        };
    }
}

/**
 * Collect recipes in winning virtual file order and record the raw member hashes.
 *
 * @param {Map} files - Winning stats archives.
 * @param {import('./names.js').Lookup} lookup - Item name and icon resolver.
 * @param {object} sprites - Icon map for the edition.
 * @param {string} edition - Edition label.
 * @param {Array} evidence - Manifest to append in table order.
 * @returns {Array} Edition recipes.
 */
function editionRecipes(files, lookup, sprites, edition, evidence) {
    const tables = supportingTables(files, lookup);
    const rows = [];

    for (const [member, pak] of files) {
        if (!member.toLowerCase().endsWith('/itemcombos.txt')) {
            continue;
        }

        const raw = pak.read(member);
        const text = decodeText(raw);
        const module = member.split('/')[1];
        let scope = startsWithAny(module, ['AS_', 'CMP_']) ? 'Optional add-on' : 'Base game';
        let records;

        if (member.includes('/Generated/')) {
            const { recipes, outcomes } = parseCombinations(text);

            records = [...recipes].map(([key, fields]) => makeRecipe(key, fields, outcomes.get(key) ?? [], lookup, tables, sprites, module));
            assert.equal(records.length, text.split('new ItemCombination "').length - 1);
        } else {
            records = [...legacyRecipes(text, lookup)];
            scope = 'Legacy definition';
        }

        const archive = basename(pak.path);

        for (const row of records) {
            for (const item of row.results) {
                const icon = lookup.icon(item.id);

                if (icon) {
                    item.iconKey = icon;
                    item.sprite = sprites[icon.toLowerCase()] ?? null;
                }
            }

            if (row.results.length) {
                row.sprite = row.results[0].sprite ?? null;
            }

            Object.assign(row, {
                edition,
                module: moduleNames[module] ?? (module.startsWith('DivinityOrigins') ? 'Origins' : module),
                scope,
                source: `${archive} / ${member}`,
            });
        }

        rows.push(...records);
        evidence.push({
            edition, archive, priority: pak.priority, member,
            sha256: createHash('sha256').update(raw).digest('hex'), records: records.length,
        });
    }

    return rows;
}

/**
 * Intern catalog and owner source strings in first-seen order, with null at index zero.
 *
 * @param {object} catalogs - Edition catalogs in generation order.
 * @param {object} tableOwners - Edition ownership maps in generation order.
 * @returns {object} Acquisition strings and encoded owners.
 */
export function encodeAcquisition(catalogs, tableOwners) {
    const values = new Map([[null, 0]]);
    /**
     * Normalize an acquisition record and intern its source fields.
     *
     * @param {object} original - Authored acquisition source.
     * @returns {Array<number>} Indices into the source string table.
     */
    const sourceCodes = (original) => {
        const source = { ...original };
        const match = /(?:Mods|Public)\/((?:AS|CMP)_[^/]+)\//u.exec(source.source);

        if (source.region) {
            source.region = source.region.replaceAll('’', '\'');
        }

        if (match) {
            const module = match[1];

            source.addon = moduleNames[module] ?? humanize(module.replace(/^(?:CMP_|AS_)/u, ''));
        }

        return acquisitionFields.map((field) => {
            const value = source[field] ?? null;

            if (!values.has(value)) {
                values.set(value, values.size);
            }

            return values.get(value);
        });
    };

    for (const catalog of Object.values(catalogs)) {
        for (const item of catalog.values()) {
            if (item.sources) {
                item.sources = item.sources.map(sourceCodes);
            }
        }
    }

    const owners = Object.fromEntries(Object.entries(tableOwners).map(([edition, tables]) => [
        edition, Object.fromEntries([...tables].map(([table, sources]) => [table, sources.map(sourceCodes)])),
    ]));

    return { strings: [...values.keys()], owners };
}

/**
 * Read both installed editions and assemble all seven data payloads.
 *
 * @param {string} install - Game installation directory.
 * @param {object} iconMap - Edition icon maps from artwork extraction.
 * @returns {object} Recipes, items, damage, attacks, catalog, acquisition and sources.
 */
export function mine(install, iconMap) {
    const recipes = [];
    const sources = [];
    const items = {};
    const damage = {};
    const attacks = {};
    const catalogs = {};
    const tableOwners = {};

    for (const [edition, subdir] of editions) {
        const dataDir = join(install, subdir);
        const packages = [...archives(dataDir)];
        const lookup = resolver(dataDir, packages);
        const sprites = iconMap[edition];
        const virtual = priorityFiles(packages);
        const files = new Map([...virtual].filter(([member]) => member.includes('/Stats/')
            && endsWithAny(member, ['.txt', '_Description.lsb', '_DisplayName.lsb'])));
        const rows = editionRecipes(files, lookup, sprites, edition, sources);
        const { items: placed, owners } = placements(virtual, lookup);
        const scripted = storySources(virtual, lookup);
        const tablesByItem = lootSources(virtual, new Map(), lookup);
        const catalog = buildCatalog(rows, files, lookup, sprites, [placed, scripted, tablesByItem], moduleNames);
        const details = itemDetails(rows, files, lookup, sprites, catalog, virtual);

        recipes.push(...rows);
        catalogs[edition] = catalog;
        tableOwners[edition] = owners;
        items[edition] = details.items;
        attacks[edition] = details.attacks;
        damage[edition] = damageRules(files);
    }

    assert(recipes.every((row) => row.name && row.ingredients.length), 'Recipe has no name or ingredients');

    const acquisition = encodeAcquisition(catalogs, tableOwners);
    const catalog = Object.fromEntries(Object.entries(catalogs).map(([edition, records]) => [edition, Object.fromEntries(records)]));

    return { recipes, items, damage, attacks, catalog, acquisition, sources };
}
