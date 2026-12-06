import { resultItem } from '../catalog/index.js';
import { art, el, node } from '../dom.js';
import { acquisitionDetails } from './acquisition.js';
import { inspectable } from './inspector.js';
import { method, outputLabel, variantLabel } from './recipe.js';

/**
 * Build the disclosure for same-name items with distinct game IDs.
 *
 * @param {object} group - Named item group with recipes, variants, and sources.
 * @returns {HTMLDetailsElement} The item variants disclosure.
 */
function variantDetails(group) {
    const block = node('details', null, 'method catalog-variants');

    block.append(node('summary', `Item variants · ${group.items.length}`));
    block.addEventListener('toggle', () => {
        if (!block.open || block.childElementCount > 1) {
            return;
        }

        const list = node('ul', null, 'method-body method-list');

        for (const item of group.items) {
            const line = node('li', null, 'catalog-variant');
            const icon = item.sprite ? art(item.sprite, true) : null;

            if (icon) {
                line.append(icon);
            }

            const name = node('button', variantLabel(item.id) || outputLabel(item) || item.id, 'inspect-trigger');

            name.type = 'button';
            line.append(name, node('span', item.edition + (item.addon ? ` · ${item.addon}` : ''), 'ingredient-use'));
            inspectable(name, item, item.edition, { icon });
            list.append(line);
        }

        block.append(list);
    });

    return block;
}

/**
 * Build the item heading, crafting methods, and acquisition details.
 *
 * @param {object} group - Named item group with recipes, variants, and sources.
 * @param {object[]} recipes - Recipes associated with the named item.
 * @returns {HTMLElement} The rendered catalog article.
 */
function entry(group, recipes) {
    const a = node('article', null, 'item');
    const title = node('header', null, 'item-head');
    const caption = node('div');

    caption.append(node('h3', group.name), node('span', group.categories.join(' · '), 'rubric'));
    a.dataset.category = group.categories[0];
    const outputs = recipes.flatMap((r) => r.results.filter((i) => i.name === group.name
        && (!el('gear').value || resultItem(r, i)?.gear === el('gear').value)).map((item) => ({ item, edition: r.edition })));
    const representative = outputs.find((o) => o.item.sprite && !variantLabel(o.item.id)) || outputs.find((o) => o.item.sprite)
        || group.items.map((item) => ({ item, edition: item.edition })).find((x) => x.item.sprite) || outputs[0]
        || (group.items[0] && { item: group.items[0], edition: group.items[0].edition });
    const sprite = representative?.item.sprite;
    const icon = art(representative ? sprite : recipes.find((r) => r.sprite)?.sprite);

    if (representative) {
        const trigger = node('button', group.name, 'inspect-trigger');

        trigger.type = 'button';
        caption.querySelector('h3').replaceChildren(trigger);
        const differentVariants = group.items.length > 1 || new Set(outputs.map((o) => `${o.edition}|${o.item.id}`)).size > 1;

        inspectable(trigger, representative.item, representative.edition,
            { icon, variant: outputLabel(representative.item), differentVariants });
    }

    if (outputs.length && !sprite) {
        icon.title = 'No exact icon found in the installed game data';
        icon.removeAttribute('aria-hidden');
        icon.setAttribute('role', 'img');
        icon.setAttribute('aria-label', icon.title);
    }

    title.append(icon, caption);
    const methods = node('div', null, 'methods');
    const recipeNodes = recipes.map((r) => method(r, group.name));

    methods.append(...recipeNodes);
    group.recipeNodes = recipeNodes;

    if (group.hasAcquisition) {
        methods.append(acquisitionDetails(group));
    } else if (!group.craftable && !recipes.length) {
        methods.append(node('p', 'No acquisition source mapped yet', 'acquisition-missing'));
    }

    if (group.items.length > 1) {
        methods.append(variantDetails(group));
    }

    a.tabIndex = -1;
    a.style.setProperty('--row-estimate', `${Math.max(52, 29 + recipes.length * 23)}px`);
    a.append(title, methods);

    return a;
}

export { entry };
