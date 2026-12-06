import { node } from '../dom.js';

/** A decorative game icon cropped from the edition's texture atlas. */
class ItemIcon extends HTMLElement {
    /**
     * Update the icon, including the fallback for items without artwork.
     *
     * @param {Array<string|number>|null|undefined} sprite - Sheet and crop coordinates.
     */
    set sprite(sprite) {
        this.replaceChildren();

        if (!sprite) {
            this.textContent = '✧';

            return;
        }

        const [sheet, x, y, width, height] = sprite;
        const tile = node('span', null, 'tile');

        tile.style.backgroundImage = `url("${import.meta.env.BASE_URL}assets/${sheet}")`;
        tile.style.width = `${width}px`;
        tile.style.height = `${height}px`;
        tile.style.setProperty('--sprite-fit', 64 / Math.max(width, height));
        tile.style.backgroundPosition = `${-x}px ${-y}px`;
        this.append(tile);
    }
}

customElements.define('item-icon', ItemIcon);

/**
 * Build an icon frame using the atlas coordinates supplied by the miner.
 *
 * @param {Array<string|number>|null|undefined} sprite - Atlas filename and crop coordinates.
 * @param {boolean} [small] - Whether to use the smaller icon frame.
 * @returns {HTMLElement} The sprite frame or neutral marker.
 */
function art(sprite, small = false) {
    const frame = node('item-icon', null, small ? 'mini art' : 'art');

    frame.setAttribute('aria-hidden', 'true');
    frame.sprite = sprite;

    return frame;
}

export { art };
