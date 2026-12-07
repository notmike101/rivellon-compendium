import { basename } from 'node:path';

import { compare, lsf, nulString, startsWithAny, translatedString } from './names.js';

const regions = {
    tut_tutorial_a: 'Merryweather',
    fj_fortjoy_main: 'Fort Joy',
    lv_hoe_main: 'Lady Vengeance',
    rc_main: 'Reaper\'s Coast',
    cos_main: 'Nameless Isle',
    cos_main_ending: 'Nameless Isle',
    arx_main: 'Arx',
    arx_endgame: 'Arx',
};
const placementPath = /^mods\/([^/]+)\/(?:levels|globals)\/([^/]+)\/(?:items|characters)\/[^/]+\.lsf$/u;
const rootPath = /^public\/([^/]+)\/roottemplates\/.*\.lsf$/u;
const addonPrefixes = ['as_', 'cmp_'];
const placementPrefixes = ['divinityorigins_', ...addonPrefixes];
const fields = new Set([
    'MapKey', 'Name', 'Type', 'Stats', 'TemplateName', 'TemplateID', 'DisplayName',
    'CanBePickedUp', 'IsLootable', 'DefaultState', 'Destroyed', 'TreasureOnDestroy',
    'Position', 'InventoryItem', 'TreasureItem',
]);
const links = new Map([
    ['Inventorys', 'InventoryItem'],
    ['Treasures', 'TreasureItem'],
    ['TradeTreasures', 'TreasureItem'],
]);

/**
 * Sort placement and root template members by lowercase path.
 *
 * @param {Array} left - First member row.
 * @param {Array} right - Second member row.
 * @returns {number} Sort order.
 */
const byMember = (left, right) => compare(left[0].toLowerCase(), right[0].toLowerCase());

/**
 * Read placed GameObjects and their inventory and treasure links.
 *
 * @param {object} pak - Winning archive.
 * @param {string} member - LSF path in the archive.
 * @param {Map} english - English content by handle.
 * @returns {ReturnType<Map['values']>} Objects in file order.
 */
function readObjects(pak, member, english) {
    try {
        const layout = lsf(pak.read(member));

        if (!layout) {
            throw new Error('Unsupported placement LSF layout');
        }

        /**
         * Decode the placement fields used by items and owners.
         *
         * @param {number} index - First attribute index.
         * @returns {object} Placement data.
         */
        const read = (index) => {
            const data = {};

            for (const [field, kind, raw] of layout.attributes(index, fields)) {
                if (kind === 22 || kind === 23) {
                    data[field] = nulString(raw);
                } else if ((kind === 1 || kind === 19) && raw.length === 1) {
                    data[field] = raw[0];
                } else if (kind === 12 && field === 'Position') {
                    data[field] = [0, 4, 8].map((offset) => raw.readFloatLE(offset));
                } else if (kind === 28 && field === 'DisplayName') {
                    data[field] = translatedString(raw, english);
                }
            }

            return data;
        };

        const objects = new Map();
        const inventories = new Map();

        for (const [number, { name, parent, attribute }] of layout.nodes.entries()) {
            if (name === 'GameObjects') {
                objects.set(number, read(attribute));
            } else if (name === 'InventoryList' && objects.has(parent)) {
                inventories.set(number, parent);
                objects.get(parent).Inventorys = [];
            } else if (name === 'Transform' && objects.has(parent)) {
                const { Position } = read(attribute);

                if (Position) {
                    objects.get(parent).Position = Position;
                }
            } else if (links.has(name)) {
                const owner = objects.get(name === 'Inventorys' ? inventories.get(parent) : parent);

                if (!owner) {
                    continue;
                }

                owner[name] ??= [];

                const table = read(attribute)[links.get(name)];

                if (table && table !== 'Empty') {
                    owner[name].push(table);
                }
            }
        }

        return objects.values();
    } catch (error) {
        throw new Error(`${basename(pak.path)} / ${member}: ${error.message}`, { cause: error });
    }
}

/**
 * Resolve the nearest authored value for each inheritable placement field.
 *
 * @param {string} guid - Starting template identifier.
 * @param {Array<Map>} layers - Placement template maps, strongest first.
 * @param {Map} lookupTemplates - Name resolver's fallback templates.
 * @returns {object} Effective template fields.
 */
function templateFields(guid, layers, lookupTemplates) {
    const attributes = {};
    const seen = new Set();

    while (guid && !seen.has(guid)) {
        seen.add(guid);

        const row = layers.find((layer) => layer.has(guid))?.get(guid) ?? lookupTemplates.get(guid) ?? {};

        for (const key of ['Stats', 'DisplayName', 'Name', 'CanBePickedUp', 'IsLootable', 'TreasureOnDestroy', 'DefaultState', ...links.keys()]) {
            if (Object.hasOwn(row, key) && !Object.hasOwn(attributes, key)) {
                attributes[key] = row[key];
            }
        }

        guid = row.TemplateID;
    }

    return attributes;
}

/**
 * Match Python's nearest-even rounding of coordinates, including negative halves.
 *
 * @param {number} coordinate - Finite coordinate.
 * @returns {number} Rounded integer.
 */
function roundCoordinate(coordinate) {
    const floor = Math.floor(coordinate);

    return coordinate - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(coordinate);
}

/**
 * Build a placement source with optional add-on and coordinate detail.
 *
 * @param {string} kind - Source kind.
 * @param {string} region - Campaign region.
 * @param {string} name - Placed object name.
 * @param {string} action - Source action.
 * @param {object} row - Placed object.
 * @param {string} evidence - Source archive and member.
 * @param {string} addon - Optional module name.
 * @returns {object} Acquisition source.
 */
function placementSource(kind, region, name, action, row, evidence, addon) {
    const detail = [action];

    if (addon) {
        detail.push(`Optional add-on: ${addon}`);
    }

    if (row.Position?.every(Number.isFinite)) {
        const [x, , z] = row.Position;

        detail.push(`X ${roundCoordinate(x)}, Z ${roundCoordinate(z)}`);
    }

    return { kind, region, name, detail: detail.join(' · '), source: evidence };
}

/**
 * Record each distinct object source once.
 *
 * @param {Map} sources - Sources by item or table.
 * @param {string} key - Item or table identifier.
 * @param {object} source - Acquisition source.
 * @param {Set} seen - Source signatures already added.
 */
function append(sources, key, source, seen) {
    const signature = JSON.stringify([key, ...Object.values(source)]);

    if (!seen.has(signature)) {
        seen.add(signature);

        if (!sources.has(key)) {
            sources.set(key, []);
        }

        sources.get(key).push(source);
    }
}

/**
 * Recover positioned items and owners of placed treasure tables.
 *
 * @param {Map} files - Winning archives by virtual member.
 * @param {import('./names.js').Lookup} lookup - Name resolver and template metadata.
 * @returns {{items: Map, owners: Map}} Sources by item and treasure table.
 */
export function placements(files, lookup) {
    const { english = new Map(), templates: lookupTemplates = new Map() } = lookup;
    const levels = [];
    const roots = [];

    for (const [member, pak] of files) {
        const path = member.toLowerCase();
        const placement = placementPath.exec(path);
        const module = path.split('/')[1];

        if (placement) {
            const [, lowerModule, level] = placement;

            if (Object.hasOwn(regions, level) && (lowerModule === 'armorsets'
                || startsWithAny(lowerModule, placementPrefixes))) {
                levels.push([member, pak, lowerModule, regions[level]]);
            }
        } else if (rootPath.test(path) && (['shared', 'shared_dos', 'armorsets'].includes(module)
            || startsWithAny(module, placementPrefixes))) {
            roots.push([member, pak, module]);
        }
    }

    const items = new Map();
    const owners = new Map();

    if (!levels.length) {
        return { items, owners };
    }

    const templateSets = new Map();

    for (const [member, pak, module] of roots.sort(byMember)) {
        for (const row of readObjects(pak, member, english)) {
            if (['item', 'character'].includes(row.Type) && row.MapKey) {
                if (!templateSets.has(module)) {
                    templateSets.set(module, new Map());
                }

                templateSets.get(module).set(row.MapKey, row);
            }
        }
    }

    const campaignTemplates = new Map([...templateSets]
        .filter(([module]) => module.startsWith('divinityorigins_'))
        .flatMap(([, templates]) => [...templates]));
    const base = [campaignTemplates, templateSets.get('shared_dos'), templateSets.get('shared')].filter(Boolean);
    const resolved = new Map();
    const itemSeen = new Set();
    const ownerSeen = new Set();

    // shortcut: mine authored maps and same-map add-ons, extend for separate level imports or runtime state.
    for (const [member, pak, module, region] of levels.sort(byMember)) {
        const addon = startsWithAny(module, addonPrefixes) ? member.split('/')[1] : undefined;
        const templates = module.startsWith('divinityorigins_') || !templateSets.has(module)
            ? base
            : [templateSets.get(module), ...base];
        const evidence = `${basename(pak.path)} / ${member}`;

        for (const row of readObjects(pak, member, english)) {
            const kind = row.Type;

            if (kind !== 'item' && kind !== 'character') {
                continue;
            }

            const guid = row.TemplateName;
            const cacheKey = JSON.stringify([module, guid]);

            if (!resolved.has(cacheKey)) {
                resolved.set(cacheKey, templateFields(guid, templates, lookupTemplates));
            }

            const inherited = resolved.get(cacheKey);
            const attributes = { ...inherited, ...row };
            const stat = attributes.Stats;
            const key = stat || guid;

            if (kind === 'item' && attributes.Destroyed) {
                continue;
            }

            const label = key && lookup(key);
            const name = attributes.DisplayName || (label !== key && label) || row.Name || inherited.Name || key;

            if (!name) {
                continue;
            }

            if (kind === 'item' && key && attributes.CanBePickedUp) {
                const template = lookupTemplates.get(guid);
                const itemKey = template?.DisplayName && lookup(guid) !== lookup(stat) ? guid : key;

                append(items, itemKey, placementSource('Found', region, name, 'Placed item', row, evidence, addon), itemSeen);
            }

            const routes = [];

            if (kind === 'item') {
                routes.push(['Inventorys', 'Found', attributes.TreasureOnDestroy ? 'Treasure table on destruction' : 'Container treasure table']);
            } else {
                routes.push(['TradeTreasures', 'Purchased', 'Trade treasure table']);

                if (attributes.IsLootable !== 0) {
                    routes.push(attributes.DefaultState === 1
                        ? ['Treasures', 'Found', 'Placed corpse treasure table']
                        : ['Treasures', 'Dropped', 'NPC treasure table']);
                }
            }

            for (const [link, sourceKind, action] of routes) {
                for (const table of attributes[link] ?? []) {
                    append(owners, table, placementSource(sourceKind, region, name, action, row, evidence, addon), ownerSeen);
                }
            }
        }
    }

    return { items, owners };
}
