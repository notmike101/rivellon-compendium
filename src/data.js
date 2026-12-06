import { collator } from './dom.js';

/**
 * Read a generated dataset from the same origin as the index.
 *
 * @param {string} name - Dataset filename without its extension.
 * @returns {Promise<object>} Parsed game data.
 */
async function loadDataset(name) {
    const response = await fetch(`${import.meta.env.BASE_URL}data/${name}.json`);

    if (!response.ok) {
        throw new Error(`Unable to load ${name} (${response.status})`);
    }

    return response.json();
}

const datasets = await Promise.all(['recipes', 'catalog', 'items', 'acquisition', 'damage', 'attacks'].map(loadDataset)).catch((error) => {
    console.error(error);

    return null;
});

const dataError = datasets === null;
const [records, rawCatalog, itemInfo, acquisition, damageRules = {}, attacks = {}] = datasets || [[], {}, {}, { strings: [], owners: {} }];
const { strings: sourceText, owners: rawOwners } = acquisition;
const catalog = Object.entries(rawCatalog).flatMap(([edition, items]) =>
    Object.values(items).map((item) => ({ ...item, edition, sources: item.sources || [] })));

/**
 * Decode references into the acquisition string table.
 *
 * @param {number[]} codes - Indexes into the acquisition string table.
 * @param {string} edition - Game edition, or an empty string when both are active.
 * @returns {object} The decoded source and its edition.
 */
function decodeSource(codes, edition) {
    const [kind, name, region, detail, source, addon] = codes.map((code) => sourceText[code]);

    return { kind, name, region, detail, source, addon, edition };
}

const ownerGroups = Object.fromEntries(Object.entries(rawOwners).map(([edition, tables]) =>
    [edition, Object.fromEntries(Object.entries(tables).map(([name, owners]) => [name, owners.map((codes) => decodeSource(codes, edition))]))]));
const regions = new Set();

const sourceAddonNames = new Set();

for (const item of catalog) {
    for (const source of item.sources) {
        if (source[2]) {
            regions.add(sourceText[source[2]]);
        }

        if (source[5]) {
            sourceAddonNames.add(sourceText[source[5]]);
        }
    }
}

for (const tables of Object.values(ownerGroups)) {
    for (const owners of Object.values(tables)) {
        for (const owner of owners) {
            if (owner.region) {
                regions.add(owner.region);
            }

            if (owner.addon) {
                sourceAddonNames.add(owner.addon);
            }
        }
    }
}

const actorNames = new Set(Object.values(ownerGroups).flatMap((tables) => Object.values(tables).flatMap((owners) =>
    owners.filter((owner) => owner.kind === 'Purchased' || owner.kind === 'Dropped').map((owner) => owner.name?.toLowerCase()))));
const regionNames = [...regions].sort(collator.compare);

const sourceTypes = {
    Found: 'Found in the world', Purchased: 'Merchants', Dropped: 'NPC loot',
    Reward: 'Quest rewards & scripted grants', 'Loot table': 'Unlocated loot',
};
const sourceKeys = ['Purchased', 'Found', 'Dropped', 'Reward', 'Loot table'];

/**
 * Normalize accents, apostrophes, and case for search.
 *
 * @param {string} value - Text used to build the search index.
 * @returns {string} The normalized search string.
 */
function searchText(value) {
    return value.toLowerCase().normalize('NFKD').replaceAll(/\p{M}/gu, '').replaceAll(/['’]/g, '');
}

export { dataError, itemInfo, records, catalog, decodeSource, ownerGroups, sourceAddonNames, actorNames, regionNames, sourceTypes, sourceKeys, sourceText, searchText };
export { attacks, damageRules };
