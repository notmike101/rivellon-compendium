import { resultItem } from '../catalog/index.js';
import { art } from '../components/item-icon.js';
import { itemInfo } from '../data.js';
import { itemLink, node, onOpen } from '../dom.js';
import { acquisitionDetails } from './acquisition.js';
import { inspectable } from './inspector.js';
import { itemReference, outputLabel, variantLabel } from './item-reference.js';
import { configureRunes } from './loadout.js';
import { method } from './recipe.js';

/**
 * Select a representative record for a named group, preferring an ordinary crafted result.
 *
 * @param {object} group - Named item group.
 * @param {string} [gear] - Equipment type selected in the index.
 * @returns {object} Preview sprite, metadata, and variant where available.
 */
function preview(group, gear = '') {
    const outputs = group.recipes.flatMap((r) => r.results.filter((i) => i.name === group.name
        && (!gear || resultItem(r, i)?.gear === gear)).map((item) => ({ item, edition: r.edition })));
    const variants = group.items.map((item) => ({ item, edition: item.edition }));
    const representative = outputs.find((o) => o.item.sprite && !variantLabel(o.item.id)) || outputs.find((o) => o.item.sprite)
        || variants.find((o) => o.item.sprite) || outputs[0] || variants[0];

    return {
        info: itemInfo[representative?.edition]?.[representative?.item.id] || {},
        sprite: representative ? representative.item.sprite : group.recipes.find((r) => r.sprite)?.sprite,
        representative,
    };
}

/**
 * Render one compact search result with an icon, item name, and preview.
 *
 * @param {object} group - Named item group.
 * @param {string} edition - Current catalog edition.
 * @param {string} gear - Current equipment filter.
 * @returns {HTMLElement} Search result card.
 */
function itemCard(group, edition, gear) {
    const card = node('article', null, 'item-card');
    const link = itemLink(group.name, edition, null, 'item-head');
    const heading = node('div');
    const { info, sprite } = preview(group, gear);
    const skill = info.skills?.[0];
    const learnedSpell = skill?.kind === 'Casts skill';
    const category = info.type || group.categories[0];

    card.dataset.category = group.categories[0];
    card.tabIndex = -1;
    link.setAttribute('aria-label', group.name);
    heading.append(node('h3', group.name), node('span', category, 'rubric'));
    link.append(art(sprite), heading);
    card.append(link);

    const facts = [
        info.damage && `${info.damage} damage`,
        Number.isFinite(skill?.itemAP) && `${skill.itemAP} AP to use`,
        !learnedSpell && Number.isFinite(skill?.ap) && `${skill.ap} AP`,
        !learnedSpell && skill?.source > 0 && `${skill.source} Source`,
        info.rarity,
        info.weight && `Weight ${info.weight}`,
        info.value && `Value ${info.value}`,
    ].filter(Boolean);

    if (facts.length) {
        const list = node('ul', null, 'card-facts');

        list.append(...facts.map((fact) => node('li', fact)));
        card.append(list);
    }

    const description = skill?.description || info.description;

    if (description) {
        card.append(node('p', description, 'card-description'));
    }

    return card;
}

/**
 * Render a variant's properties and refresh them when its equipped runes change.
 *
 * @param {HTMLElement} section - Dossier section or variant disclosure.
 * @param {object} info - Mined item properties.
 * @param {object} item - Displayed item variant.
 * @param {string} edition - Edition of the item.
 */
function showProperties(section, info, item, edition) {
    const sheet = node('item-properties', null, 'item-properties');

    configureRunes(section, info, item, edition, (runes) => {
        sheet.render(info, edition, runes);

        if (!sheet.childElementCount) {
            sheet.append(node('p', 'No additional properties recorded.', 'property-empty'));
        }
    });
    section.append(sheet);
}

/**
 * Render other records that share the item's displayed name.
 *
 * @param {object[]} variants - Same-name item records.
 * @returns {HTMLElement} The collection of variant disclosures.
 */
function variantDetails(variants) {
    const section = node('section', null, 'item-page-section');
    const links = node('div', null, 'item-variants');

    section.append(sectionHeading('Item variants'), links);

    for (const item of variants) {
        const itemData = itemInfo[item.edition]?.[item.id] || {};
        const detail = node('details', null, 'method');
        const variant = outputLabel(item);
        const parts = [variant, itemData.type, item.edition, item.addon].filter(Boolean);
        const summary = node('summary');
        const label = node('span', parts.join(' · '));
        const icon = art(item.sprite, true);

        summary.append(icon, label);
        inspectable(summary, item, item.edition, { icon, label, variant });
        detail.append(summary);
        onOpen(detail, () => showProperties(detail, itemData, item, item.edition));
        links.append(detail);
    }

    return section;
}

/**
 * Create a section heading the contents can scroll to and focus.
 *
 * @param {string} text - Visible section name.
 * @returns {HTMLHeadingElement} Focusable section heading.
 */
function sectionHeading(text) {
    const heading = node('h3', text);

    heading.dataset.itemSection = '';
    heading.tabIndex = -1;

    return heading;
}

/**
 * Render the other items this item can make.
 *
 * @param {object[]} uses - Named recipe results and in-place previews.
 * @param {string} edition - Current catalog edition.
 * @returns {HTMLElement} List of links to other item pages.
 */
function usesSection(uses, edition) {
    const section = node('section', null, 'item-page-section');
    const list = node('ul', null, 'item-use-list');

    for (const use of uses) {
        const row = node('li');

        row.append(itemReference(use.name, edition, use));

        if (use.effect) {
            row.append(node('span', 'Use / effect', 'yield'));
        }

        list.append(row);
    }

    section.append(sectionHeading('Used in'), list);

    return section;
}

/**
 * Render a full item page, with properties, variant details, methods, and acquisition.
 *
 * @param {object} group - Named item group with full edition data.
 * @param {object} options - Related entries and the current edition.
 * @param {object[]} options.uses - Other products and combinations that use the item.
 * @param {object[]} options.skillbooks - Craftable books that teach the same skill.
 * @param {string} options.edition - Current catalog edition.
 * @returns {HTMLElement} Item dossier.
 */
function itemPage(group, { uses, skillbooks, edition }) {
    const page = node('article', null, 'item-dossier');
    const title = node('header', null, 'dossier-heading');
    const heading = node('div');
    const name = node('h2', group.name);
    const { info, sprite, representative } = preview(group);
    const type = [info.type, representative && outputLabel(representative.item)].filter(Boolean).join(' · ');

    name.id = 'item-page-title';
    name.tabIndex = -1;
    heading.append(name, node('p', type || group.categories.join(' · '), 'rubric'));
    title.dataset.category = group.categories[0];
    title.append(art(sprite), heading);
    page.append(title);

    const overview = node('section', null, 'item-page-section');

    overview.append(sectionHeading('Item properties'));
    showProperties(overview, info, representative?.item, representative?.edition);
    page.append(overview);

    const variants = group.items.filter((item) => item.id !== representative?.item.id || item.edition !== representative.edition);

    if (variants.length) {
        page.append(variantDetails(variants));
    }

    const records = node('div', null, 'dossier-records');

    if (group.recipes.length) {
        const section = node('section', null, 'item-page-section');
        const methods = group.recipes.map((recipe) => method(recipe, group.name));

        section.append(sectionHeading('Crafting methods'), ...methods);
        records.append(section);
    } else if (group.categories.includes('Scrolls')) {
        const section = node('section', null, 'item-page-section');

        section.append(sectionHeading('Crafting'), node('p', 'No crafting recipe is recorded for this scroll in the selected content.'));

        if (skillbooks.length) {
            const list = node('ul', null, 'item-use-list');

            for (const book of skillbooks) {
                const row = node('li');
                const { sprite, representative } = preview(book);

                row.append(itemReference(book.name, edition, { sprite, item: representative?.item, source: representative?.edition }));
                list.append(row);
            }

            section.append(node('p', 'Craftable skillbooks that teach the same spell'), list);
        }

        records.append(section);
    }

    if (uses.length) {
        records.append(usesSection(uses, edition));
    }

    if (group.hasAcquisition || (!group.craftable && !group.recipes.length)) {
        const section = node('section', null, 'item-page-section');

        section.append(sectionHeading('Acquisition'), group.hasAcquisition
            ? acquisitionDetails(group)
            : node('p', 'No acquisition source mapped yet', 'acquisition-missing'));
        records.append(section);
    }

    page.append(records);

    return page;
}

export { itemCard, itemPage };
