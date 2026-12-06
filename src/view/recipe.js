import { ingredientItem } from '../catalog/index.js';
import { art, el, itemLink, node, onOpen } from '../dom.js';
import { inspectable } from './inspector.js';

/**
 * Combine duplicate ingredient slots that use the item in the same way.
 *
 * @param {object} r - Crafting record from the installed game.
 * @returns {object[]} The ingredients and their aggregated quantities.
 */
function ingredientAmounts(r) {
    const quantities = new Map();

    for (const ingredient of r.ingredients) {
        const key = `${ingredient.id}|${ingredient.action}`;
        const entry = quantities.get(key) || { ingredient, count: 0 };

        entry.count++;
        quantities.set(key, entry);
    }

    return [...quantities.values()];
}

/**
 * Combine quantities by output ID within each alternative outcome.
 *
 * @param {object} recipe - Crafting record from the installed game.
 * @returns {object[]} The numbered outcomes and their outputs.
 */
function outcomesFor(recipe) {
    const options = new Map();

    for (const item of recipe.results) {
        const key = item.variant || 0;

        if (!options.has(key)) {
            options.set(key, new Map());
        }

        const items = options.get(key);

        if (!items.has(item.id)) {
            items.set(item.id, { ...item, amount: 0 });
        }

        items.get(item.id).amount += item.amount;
    }

    return [...options].map(([number, items]) => ({ number, items: [...items.values()] }));
}

/**
 * Translate known variant IDs into readable item qualifiers.
 *
 * @param {string} id - Internal game item ID.
 * @returns {string} The qualifier, when the ID identifies one.
 */
function variantLabel(id) {
    if (id.includes('Poisoned_Masked')) {
        return 'Disguised poison';
    }

    if (id.includes('WitchPotion_Masked')) {
        return 'Disguised witch potion';
    }

    if (id.endsWith('_Cursed')) {
        return 'Cursed';
    }

    if (id.includes('_1H')) {
        return 'One-handed';
    }

    if (id.includes('_2H')) {
        return 'Two-handed';
    }

    return '';
}

const ingredientUse = {
    Consumed: 'Used up', Transformed: 'Changes into the result', Retained: 'Kept after crafting',
    Enhanced: 'Receives the upgrade', 'Leveled up': 'Item level increases', Poisoned: 'Becomes poisoned',
};

/**
 * Translate a known internal equipment effect into readable text.
 *
 * @param {string} note - Extracted equipment effect text.
 * @returns {string} The readable effect or the original note.
 */
function effectDescription(note) {
    if (note.includes('Crafting Special Knockdown Immunity')) {
        return 'Adds knockdown immunity to the footwear.';
    }

    if (note.includes('Ataraxian')) {
        return 'Applies the Eternal Artefact upgrade to this piece of equipment.';
    }

    const damage = note.match(/^Equipment effect: Weapon (?:Crafting Damage (Fire|Poison)|Damage (Air))/);

    if (damage) {
        return `Adds ${(damage[1] || damage[2]).toLowerCase()} damage to the weapon.`;
    }

    return note;
}

/**
 * Show the documented variant or element of a crafted output.
 *
 * @param {object} item - Catalog item or crafted variant being inspected.
 * @returns {string} The output qualifier.
 */
function outputLabel(item) {
    const element = item.id.match(/^WPN_Crafted(?:Staff|Wand)_(Fire|Water|Poison|Air)$/);

    return variantLabel(item.id) || element?.[1] || '';
}

/**
 * Render a recipe input as a single link around its icon and name.
 *
 * @param {object|undefined} item - Catalog item for the input, if mapped.
 * @param {string} label - Recipe display name with any quantity or qualifier.
 * @returns {HTMLElement} The linked input or an unlinked ingredient label.
 */
function ingredientLabel(item, label) {
    if (!item) {
        return node('span', label, 'method-item-name');
    }

    const link = itemLink(item.name, item.edition, null, 'method-item-name ingredient-link');

    link.append(art(item.sprite, true), node('span', label));
    inspectable(link, item, item.edition, { variant: outputLabel(item) });

    return link;
}

/**
 * Build the ingredients, results, effects, and provenance for a recipe.
 *
 * @param {object} r - Crafting record from the installed game.
 * @param {object[]} options - Output alternatives with their grouped item counts.
 * @returns {HTMLElement} The expandable method body.
 */
function methodDetails(r, options) {
    const body = node('div', null, 'method-body');
    const columns = node('div', null, 'method-columns');
    const needs = node('section');

    needs.append(node('h4', 'What you need'));
    const list = node('ul', null, 'method-list');

    for (const { ingredient: i, count } of ingredientAmounts(r)) {
        const li = node('li');
        const category = i.alternatives?.length;
        const item = category ? undefined : ingredientItem(r.edition, i.name, i.id);

        li.append(ingredientLabel(item, (count > 1 ? `${count} × ` : '') + i.name));

        if (ingredientUse[i.action]) {
            li.append(node('span', ingredientUse[i.action], 'ingredient-use'));
        }

        if (category) {
            const examples = node('details', null, 'ingredient-options');

            examples.append(node('summary', `Accepted items (${category})`));
            onOpen(examples, () => {
                const alternatives = node('ul', null, 'ingredient-alternatives');

                for (const name of i.alternatives) {
                    const row = node('li');

                    row.append(ingredientLabel(ingredientItem(r.edition, name), name));
                    alternatives.append(row);
                }

                examples.append(alternatives);
            });
            li.append(examples);
        }

        list.append(li);
    }

    if (r.station) {
        const station = node('li');

        station.append(node('span', r.station, 'method-item-name'), node('span', 'Crafting station', 'ingredient-use'));
        list.append(station);
    }

    needs.append(list);

    const result = node('section');

    const singleOutcomeTitle = options.length ? 'What you get' : 'What changes';

    result.append(node('h4', options.length > 1 ? 'Possible results' : singleOutcomeTitle));

    if (options.length > 1) {
        result.append(node('p', 'This method produces one of these outcomes.', 'ingredient-use'));
    }

    const outputs = node('ul', null, 'method-list');

    for (const { number, items } of options) {
        const li = node('li', null, 'method-output');

        if (number) {
            li.append(node('span', `Option ${number}`, 'ingredient-use'));
        }

        for (const item of items) {
            const row = node('span', null, 'output-item');
            const icon = item.sprite ? art(item.sprite, true) : null;

            if (icon) {
                row.append(icon);
            }

            const name = node('button', `${item.amount} × ${item.name}`, 'method-item-name inspect-trigger');

            name.type = 'button';
            const variant = outputLabel(item);

            if (variant) {
                name.append(node('span', variant, 'ingredient-use'));
            }

            row.append(name);
            inspectable(name, item, r.edition, { icon, variant });
            li.append(row);
        }

        outputs.append(li);
    }

    if (options.length) {
        result.append(outputs);
    }

    const effect = r.notes.match(/Equipment effect: [^.]+\./)?.[0];

    if (effect) {
        result.append(node('p', effectDescription(effect)));
    }

    if (r.scriptedEffect) {
        const { name, lines } = r.scriptedEffect;
        const effects = node('ul', null, 'method-list');

        effects.append(...lines.map((line) => node('li', line)));
        result.append(node('p', `Applies ${name} to the character using the Dreamer Pipe.`), effects);
    }

    if (!options.length && !effect && !r.scriptedEffect) {
        const changes = [...new Set(r.ingredients.filter((i) => ['Enhanced', 'Leveled up', 'Poisoned'].includes(i.action))
            .map((i) => `${i.name} · ${ingredientUse[i.action]}`))];

        result.append(node('p', changes.length
            ? `${changes.join('. ')}.`
            : 'This combination has no separate item output listed.'));
    }

    if (r.notes.includes('level automatically')) {
        result.append(node('p', 'The game sets the crafted item\'s level automatically.'));
    }

    columns.append(needs, result);
    body.append(columns);

    const source = node('details', null, 'method-source');

    source.append(node('summary', 'Game data'), node('p', [r.edition, r.module, r.scope].join(' · '), 'origin'));

    if (r.scope === 'Legacy definition') {
        source.append(node('p', r.notes));
    }

    if (effect) {
        source.append(node('p', effect));
    }

    if (r.scriptedEffect) {
        source.append(node('p', `Script · ${r.scriptedEffect.source}`));
    }

    if (r.iconExample) {
        source.append(node('p', `Illustrated example · ${r.iconExample}`));
    }

    if (options.length && r.name !== r.results[0].name) {
        source.append(node('p', `Game preview · ${r.name}`));
    }

    source.append(node('p', `Recipe ID · ${r.id}`), node('p', `Archive · ${r.source}`));

    if (r.results.length) {
        source.append(node('p', `Output IDs · ${[...new Set(r.results.map((i) => i.id))].join(', ')}`));
    }

    body.append(source);

    return body;
}

/**
 * Build a visible crafting method and its game data disclosure.
 *
 * @param {object} r - Crafting record from the installed game.
 * @param {string} itemName - Name of the catalog entry this recipe appears under.
 * @returns {HTMLElement} The visible recipe.
 */
function method(r, itemName) {
    const recipe = node('div', null, 'method recipe');
    const tags = node('div', null, 'recipe-tags');

    if (r.scope === 'Optional add-on') {
        tags.append(node('span', r.module, 'source-tag'));
    }

    if (el('edition').value === '') {
        tags.append(node('span', r.edition, 'source-tag'));
    }

    const options = outcomesFor(r);
    const matching = options.flatMap((o) => o.items.filter((i) => i.name === itemName));
    const amounts = [...new Set(options.map((o) => o.items.reduce((n, i) => n + (i.name === itemName ? i.amount : 0), 0)).filter(Boolean))];

    if (!matching.length) {
        tags.append(node('span', 'Use / effect', 'yield'));
    } else if (amounts.some((a) => a !== 1)) {
        tags.append(node('span', `Yield ×${amounts.join('/')}`, 'yield'));
    }

    for (const label of new Set(matching.map((i) => variantLabel(i.id)).filter(Boolean))) {
        tags.append(node('span', label, 'yield'));
    }

    if (options.length > 1) {
        tags.append(node('span', 'Variable outcome', 'yield'));
    }

    if (options.some((o) => o.items.length > 1)) {
        tags.append(node('span', 'Co-products', 'yield'));
    }

    if (tags.childElementCount) {
        recipe.append(tags);
    }

    recipe.append(methodDetails(r, options));

    return recipe;
}

export { variantLabel, outputLabel, method };
