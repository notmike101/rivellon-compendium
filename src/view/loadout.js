import { catalog, itemInfo } from '../data.js';
import { collator, node } from '../dom.js';

/**
 * Read socket choices from the browser.
 *
 * @param {string} key - Edition-specific item storage key.
 * @returns {string[]} Saved rune names in slot order.
 */
function readRunes(key) {
    try {
        const names = JSON.parse(localStorage.getItem(key));

        return Array.isArray(names) ? names : [];
    } catch {
        return [];
    }
}

/**
 * Find compatible runes in one edition.
 *
 * @param {string} edition - Game edition.
 * @param {string} socket - Weapon, armour, or amulet socket.
 * @returns {Map<string, object>} Rune records indexed by display name.
 */
function runeOptions(edition, socket) {
    const options = new Map();

    for (const rune of catalog) {
        const entry = rune.edition === edition && itemInfo[edition][rune.id]?.rune?.[socket];

        if (entry && !options.has(rune.name)) {
            options.set(rune.name, entry);
        }
    }

    return options;
}

/**
 * Merge selected rune damage into the weapon's component list.
 *
 * @param {object} weapon - Mined weapon profile.
 * @param {object[]} runes - Active rune effects.
 * @returns {object} Weapon profile with its socketed damage components.
 */
function weaponWithRunes(weapon, runes) {
    return {
        ...weapon,
        boosts: [...weapon.boosts, ...runes.filter((rune) => rune.damage).map(({ damage }) => ({
            ...damage, damage: -1, spread: 0, boost: 0,
        }))],
    };
}

/**
 * Retrieve the currently configured weapon runes for combat calculations.
 *
 * @param {object} item - Catalog variant including its edition.
 * @returns {object[]} Applicable stored rune effects.
 */
function savedWeaponRunes(item) {
    const sockets = itemInfo[item.edition]?.[item.id]?.sockets;

    if (sockets?.socket !== 'Weapon') {
        return [];
    }

    const options = runeOptions(item.edition, 'Weapon');

    return readRunes(`rivellon-runes-v1:${item.edition}:${item.id}`).slice(0, sockets.count).map((name) => options.get(name)).filter(Boolean);
}

/**
 * Add slot selectors for a specific item variant and keep them on reload.
 *
 * @param {HTMLElement} section - Parent item page section.
 * @param {object} info - Item stats including the socket count and type.
 * @param {object} item - Catalog variant.
 * @param {string} edition - Variant edition.
 * @param {function(object[]): void} update - Render properties for the chosen runes.
 */
function configureRunes(section, info, item, edition, update) {
    const socket = info.sockets?.socket;

    if (!socket) {
        update([]);

        return;
    }

    const options = runeOptions(edition, socket);
    const fieldset = node('fieldset', null, 'item-sockets');
    const grid = node('div', null, 'character-grid');
    const status = node('p', '', 'character-note');
    const key = `rivellon-runes-v1:${edition}:${item.id}`;
    const saved = readRunes(key);

    for (let i = 0; i < info.sockets.count; i++) {
        const label = node('label', `Rune slot ${i + 1}`);
        const select = node('select');

        select.append(new Option('Empty', ''), ...[...options.keys()].sort(collator.compare).map((name) => new Option(name, name)));
        select.value = options.has(saved[i]) ? saved[i] : '';
        label.append(select);
        grid.append(label);
    }

    /**
     * Read each socket selector.
     *
     * @returns {string[]} Current rune selections in slot order.
     */
    function selections() {
        return [...grid.querySelectorAll('select')].map((select) => select.value);
    }

    fieldset.append(node('legend', 'Rune slots'), grid, status);
    section.append(fieldset);
    grid.addEventListener('change', () => {
        const ranks = selections();

        try {
            localStorage.setItem(key, JSON.stringify(ranks));
        } catch {
            status.textContent = 'Rune selections could not be saved in this browser.';
        }

        update(ranks.map((name) => options.get(name)).filter(Boolean));
    });
    update(selections().map((name) => options.get(name)).filter(Boolean));
}

export { configureRunes, savedWeaponRunes, weaponWithRunes };
