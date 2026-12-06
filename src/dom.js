/**
 * Find a fixed element in the page by ID.
 *
 * @param {string} id - ID of the fixed page element.
 * @returns {HTMLElement} The matching page element.
 */
const el = (id) => document.getElementById(id);
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * Create a DOM element with optional text and a CSS class.
 *
 * @param {string} tag - HTML tag name.
 * @param {string|null} [text] - Text to place in the element.
 * @param {string} [cls] - CSS class name.
 * @returns {HTMLElement} The new element.
 */
function node(tag, text, cls) {
    const n = document.createElement(tag);

    if (text !== null && text !== undefined) {
        n.textContent = text;
    }

    if (cls) {
        n.className = cls;
    }

    return n;
}

/**
 * Build a relative URL for a named item and edition.
 *
 * @param {string} name - Displayed catalog name.
 * @param {string} edition - Active edition, or an empty string for all editions.
 * @returns {string} Item page URL.
 */
function itemUrl(name, edition) {
    return `?${new URLSearchParams({ item: name, edition })}`;
}

/**
 * Create an item link that supports both in-app and native link navigation.
 *
 * @param {string} name - Catalog name used by the item route.
 * @param {string} edition - Game edition for the item page.
 * @param {string|null} [label] - Optional displayed text.
 * @param {string} [cls] - Optional class for the link.
 * @returns {HTMLAnchorElement} Item link.
 */
function itemLink(name, edition, label, cls) {
    const link = node('a', label, cls);

    link.href = itemUrl(name, edition);
    link.dataset.itemLink = '';

    return link;
}

/**
 * Build an icon frame using the atlas coordinates supplied by the miner.
 *
 * @param {Array<string|number>|null|undefined} sprite - Atlas filename and crop coordinates.
 * @param {boolean} [small] - Whether to use the smaller icon frame.
 * @returns {HTMLElement} The sprite frame or neutral marker.
 */
function art(sprite, small = false) {
    const frame = node('span', null, small ? 'mini art' : 'art');

    frame.setAttribute('aria-hidden', 'true');

    if (!sprite) {
        frame.textContent = '✧';

        return frame;
    }

    const [sheet, x, y, width, height] = sprite;
    const tile = node('span', null, 'tile');

    tile.style.backgroundImage = `url("${import.meta.env.BASE_URL}assets/${sheet}")`;
    tile.style.width = `${width}px`;
    tile.style.height = `${height}px`;
    tile.style.setProperty('--sprite-fit', 64 / Math.max(width, height));
    tile.style.backgroundPosition = `${-x}px ${-y}px`;
    frame.append(tile);

    return frame;
}

/**
 * Create an action button with its click handler.
 *
 * @param {string|null} text - Text to place in the element.
 * @param {function(MouseEvent): void} fn - Handler to run on button activation.
 * @returns {HTMLButtonElement} The wired action button.
 */
function button(text, fn) {
    const b = node('button', text);

    b.type = 'button';
    b.addEventListener('click', fn);

    return b;
}

/**
 * Build a disclosure's contents the first time it opens.
 *
 * @param {HTMLDetailsElement} details - Disclosure that triggers the deferred render.
 * @param {function(HTMLDetailsElement): void} build - Function that populates the disclosure.
 */
function onOpen(details, build) {
    details.addEventListener('toggle', () => {
        if (!details.open || details.dataset.loaded) {
            return;
        }

        details.dataset.loaded = 'true';
        build(details);
    });
}

export { el, collator, node, art, button, onOpen, itemLink, itemUrl };
