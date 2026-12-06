import { sourceName } from '../catalog/sources.js';
import { sourceKeys, sourceTypes } from '../data.js';
import { collator, el, node, onOpen } from '../dom.js';

/**
 * Attach raw archive evidence behind a game data disclosure.
 *
 * @param {HTMLElement} parent - Container for the new source content.
 * @param {object} source - Decoded acquisition record.
 * @param {object|undefined} [table] - Optional loot table associated with this source.
 */
function gameSource(parent, source, table) {
    const information = node('details', null, 'method-source');

    information.append(node('summary', 'Game data'), node('p', source.name));

    if (source.detail) {
        information.append(node('p', source.detail));
    }

    if (source.source) {
        information.append(node('p', source.source));
    }

    if (table) {
        information.append(node('p', table.name), node('p', table.detail), node('p', table.source));
    }

    parent.append(information);
}

/**
 * Group duplicate positions and loot routes under one named acquisition source.
 *
 * @param {object} group - Named item group with recipes, variants, and sources.
 * @returns {object[]} Grouped acquisition sources and their evidence.
 */
function groupedSources(group) {
    const names = new Map();
    /**
     * Merge a placement and its optional loot table into a named source.
     *
     * @param {object} source - Decoded acquisition record.
     * @param {object|undefined} table - Optional loot table associated with this source.
     */
    const add = (source, table) => {
        const name = sourceName(source);
        const key = [source.edition, source.kind, source.region, name].join('|');

        if (!names.has(key)) {
            names.set(key, { ...source, name, links: [], specific: false, placed: false, coordinates: new Set() });
        }

        const record = names.get(key);

        record.links.push({ source, table });
        record.specific ||= !table;
        record.placed ||= !table && source.detail?.includes('Placed item');
        const xy = source.detail?.match(/X -?\d+, Z -?\d+/)?.[0];

        if (xy) {
            record.coordinates.add(xy);
        }
    };

    for (const source of group.direct) {
        add(source);
    }

    for (const { source: table, owners } of group.tables) {
        for (const owner of owners) {
            add(owner, table);
        }
    }

    return [...names.values()];
}

/**
 * Render the player-facing source rows and their expandable evidence.
 *
 * @param {HTMLElement} parent - Container for the new source content.
 * @param {object[]} records - Grouped acquisitions to display.
 */
function playerSources(parent, records) {
    const list = node('ul', null, 'method-list');

    for (const record of records) {
        const row = node('li');
        const region = [record.region, el('edition').value === '' && record.edition].filter(Boolean).join(' · ');
        const single = record.coordinates.size === 1 ? [...record.coordinates][0] : '';

        row.append(node('span', record.placed && record.name === parent.dataset.item ? 'Placed pickup' : record.name, 'method-item-name'));

        if (region || single) {
            row.append(node('span', [region, single].filter(Boolean).join(' · '), 'ingredient-use'));
        }

        if (record.kind === 'Purchased') {
            row.append(node('p', record.specific ? 'Conditional stock' : 'May appear in trade stock', 'acquisition-note'));
        } else if (!record.specific) {
            row.append(node('p', 'Possible random loot', 'acquisition-note'));
        } else if (record.kind === 'Dropped') {
            row.append(node('p', 'Scripted drop', 'acquisition-note'));
        }

        if (record.coordinates.size > 1) {
            const places = node('details', null, 'source-place');

            places.append(node('summary', `Map coordinates · ${record.coordinates.size}`));
            onOpen(places, () => places.append(node('p', [...record.coordinates].join(' · '))));
            row.append(places);
        }

        const proof = node('details', null, 'method-source');

        proof.append(node('summary', 'Game records'));
        onOpen(proof, () => {
            const seen = new Set();

            for (const link of record.links) {
                const key = [link.source.source, link.table?.source, link.table?.detail].join('|');

                if (!seen.has(key)) {
                    seen.add(key);
                    gameSource(proof, link.source, link.table);
                }
            }
        });
        row.append(proof);
        list.append(row);
    }

    parent.append(list);
}

/**
 * Render the available acquisition groups and keep raw table evidence on demand.
 *
 * @param {object} group - Named item group with recipes, variants, and sources.
 * @returns {HTMLElement} The visible acquisition groups.
 */
function acquisitionDetails(group) {
    const body = node('div', null, 'acquisition acquisition-body');
    const sources = groupedSources(group);

    for (const kind of sourceKeys) {
        const matches = sources.filter((source) => source.kind === kind);

        if (!matches.length) {
            continue;
        }

        matches.sort((a, b) => Number(b.specific) - Number(a.specific)
            || collator.compare(a.region || '', b.region || '') || collator.compare(a.name, b.name));
        const section = node('section');

        section.dataset.item = group.name;
        section.append(node('h4', sourceTypes[kind]));
        playerSources(section, matches);
        body.append(section);
    }

    const unlocated = group.tables.filter((record) => !record.owners.length);

    if (unlocated.length) {
        if (!sources.length) {
            body.append(node('p', 'Appears in random loot data. No specific merchant, NPC, or location is mapped.'));
        }

        const proof = node('details', null, 'method-source');

        proof.append(node('summary', 'Game records · unlocated loot'));
        onOpen(proof, () => {
            for (const { source } of unlocated) {
                gameSource(proof, source);
            }
        });
        body.append(proof);
    }

    return body;
}

export { acquisitionDetails };
