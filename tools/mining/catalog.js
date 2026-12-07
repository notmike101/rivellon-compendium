import { inherited, itemTypes, label, readStats } from './item_stats.js';
import { campaignModule, compare, startsWithAny } from './names.js';

const armourSlots = {
    Breast: 'Chest', Helmet: 'Head', Leggings: 'Legs', Gloves: 'Hands', Boots: 'Feet',
    Amulet: 'Amulets', Ring: 'Rings', Belt: 'Belts', Wings: 'Wings', Horns: 'Horns', Overhead: 'Overhead',
};
const sourceFields = ['kind', 'name', 'region', 'detail', 'source'];

/**
 * Choose the first matching category in the catalog's item classification order.
 *
 * @param {string} key - Item stat ID.
 * @param {string} kind - Generated item kind.
 * @param {object} fields - Effective item stats.
 * @param {object} template - Item root template.
 * @param {string} recipeCategory - Category of the crafting result, if present.
 * @param {boolean} material - Whether the item is consumed or transformed.
 * @param {string} name - Resolved item name.
 * @returns {string} Category label.
 */
function chooseCategory(key, kind, fields, template, recipeCategory, material, name) {
    const stock = fields.ObjectCategory ?? '';
    const bucket = fields.InventoryTab;
    const identifier = key.toLowerCase();
    const templateName = (template.Name ?? '').toLowerCase();

    if (kind === 'Weapon') {
        return 'Weapons';
    }

    if (kind === 'Armor' || kind === 'Shield') {
        return 'Armour';
    }

    if (startsWithAny(identifier, ['scroll_', 'scrollskill', 'book_scroll_']) || stock.includes('Scroll') || name.endsWith(' Scroll')) {
        return 'Scrolls';
    }

    if (startsWithAny(identifier, ['book_skill_', 'skillbook_']) || stock.startsWith('Skillbook') || name.endsWith(' Skillbook')) {
        return 'Skillbooks';
    }

    if (key.startsWith('WPN_Arrow') || recipeCategory === 'Arrows') {
        return 'Arrows';
    }

    if (key.startsWith('GRN_Grenade')) {
        return 'Grenades';
    }

    if (fields.RuneLevel || recipeCategory === 'Runes') {
        return 'Runes';
    }

    const food = fields.IsFood === 'Yes' || fields.StackId === 'Food';

    if (key === 'Quest_BlackRoseElixir' && kind === 'Potion') {
        return 'Potions';
    }

    if (bucket === 'Keys' || ((template.StoryItem || startsWithAny(identifier, ['quest_', 'puz_'])) && !food)) {
        return 'Quest Items';
    }

    if (startsWithAny(identifier, ['tool_dye_', 'book_paper', 'item_paper'])) {
        return 'Materials';
    }

    if (startsWithAny(identifier, ['cont_', 'tool_', 'lab_']) || startsWithAny(stock, ['Tool', 'Container'])
        || templateName.startsWith('cont_') || identifier === 'fur_boilingpot_a') {
        return 'Tools & Containers';
    }

    if (bucket === 'Ingredient' && ((stock !== 'Food' && recipeCategory !== 'Food') || stock.startsWith('Ingredient'))) {
        return 'Materials';
    }

    if (food || recipeCategory === 'Food') {
        return 'Food';
    }

    if (startsWithAny(identifier, ['book_', 'gen_book', 'gen_note', 'gen_letter'])
        || /(?:^|_)(?:book|note|journal|letter)(?:_|$)/u.test(templateName)) {
        return 'Books & Notes';
    }

    if (['Potions', 'Weapons', 'Armour', 'Grenades'].includes(recipeCategory)) {
        return recipeCategory;
    }

    if (kind === 'Potion' && (stock.endsWith('Potion') || name.includes('Potion') || name.includes('Elixir'))) {
        return 'Potions';
    }

    return material || bucket === 'Ingredient' || stock.startsWith('Ingredient') ? 'Materials' : 'Miscellaneous';
}

/**
 * Pick the equipment group within the catalog category.
 *
 * @param {string} kind - Generated item kind.
 * @param {object} fields - Effective item stats.
 * @returns {string|undefined} Equipment group.
 */
function equipmentType(kind, fields) {
    if (kind === 'Weapon') {
        return fields.WeaponType === undefined || fields.WeaponType === 'None' ? 'Other weapons' : label(fields.WeaponType);
    }

    if (kind === 'Shield') {
        return 'Shields';
    }

    if (kind === 'Armor') {
        return Object.hasOwn(armourSlots, fields.Slot) ? armourSlots[fields.Slot] : 'Other armour';
    }

    return undefined;
}

/**
 * Compare sources by the catalog's five-field sort key.
 *
 * @param {object} left - First source.
 * @param {object} right - Second source.
 * @returns {number} Source order.
 */
function compareSources(left, right) {
    for (const field of sourceFields) {
        const order = compare(left[field] ?? '', right[field] ?? '');

        if (order) {
            return order;
        }
    }

    return 0;
}

/**
 * Join campaign items with recipe results, template variants and acquisition sources.
 *
 * @param {Array} rows - Recipes for this edition.
 * @param {Map} files - Winning stat members.
 * @param {import('./names.js').Lookup} lookup - Item resolver and associated metadata.
 * @param {object} sprites - Icon map for the edition.
 * @param {Array<Map>} scans - Source scans keyed by item ID.
 * @param {object} moduleNames - Authored add-on labels.
 * @returns {Map} Catalog entries in registration order.
 */
export function buildCatalog(rows, files, lookup, sprites, scans, moduleNames) {
    const entries = readStats(files);
    const categories = new Map();
    const materials = new Set();
    const statusStats = new Set([...entries.values()].filter(([kind]) => kind.startsWith('Status'))
        .map(([, fields]) => fields.StatsId));
    const records = new Map();
    const { templates, aliases: lookupAliases, statsModules } = lookup;

    for (const row of rows) {
        for (const { id } of row.results) {
            categories.set(id, row.category);
        }

        for (const { id, action } of row.ingredients) {
            if (action === 'Consumed' || action === 'Transformed') {
                materials.add(id);
            }
        }
    }

    /**
     * Check the closest authored pickup flag along a template chain.
     *
     * @param {object} row - Starting template.
     * @returns {boolean} Whether the item can be picked up.
     */
    const pickup = (row) => {
        const seen = new Set();

        while (row && !seen.has(row.MapKey)) {
            if (Object.hasOwn(row, 'CanBePickedUp')) {
                return row.CanBePickedUp;
            }

            seen.add(row.MapKey);
            row = templates.get(row.TemplateID);
        }

        return false;
    };

    /**
     * Register a catalog record once, keeping its original position.
     *
     * @param {string} key - Catalog item ID.
     * @param {string} module - Owning module.
     * @param {string} [stat] - Underlying item stat.
     * @returns {object} Catalog record.
     */
    const register = (key, module, stat) => {
        if (records.has(key)) {
            return records.get(key);
        }

        const entry = stat || key;
        const kind = entries.get(entry)?.[0] ?? '';
        const fields = inherited(entry, entries);
        const name = lookup(key);
        const icon = lookup.icon(key);
        const template = templates.get(key) ?? templates.get(fields.RootTemplate) ?? {};
        const category = chooseCategory(entry, kind, fields, template, categories.get(key), materials.has(entry), name);
        const record = { id: key, name: name === key ? label(key) : name, category };
        const alternatives = lookupAliases.get(key);

        if (alternatives) {
            const labels = alternatives.filter((alias) => !templates.has(alias));

            if (labels.length) {
                record.aliases = labels;
            }

            record.templateIds = alternatives.filter((alias) => templates.has(alias));
        }

        const gear = equipmentType(kind, fields);

        if (gear) {
            record.gear = gear;
        }

        if (startsWithAny(module, ['AS_', 'CMP_'])) {
            record.addon = moduleNames[module] ?? label(module.replace(/^(?:CMP_|AS_)/u, ''));
        }

        if (stat && key !== stat) {
            record.stat = stat;
        }

        if (icon && sprites[icon.toLowerCase()]) {
            record.iconKey = icon;
            record.sprite = sprites[icon.toLowerCase()];
        }

        records.set(key, record);

        return record;
    };

    const aliases = new Map();

    for (const [key, values] of lookupAliases) {
        for (const guid of values) {
            if (templates.has(guid)) {
                aliases.set(guid, key);
            }
        }
    }

    const pickupStats = new Set();

    for (const [guid, template] of templates) {
        const { Module: module, Stats: stat, Name: name, DisplayName: displayName } = template;

        if (!campaignModule(module) || !pickup(template) || name?.startsWith('Helper_Stub_')) {
            continue;
        }

        if (stat) {
            pickupStats.add(stat);
        }

        const display = lookup(guid);
        const variant = display !== guid && display !== lookup(stat) && displayName;

        if (variant || !stat) {
            if (display !== guid) {
                register(guid, module, stat);
                aliases.set(guid, guid);
            }
        } else {
            aliases.set(guid, stat);
        }
    }

    for (const [key, [kind]] of entries) {
        const module = statsModules.get(key) ?? '';

        // Named templates represent variants of this shared placeholder.
        if (key === 'QUEST_Item' || !itemTypes.has(kind) || !campaignModule(module) || key.startsWith('_')) {
            continue;
        }

        const fields = inherited(key, entries);
        const statusOnly = kind === 'Potion' && (statusStats.has(key) || fields.StatusIcon
            || startsWithAny(key.toLowerCase(), ['stats_', 'skillboost_', 'arena_initiative_']));

        if ((statusOnly || key === 'Potion') && !pickupStats.has(key) && !categories.has(key) && !fields.RootTemplate) {
            continue;
        }

        if (pickupStats.has(key) || (lookup(key) !== key && (['Weapon', 'Armor', 'Shield', 'Potion'].includes(kind)
            || ['Equipment', 'Consumable', 'Magical'].includes(fields.InventoryTab)))) {
            register(key, module);
        }
    }

    for (const row of rows) {
        for (const item of row.results) {
            const record = register(item.id, statsModules.get(item.id) ?? '');

            record.name = item.name;

            if (item.sprite) {
                record.iconKey = item.iconKey;
                record.sprite = item.sprite;
            }
        }

        for (const ingredient of row.ingredients) {
            const key = ingredient.id;
            const template = templates.get(key);
            const stat = template?.Stats;
            const module = statsModules.get(stat || key) ?? template?.Module ?? '';

            if (!records.has(key) && !aliases.has(key) && !ingredient.alternatives?.length
                && itemTypes.has(entries.get(stat || key)?.[0]) && campaignModule(module) && lookup(key) !== key) {
                register(key, module, stat);
            }
        }
    }

    const bySources = new Map();

    for (const scan of scans) {
        for (const [key, sources] of scan) {
            const target = aliases.get(key) ?? key;

            if (!records.has(target)) {
                const template = templates.get(key);
                const module = template?.Module || (statsModules.get(target) ?? '');
                const explicit = sources.some((source) => ['Found', 'Purchased', 'Dropped', 'Reward'].includes(source.kind)
                    || source.detail?.includes('direct item '));

                if (!campaignModule(module) || lookup(key) === key || !(explicit || pickup(template))) {
                    continue;
                }

                register(target, module, template?.Stats);
            }

            if (!bySources.has(target)) {
                bySources.set(target, new Map());
            }

            for (const source of sources) {
                const signature = JSON.stringify(sourceFields.map((field) => source[field] ?? ''));

                bySources.get(target).set(signature, source);
            }
        }
    }

    for (const [key, sources] of bySources) {
        records.get(key).sources = [...sources.values()].sort(compareSources);
    }

    return records;
}
