import './styles.css';
import './view/scrollbar.js';
import { chapters, craftingUses, currentIndex, recipeInChapter, relatedSkillbooks, symbols } from './catalog/index.js';
import { closeSpelling, matchingGroups } from './catalog/search.js';
import { initCharacters } from './characters.js';
import { damageRules, dataError, searchText } from './data.js';
import { art, button, el, itemLink, itemUrl, node } from './dom.js';
import { addonModules, content, disabledAddons, gearFilter } from './filters.js';
import { initCombat } from './view/combat.js';
import { closeInspector } from './view/inspector.js';
import { itemCard, itemPage } from './view/item.js';

let selected = '';
const pageTitle = document.title;
const edition = el('edition');
const itemView = el('item-page');
const pane = el('index-scroll');
const indexControls = ['edition', 'search', 'acquisition', 'region', 'crafting', 'sort'];

/**
 * Apply the edition requested by a bookmarked item page.
 */
function followEdition() {
    const params = new URLSearchParams(location.search);
    const value = params.get('edition');

    if (params.has('item') && [...edition.options].some((option) => option.value === value)) {
        edition.value = value;
    }
}

/**
 * Open the item URL or return to the catalog and restore the original position.
 *
 * @param {boolean} [restore] - Restore the index state when returning through history.
 */
function renderRoute(restore = false) {
    const name = new URLSearchParams(location.search).get('item');
    const snapshot = restore && !name && history.state?.index;

    closeInspector();
    itemView.hidden = !name;
    el('item-contents').hidden = !name;
    el('item-header-search').hidden = !name;
    el('index-page').hidden = Boolean(name);
    el('index-contents').hidden = Boolean(name);
    document.querySelector('.skip').href = name ? '#item-page-title' : '#search';
    document.querySelector('.skip').textContent = name ? 'Skip to item details' : 'Skip to item search';
    document.title = name ? `${name} · The Rivellon Compendium` : pageTitle;

    if (snapshot) {
        selected = snapshot.chapter;

        for (const id of indexControls) {
            el(id).value = snapshot.values[id];
        }

        el('legacy').checked = snapshot.legacy;
        gearFilter(edition.value, selected);
        el('gear').value = snapshot.gear;
    }

    render();

    if (name) {
        el('item-search').value = '';
        el('item-page-title').focus({ preventScroll: true });
    } else if (snapshot) {
        pane.scrollTop = snapshot.scrollTop;
        const link = [...el('entries').querySelectorAll('a')].find((entry) => entry.href === snapshot.href);

        (link || el('search')).focus({ preventScroll: true });
    }
}

/**
 * Continue a query from the item page in the index.
 *
 * @param {InputEvent|CompositionEvent} event - Search input or completed text composition.
 */
function searchFromItem(event) {
    const itemSearch = el('item-search');
    const query = itemSearch.value;

    if (itemView.hidden || event.isComposing || !query.trim()) {
        return;
    }

    const search = el('search');
    const { selectionStart, selectionEnd } = itemSearch;

    selected = '';

    for (const id of ['acquisition', 'region', 'crafting']) {
        el(id).value = '';
    }

    search.value = query;
    history.pushState(null, '', location.pathname);
    renderRoute();
    search.focus({ preventScroll: true });
    search.setSelectionRange(selectionStart, selectionEnd);
}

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
    const gameEdition = edition.value;

    el('addons').hidden = gameEdition === 'Classic';
    el('legacy-option').hidden = gameEdition === 'Definitive Edition';
    el('content-label').textContent = gameEdition === 'Classic'
        ? 'Classic content'
        : `Add-ons · ${addonModules.length - disabledAddons.size}/${addonModules.length}`;

    if (!itemView.hidden) {
        const name = new URLSearchParams(location.search).get('item');
        const legacy = el('legacy').checked;
        const groups = currentIndex(gameEdition, '', '', '', '', legacy);
        const direct = groups.find((item) => item.name === name)
            || groups.find((item) => item.items.some((variant) => variant.id === name || variant.templateIds?.includes(name)));
        const aliases = direct ? [] : groups.filter((item) => item.items.some((variant) => variant.aliases?.includes(name)));
        const group = direct || (aliases.length === 1 && aliases[0]);
        const scroll = el('item-page-scroll');

        if (group) {
            document.title = `${group.name} · The Rivellon Compendium`;
            const page = itemPage(group, {
                uses: craftingUses(group, gameEdition, legacy),
                skillbooks: relatedSkillbooks(group, groups),
                edition: gameEdition,
            });

            scroll.replaceChildren(page);
            el('item-sections').replaceChildren(...[...page.querySelectorAll('[data-item-section]')].map((heading) =>
                button(heading.textContent, () => {
                    heading.scrollIntoView({ block: 'start' });
                    heading.focus({ preventScroll: true });
                })));
        } else {
            const missing = node('h2', aliases.length ? `Items listed as ${name}` : 'Item unavailable in the selected content');

            missing.id = 'item-page-title';
            missing.tabIndex = -1;
            scroll.replaceChildren(missing);

            for (const match of aliases) {
                const paragraph = node('p');

                paragraph.append(itemLink(match.name, gameEdition, match.name));
                scroll.append(paragraph);
            }

            el('item-sections').replaceChildren();
        }

        scroll.scrollTop = 0;

        return;
    }

    const acquisition = el('acquisition').value;
    const region = el('region').value;
    const crafted = el('crafting').value;
    const gear = gearFilter(gameEdition, selected);
    const terms = searchText(el('search').value).trim().split(/\s+/).filter(Boolean);
    /**
     * Check whether an item belongs in the active chapter.
     *
     * @param {object} group - Named item group with recipes, variants, and sources.
     * @returns {boolean} Whether the item belongs in the selected chapter.
     */
    const chooseChapter = (group) => !selected || group.categories.includes(selected);
    const candidates = currentIndex(gameEdition, acquisition, region, gear, selected, el('legacy').checked).filter((group) =>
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

        group.card ||= itemCard(group, gameEdition, gear);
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

edition.addEventListener('change', () => {
    content.open = false;

    if (!itemView.hidden) {
        history.replaceState(history.state, '', itemUrl(new URLSearchParams(location.search).get('item'), edition.value));
    }

    render();
});

document.querySelector('.book').addEventListener('click', (event) => {
    const link = event.target.closest('a[data-item-link]');

    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return;
    }

    event.preventDefault();
    let indexSteps = Number(history.state?.fromIndex || 0);

    if (itemView.hidden) {
        history.replaceState({
            index: {
                chapter: selected,
                values: Object.fromEntries(indexControls.map((id) => [id, el(id).value])),
                legacy: el('legacy').checked,
                gear: el('gear').value,
                href: link.href,
                scrollTop: pane.scrollTop,
            },
        }, '');
        indexSteps = 1;
    } else if (indexSteps) {
        indexSteps++;
    }

    history.pushState({ fromIndex: indexSteps }, '', link.href);
    followEdition();
    renderRoute();
});
el('back-to-index').addEventListener('click', (event) => {
    const indexSteps = Number(history.state?.fromIndex || 0);

    if (indexSteps && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        history.go(-indexSteps);
    }
});
globalThis.addEventListener('popstate', () => {
    if (itemView.hidden && !new URLSearchParams(location.search).has('item')) {
        return;
    }

    followEdition();
    renderRoute(true);
});

for (const id of ['legacy', 'sort', 'acquisition', 'region', 'crafting', 'gear']) {
    el(id).addEventListener('change', render);
}

el('search').addEventListener('input', render);

for (const event of ['input', 'compositionend']) {
    el('item-search').addEventListener(event, searchFromItem);
}

el('clear').addEventListener('click', () => {
    selected = '';
    edition.value = 'Definitive Edition';

    for (const id of ['search', 'acquisition', 'region', 'crafting', 'gear']) {
        el(id).value = '';
    }

    render();
    el('search').focus();
});
el('addon-options').addEventListener('addonchange', render);
initCharacters(() => {
    if (!itemView.hidden) {
        const scroll = el('item-page-scroll');
        const position = scroll.scrollTop;

        render();
        scroll.scrollTop = position;
    }
}, () => damageRules[edition.value || 'Definitive Edition']);
initCombat(edition);

if (dataError) {
    el('status').textContent = 'Compendium data unavailable';
    el('empty').hidden = false;
    el('empty').querySelector('h3').textContent = 'Launch the Compendium through Vite and check that the game data is present.';
    el('clear').hidden = true;
} else {
    followEdition();
    renderRoute(performance.getEntriesByType('navigation')[0]?.type === 'back_forward');
}
