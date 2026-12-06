import './styles.css';
import './view/scrollbar.js';
import { chapters, currentIndex, recipeInChapter, symbols } from './catalog/index.js';
import { closeSpelling, matchingGroups } from './catalog/search.js';
import { dataError, searchText } from './data.js';
import { art, button, el, node } from './dom.js';
import { addonModules, content, disabledAddons, gearFilter } from './filters.js';
import { closeInspector } from './view/inspector.js';
import { entry } from './view/item.js';

let selected = '';

/**
 * Render the chapter navigation with counts for the current result set.
 *
 * @param {object[]} groups - Item groups in the current index.
 */
function chapterButtons(groups) {
    const nav = el('categories');

    nav.replaceChildren();
    const counts = new Map();

    for (const group of groups) {
        for (const cat of group.categories) {
            counts.set(cat, (counts.get(cat) || 0) + 1);
        }
    }

    const ordered = [...new Set([...chapters, ...counts.keys()])];

    for (const cat of ['', ...ordered]) {
        const count = cat ? counts.get(cat) || 0 : groups.length;
        const b = button('', () => {
            if (selected !== cat) {
                el('gear').value = '';
            }

            selected = cat;
            render();
            el('categories').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        });

        b.append(art(symbols.get(cat), true), node('span', cat || 'All items'), node('span', count.toLocaleString(), 'count'));
        b.dataset.category = cat;
        b.setAttribute('aria-pressed', String(selected === cat));
        nav.append(b);
    }
}

/**
 * Apply the active filters and refresh the visible results and counts.
 */
function render() {
    if (dataError) {
        return;
    }

    closeInspector();
    const edition = el('edition').value;

    el('addons').hidden = edition === 'Classic';
    el('legacy-option').hidden = edition === 'Definitive Edition';
    el('content-label').textContent = edition === 'Classic'
        ? 'Classic content'
        : `Add-ons · ${addonModules.length - disabledAddons.size}/${addonModules.length}`;
    const acquisition = el('acquisition').value;
    const region = el('region').value;
    const crafted = el('crafting').value;
    const gear = gearFilter(edition, selected);
    const terms = searchText(el('search').value).trim().split(/\s+/).filter(Boolean);
    /**
     * Check whether an item belongs in the active chapter.
     *
     * @param {object} group - Named item group with recipes, variants, and sources.
     * @returns {boolean} Whether the item belongs in the selected chapter.
     */
    const chooseChapter = (group) => !selected || group.categories.includes(selected);
    const candidates = currentIndex(edition, acquisition, region, gear, selected, el('legacy').checked).filter((group) =>
        (!crafted || group.craftable === (crafted === 'yes')) && ((!region && !acquisition) || group.hasAcquisition));
    let found = matchingGroups(candidates, terms);
    let fuzzy = false;

    if (terms.length && !found.some(({ group }) => chooseChapter(group))) {
        const spellings = terms.map(closeSpelling);

        if (spellings.some(Boolean)) {
            const similar = matchingGroups(candidates, terms, spellings);

            if (similar.some(({ group }) => chooseChapter(group))) {
                found = similar;
                fuzzy = true;
            }
        }
    }

    const visible = [];
    const matches = new Set();
    const order = el('sort').value;
    const ordered = terms.length && order === 'relevance'
        ? found.toSorted((a, b) => a.nameRank - b.nameRank)
        : found;

    for (const { group, recipes } of ordered) {
        if (!chooseChapter(group)) {
            continue;
        }

        const matching = selected ? recipes.filter((r) => recipeInChapter(r, group.name, selected)) : recipes;

        for (const r of matching) {
            matches.add(r);
        }

        group.card ||= entry(group, group.recipes);
        const matchingSet = matching === group.recipes ? null : new Set(matching);

        if (matchingSet || group.filteredMethods) {
            for (const [index, r] of group.recipes.entries()) {
                group.recipeNodes[index].hidden = !!matchingSet && !matchingSet.has(r);
            }

            group.filteredMethods = !!matchingSet;
        }

        visible.push({ group, card: group.card });
    }

    chapterButtons(found.map(({ group }) => group));

    if (order === 'desc') {
        visible.reverse();
    }

    const letters = el('letters');

    letters.replaceChildren();
    const initials = new Map();

    for (const [i, { group }] of visible.entries()) {
        const initial = group.name[0].toUpperCase();

        if (!initials.has(initial)) {
            initials.set(initial, i);
        }
    }

    for (const letter of [...new Set([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...initials.keys()])].sort()) {
        const index = initials.get(letter);
        const b = button(letter, () => {
            const target = el('entries').children[index];

            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'start' });
        });

        b.disabled = index === undefined;
        b.setAttribute('aria-label', `Jump to ${letter}`);
        letters.append(b);
    }

    el('chapter').textContent = selected || 'All items';
    el('status').textContent = `${visible.length.toLocaleString() + (visible.length === 1 ? ' entry' : ' entries')
    } · ${matches.size.toLocaleString()}${matches.size === 1 ? ' recipe' : ' recipes'}${fuzzy ? ' · Close spelling matches' : ''}`;
    el('entries').replaceChildren(...visible.map(({ card }) => card));
    el('index-scroll').scrollTop = 0;
    el('empty').hidden = !!visible.length;
}

el('edition').addEventListener('change', () => {
    content.open = false;
    render();
});

for (const id of ['legacy', 'sort', 'acquisition', 'region', 'crafting', 'gear']) {
    el(id).addEventListener('change', render);
}

el('search').addEventListener('input', render);
el('clear').addEventListener('click', () => {
    selected = '';
    el('edition').value = 'Definitive Edition';

    for (const id of ['search', 'acquisition', 'region', 'crafting', 'gear']) {
        el(id).value = '';
    }

    render();
    el('search').focus();
});
el('addon-options').addEventListener('addonchange', render);

if (dataError) {
    el('status').textContent = 'Compendium data unavailable';
    el('empty').hidden = false;
    el('empty').querySelector('h3').textContent = 'Launch the Compendium through Vite and check that the game data is present.';
    el('clear').hidden = true;
} else {
    render();
}
