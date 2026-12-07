import { basename } from 'node:path';

import { compare, decodeText, records } from './names.js';

const memberPath = /^Public\/([^/]+)\/Stats\/Generated\/(TreasureTable\.txt|Data\/(?:Armor|Object|Potion|Shield|Weapon)\.txt)$/iu;
const rowPattern = /^object category "([^"]+)"\s*,\s*(-?\d+)((?:\s*,\s*\d+)*)$/u;
const levelPattern = /(MinLevel|MaxLevel|StartLevel|EndLevel) "(-?\d+)"/gu;
/**
 * Identify modules that share the campaign treasure scope.
 *
 * @param {string} module - Lowercase module name.
 * @returns {boolean} Whether the module uses the campaign scope.
 */
const campaign = (module) => module === 'shared' || module === 'shared_dos' || module.startsWith('divinityorigins_');
/**
 * Read a quoted treasure table header.
 *
 * @param {string} text - Header text.
 * @returns {string} Table or rule name.
 */
const unquote = (text) => text.trim().replaceAll(/^"+|"+$/gu, '');

/**
 * Describe an exact listed row weight share.
 *
 * @param {number} weight - Positive row weight.
 * @param {number} total - Total listed weight.
 * @returns {string} Whole percent or reduced fraction.
 */
function shareLabel(weight, total) {
    if (weight * 100 % total === 0) {
        return `${weight * 100 / total}%`;
    }

    let a = weight;
    let b = total;

    while (b !== 0) {
        [a, b] = [b, a % b];
    }

    return `${weight / a}/${total / a}`;
}

/**
 * Parse treasure table rows and attach the authored rules to each positive row.
 *
 * @param {string} text - Treasure table text.
 * @yields {Array} Table name and its target/evidence pairs.
 */
function* tablesFrom(text) {
    for (const block of text.split(/^new treasuretable /mu).slice(1)) {
        const firstLine = block.indexOf('\n');
        const name = unquote(firstLine === -1 ? block : block.slice(0, firstLine));
        const [tableRules, ...subtables] = (firstLine === -1 ? '' : block.slice(firstLine + 1)).split(/^new subtable /mu);
        const tableLevels = [...tableRules.matchAll(levelPattern)];
        const rows = [];

        for (const [index, subtable] of subtables.entries()) {
            const lineEnd = subtable.indexOf('\n');
            const rule = unquote(lineEnd === -1 ? subtable : subtable.slice(0, lineEnd));
            const body = lineEnd === -1 ? '' : subtable.slice(lineEnd + 1);
            const enabled = /^-\d+$/u.test(rule)
                ? Number(rule) < 0
                : [...rule.matchAll(/(\d+)\s*,\s*(\d+)/gu)].some(([, count, weight]) => Number(count) > 0 && Number(weight) > 0);

            if (!enabled) {
                continue;
            }

            const levels = [...tableLevels, ...body.matchAll(levelPattern)];
            const entries = [];
            let simple = rule === '1,1' && !levels.length && !(tableRules + body).includes('IgnoreLevelDiff');

            for (const raw of body.split(/\r\n?|\n/u)) {
                const line = raw.trim();

                if (!line.startsWith('object category')) {
                    continue;
                }

                const row = rowPattern.exec(line);

                if (!row) {
                    simple = false;
                    continue;
                }

                const [, target, rawWeight, rarity] = row;
                const weight = Number(rawWeight);
                const rarityWeights = rarity.match(/\d+/gu) ?? [];

                simple &&= target.startsWith('I_') && weight >= 0 && rarityWeights.length === 7
                    && rarityWeights.every((value) => value === '0');

                if (weight > 0) {
                    entries.push([target, weight]);
                }
            }

            const total = entries.reduce((sum, [, weight]) => sum + weight, 0);

            for (const [target, weight] of entries) {
                const evidence = [`subtable ${index + 1}`, `rule ${rule}`, `row weight ${weight}`,
                    ...levels.map(([, key, value]) => `${key} ${value}`)];

                if (rule.startsWith('-')) {
                    evidence.push('negative rule meaning unverified');
                }

                if (simple) {
                    evidence.push(`${shareLabel(weight, total)} of listed row weight if one proportional draw uses all listed rows. World drop chance is unknown`);
                }

                rows.push([target, evidence.join(', ')]);
            }
        }

        yield [name, rows];
    }
}

/**
 * Index spellings and inherited object categories for a treasure table scope.
 *
 * @param {Map} stats - Item stats by ID.
 * @param {Set} templateStats - Extra stat IDs from templates.
 * @returns {{spellings: Map, categories: Map}} Direct and category lookups.
 */
function itemIndex(stats, templateStats) {
    const spellings = new Map();
    const categories = new Map();

    for (const key of new Set([...stats.keys(), ...templateStats])) {
        const folded = key.toLowerCase();

        if (!spellings.has(folded)) {
            spellings.set(folded, new Set());
        }

        spellings.get(folded).add(key);
    }

    for (const key of [...stats.keys()].sort(compare)) {
        const seen = new Set();
        let current = key;

        while (stats.has(current) && !seen.has(current)) {
            seen.add(current);

            const [fields, parent, source] = stats.get(current);

            if (!Object.hasOwn(fields, 'ObjectCategory')) {
                current = parent;
                continue;
            }

            const category = fields.ObjectCategory;

            if (category && category !== 'EMPTY') {
                if (!categories.has(category)) {
                    categories.set(category, new Map());
                }

                categories.get(category).set(key, source);
            }

            break;
        }
    }

    return { spellings, categories };
}

/**
 * Walk nested treasure tables and retain the best route for each item.
 *
 * @param {string} root - Starting treasure table.
 * @param {Map} available - Local and campaign tables.
 * @param {Map} spellings - Item identifiers by lowercase key.
 * @param {Map} categories - Eligible item stats by object category.
 * @returns {Map} Item routes in discovery order.
 */
function tableRoutes(root, available, spellings, categories) {
    const queue = [[root, [], []]];
    // shortcut: keep one route per item and table, expand routes if calculating aggregate odds.
    const seenTables = new Set([root]);
    const itemRoutes = new Map();

    for (const [table, route, previousEvidence] of queue) {
        const [source, rows] = available.get(table);
        const evidence = [...previousEvidence, source];

        for (const [target, rule] of rows) {
            const step = `${table} (${rule})`;

            if (target.startsWith('T_')) {
                const child = target.slice(2);

                if (available.has(child) && !seenTables.has(child)) {
                    seenTables.add(child);
                    queue.push([child, [...route, step], evidence]);
                }

                continue;
            }

            const direct = target.startsWith('I_');
            let items;
            let relation;

            if (direct) {
                let key = target.slice(2);
                const candidates = spellings.get(key.toLowerCase());

                if (!candidates?.has(key) && candidates?.size !== 1) {
                    continue;
                }

                if (!candidates.has(key)) {
                    [key] = candidates;
                }

                items = [[key, '']];
                relation = `direct item ${key}`;
            } else {
                items = categories.get(target) ?? [];
                relation = `category ${target} (eligible pool member)`;
            }

            const detail = [...route, step, relation].join(' → ');

            for (const [key, statSource] of items) {
                const previous = itemRoutes.get(key);

                if (!previous || (direct && !previous.direct)) {
                    itemRoutes.set(key, { direct, depth: route.length, detail, evidence: [...evidence, statSource] });
                }
            }
        }
    }

    return itemRoutes;
}

/**
 * Keep the shallowest source for each item, owner signature and scope.
 *
 * @param {Map} result - Item source index to update.
 * @param {Map} itemRoutes - Reachable item routes.
 * @param {Map} placed - Named owners for direct items.
 * @param {Map} fallback - Generic treasure table owner.
 * @param {string} scope - Treasure generation scope.
 */
function appendRoutes(result, itemRoutes, placed, fallback, scope) {
    for (const [key, { direct, depth, detail, evidence }] of itemRoutes) {
        const matched = direct && placed.size ? placed : fallback;

        for (const [signature, owner] of matched) {
            if (!result.has(key)) {
                result.set(key, new Map());
            }

            const sources = result.get(key);
            const scoped = JSON.stringify([signature, scope]);
            const previous = sources.get(scoped);

            if (previous && previous.depth <= depth) {
                continue;
            }

            const record = {
                ...owner,
                detail: [owner.detail, detail].filter(Boolean).join(' · '),
                source: [...new Set([owner.source, ...evidence].filter(Boolean))].join(' | '),
            };

            sources.set(scoped, { depth, record });
        }
    }
}

/**
 * Join each loot table to the reachable item stats and its available owners.
 *
 * @param {Map} files - Winning archives by virtual member.
 * @param {Map} owners - Placed owners by loot table.
 * @param {import('./names.js').Lookup} lookup - Item resolver with root templates.
 * @returns {Map} Acquisition sources by item identifier.
 */
export function lootSources(files, owners, lookup) {
    const stats = new Map();
    const templateStats = new Map();
    const tables = new Map();
    const lowerMembers = [...files.keys()].map((member) => [member, member.toLowerCase()]);
    const members = lowerMembers.sort(([, left], [, right]) =>
        Number(left.startsWith('public/divinityorigins_')) - Number(right.startsWith('public/divinityorigins_')) || compare(left, right));

    for (const [member] of members) {
        const match = memberPath.exec(member);

        if (!match) {
            continue;
        }

        const [, module, filename] = match.map((part) => part.toLowerCase());

        if (module === 'gamemaster' || module === 'dos2_arena') {
            continue;
        }

        const scope = campaign(module) ? '' : module;
        const pak = files.get(member);
        const source = `${basename(pak.path)} / ${member}`;
        const raw = pak.read(member);

        if (filename === 'treasuretable.txt') {
            if (!tables.has(scope)) {
                tables.set(scope, new Map());
            }

            for (const [name, rows] of tablesFrom(decodeText(raw))) {
                tables.get(scope).set(name, [source, rows]);
            }
        } else {
            if (!stats.has(scope)) {
                stats.set(scope, new Map());
            }

            for (const [key, fields, parent] of records(raw)) {
                stats.get(scope).set(key, [fields, parent, source]);
            }
        }
    }

    for (const template of (lookup.templates ?? new Map()).values()) {
        if (template.Type === 'item' && template.Stats) {
            const module = (template.Module ?? '').toLowerCase();
            const scope = campaign(module) ? '' : module;

            if (!templateStats.has(scope)) {
                templateStats.set(scope, new Set());
            }

            templateStats.get(scope).add(template.Stats);
        }
    }

    const result = new Map();

    for (const scope of [...tables.keys()].sort(compare)) {
        const { spellings, categories } = itemIndex(new Map([...(stats.get('') ?? []), ...(stats.get(scope) ?? [])]),
            new Set([...(templateStats.get('') ?? []), ...(templateStats.get(scope) ?? [])]));
        const local = tables.get(scope);
        const available = new Map([...(tables.get('') ?? []), ...local]);

        for (const root of [...local.keys()].sort(compare)) {
            const itemRoutes = tableRoutes(root, available, spellings, categories);
            const placed = new Map();

            for (const owner of owners.get(root) ?? []) {
                const signature = JSON.stringify([owner.kind, owner.name, owner.region]);

                if (!placed.has(signature)) {
                    placed.set(signature, owner);
                }
            }

            const fallback = new Map([[JSON.stringify(['Loot table', root, null]), { kind: 'Loot table', name: root }]]);

            appendRoutes(result, itemRoutes, placed, fallback, scope);
        }
    }

    return new Map([...result].map(([key, sources]) => [key, [...sources.values()].map(({ record }) => record)]));
}
