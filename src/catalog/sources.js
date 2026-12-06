import { actorNames, decodeSource, ownerGroups, searchText, sourceText, sourceTypes } from '../data.js';
import { disabledAddons } from '../filters.js';

/**
 * Choose a player-facing name for a merchant, placement, or reward.
 *
 * @param {object} source - Decoded acquisition record.
 * @returns {string} The known label or a plain-language fallback.
 */
function sourceName(source) {
    const name = source.name || '';

    if (source.kind === 'Reward' && source.detail?.startsWith('Scripted handoff')) {
        const giver = name.match(/^(.+?) gives?\b/i)?.[1];

        return giver && actorNames.has(giver.toLowerCase()) ? giver : 'Scripted reward';
    }

    if (source.kind === 'Reward' && source.detail?.startsWith('Quest reward table') && !actorNames.has(name.toLowerCase())) {
        return 'Quest reward';
    }

    if (/^[\w-]+$/.test(name) && (name.includes('_') || /^[\da-f]{8}-/i.test(name))) {
        return { Found: 'Unnamed container or pickup', Purchased: 'Unnamed trader', Dropped: 'Unnamed NPC', Reward: 'Unnamed reward' }[source.kind];
    }

    return name || sourceTypes[source.kind];
}

/**
 * Check a source against the selected acquisition kind and region.
 *
 * @param {object} s - Decoded acquisition record.
 * @param {string} acquisition - Selected acquisition kind, or an empty string.
 * @param {string} region - Selected region, or an empty string.
 * @returns {boolean} Whether the source matches both filters.
 */
function sourceMatches(s, acquisition, region) {
    return (!region || s.region === region) && (!acquisition || s.kind === acquisition);
}

/**
 * Index relevant loot-table owners and their searchable names.
 *
 * @param {string} acquisition - Selected acquisition kind, or an empty string.
 * @param {string} region - Selected region, or an empty string.
 * @returns {Map<string, object>} Filtered owners keyed by edition and loot table.
 */
function tableRoutes(acquisition, region) {
    const info = new Map();

    for (const [edition, tables] of Object.entries(ownerGroups)) {
        for (const [name, rows] of Object.entries(tables)) {
            const owners = rows.filter((r) => !disabledAddons.has(r.addon)
                && !(r.kind === 'Purchased' && /^(?:dead\b|purged corpse\b)/i.test(r.name || ''))
                && sourceMatches(r, acquisition === 'Loot table' ? '' : acquisition, region));
            const text = searchText([...new Set(owners.flatMap((r) => [sourceName(r), r.region]).filter(Boolean))].join(' '));

            info.set(`${edition}|${name}`, { owners, text, kinds: new Set(owners.map((r) => r.kind)) });
        }
    }

    return info;
}

/**
 * Attach unique acquisition records and searchable names to an item group.
 *
 * @param {object} group - Named item with its visible variants.
 * @param {Map} routes - Loot-table owners selected by acquisition and region.
 * @param {string} acquisition - Selected source kind, or an empty string.
 * @param {string} region - Selected region, or an empty string.
 */
function indexAcquisition(group, routes, acquisition, region) {
    const joined = new Set();
    const searchWords = new Set([group.name, ...group.categories, ...group.items.map((item) => item.id)]);
    const routeTexts = new Set();

    group.direct = [];
    group.tables = [];
    group.kinds = new Set();

    for (const item of group.items) {
        for (const codes of item.sources) {
            const key = `${item.edition}|${codes.join('|')}`;

            if (joined.has(key) || disabledAddons.has(sourceText[codes[5]])) {
                continue;
            }

            joined.add(key);
            const source = decodeSource(codes, item.edition);

            if (source.kind === 'Loot table') {
                const route = routes.get(`${item.edition}|${source.name}`);

                if (!route?.owners.length && (region || (acquisition && acquisition !== 'Loot table'))) {
                    continue;
                }

                group.tables.push({ source, owners: route?.owners || [] });

                if (route?.text) {
                    routeTexts.add(route.text);
                }

                for (const kind of route?.kinds || []) {
                    group.kinds.add(kind);
                }

                if (!route?.owners.length) {
                    group.kinds.add('Loot table');
                }
            } else {
                if (!sourceMatches(source, acquisition, region)) {
                    continue;
                }

                group.direct.push(source);
                group.kinds.add(source.kind);
                searchWords.add(sourceName(source));
                searchWords.add(source.region);
            }
        }
    }

    group.itemText = searchText([...searchWords].join(' '));
    group.routeTexts = [...routeTexts];
    group.hasAcquisition = group.direct.length > 0 || group.tables.length > 0;
}

export { sourceName, tableRoutes, indexAcquisition };
