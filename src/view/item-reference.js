import { art } from '../components/item-icon.js';
import { itemLink, node } from '../dom.js';
import { inspectable } from './inspector.js';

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
 * Create an icon-and-name link, inspecting the edition that supplied the item.
 *
 * @param {string} name - Destination item name.
 * @param {string} edition - Edition to retain when navigating.
 * @param {object} options - Display label, sprite and optional inspection metadata.
 * @param {Array} [options.sprite] - Atlas crop for this reference.
 * @param {string} [options.label] - Text including any quantity or qualifier.
 * @param {object} [options.item] - Variant to inspect on hover or focus.
 * @param {string} [options.source] - Edition of the inspected variant.
 * @param {string} [options.cls] - CSS classes for the link.
 * @returns {HTMLAnchorElement} Native item link.
 */
function itemReference(name, edition, { sprite, label = name, item, source = item?.edition, cls }) {
    const link = itemLink(name, edition, null, cls);

    link.append(art(sprite, true), node('span', label));

    if (item) {
        inspectable(link, item, source, { variant: outputLabel(item) });
    }

    return link;
}

export { itemReference, outputLabel, variantLabel };
