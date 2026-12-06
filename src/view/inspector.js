import { art } from '../components/item-icon.js';
import '../components/item-properties.js';
import { itemInfo } from '../data.js';
import { el, node } from '../dom.js';

const inspector = el('item-inspector');
let inspected = null;
let inspectedBounds = null;
let pinned = false;
let dismissTimer;

/**
 * Dismiss the item tooltip and clear its focus association.
 */
function closeInspector() {
    clearTimeout(dismissTimer);
    inspected?.removeAttribute('aria-describedby');
    inspected = null;
    inspectedBounds = null;
    pinned = false;
    inspector.hidden = true;
}

/**
 * Position the tooltip clear of the name and its icon within the viewport.
 */
function moveInspector() {
    if (!inspected?.isConnected) {
        closeInspector();

        return;
    }

    const boxes = inspectedBounds.map((element) => element.getBoundingClientRect());
    const bounds = {
        left: Math.min(...boxes.map((box) => box.left)), right: Math.max(...boxes.map((box) => box.right)),
        top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
    const pane = el('item-page').hidden ? el('index-scroll') : el('item-page-scroll');
    const viewport = pane.getBoundingClientRect();

    if (bounds.bottom < viewport.top || bounds.top > viewport.bottom) {
        closeInspector();

        return;
    }

    const gap = 10;

    inspector.style.removeProperty('max-height');
    const width = inspector.offsetWidth;
    const right = bounds.right + gap;
    const left = bounds.left - gap - width;

    if (right + width <= innerWidth - gap || left >= gap) {
        inspector.style.left = `${right + width <= innerWidth - gap ? right : left}px`;
        inspector.style.top = `${Math.max(gap, Math.min(bounds.top, innerHeight - inspector.offsetHeight - gap))}px`;

        return;
    }

    const above = bounds.top - gap * 2;
    const below = innerHeight - bounds.bottom - gap * 2;
    const placeBelow = below >= inspector.offsetHeight || below >= above;
    const available = placeBelow ? below : above;

    inspector.style.maxHeight = `${Math.max(0, Math.min(innerHeight * 0.75, available))}px`;
    inspector.style.left = `${Math.max(gap, Math.min(bounds.left, innerWidth - width - gap))}px`;
    inspector.style.top = `${placeBelow ? bounds.bottom + gap : bounds.top - gap - inspector.offsetHeight}px`;
}

/**
 * Show an exact variant in the floating inspector.
 *
 * @param {HTMLElement} target - Focusable name that owns the tooltip.
 * @param {object} item - Catalog item or crafted variant being inspected.
 * @param {object} info - Mined item properties and skill metadata.
 * @param {string} variant - Readable item variant qualifier.
 * @param {HTMLElement[]} areas - Name and icon elements used to position the tooltip.
 * @param {string} edition - Edition of the inspected item variant.
 */
function showInspector(target, item, info, variant, areas, edition) {
    clearTimeout(dismissTimer);

    if (inspected === target) {
        return;
    }

    closeInspector();
    inspected = target;
    inspectedBounds = areas;
    inspected.setAttribute('aria-describedby', inspector.id);
    const heading = node('header', null, 'inspect-heading');
    const title = node('div');

    title.append(node('strong', item.name), node('span', info.type + (variant ? ` · ${variant}` : ''), 'inspect-type'));
    heading.append(art(item.sprite, true), title);
    const properties = node('item-properties');

    properties.render(info, edition);
    inspector.replaceChildren(heading, properties);

    inspector.hidden = false;
    inspector.scrollTop = 0;
    moveInspector();
}

/**
 * Bind item inspection to the name, icon, and keyboard focus.
 *
 * @param {HTMLElement} target - Name or control that owns the tooltip.
 * @param {object} item - Catalog item or crafted variant being inspected.
 * @param {string} edition - Game edition, or an empty string when both are active.
 * @param {object} [options] - Optional icon and variant display settings.
 * @param {HTMLElement} [options.icon] - Item icon to use as a second hover target.
 * @param {HTMLElement} [options.label] - Limit hover and placement to this part of the target.
 * @param {string} [options.variant] - Readable variant label.
 */
function inspectable(target, item, edition, options = {}) {
    const { icon, label = target, variant = '' } = options;
    const info = itemInfo[edition]?.[item.id];

    if (!info) {
        return;
    }

    const areas = icon ? [label, icon] : [label];

    /**
     * Open the tooltip for this exact item variant.
     */
    const show = () => {
        showInspector(target, item, info, variant, areas, edition);
    };

    /**
     * Allow time to move from the item to the tooltip before dismissing it.
     */
    const hideSoon = () => {
        clearTimeout(dismissTimer);

        if (inspected === target && !pinned) {
            dismissTimer = setTimeout(closeInspector, 180);
        }
    };

    for (const area of areas) {
        area.addEventListener('pointerenter', (event) => {
            const keyboardInspection = inspected === document.activeElement && inspected?.matches(':focus-visible');

            if (event.pointerType === 'mouse' && ((!pinned && !keyboardInspection) || inspected === target)) {
                show();
            }
        });
        area.addEventListener('pointerleave', () => {
            if (document.activeElement !== target) {
                hideSoon();
            }
        });
    }

    target.addEventListener('focus', (event) => {
        if (event.target.matches(':focus-visible')) {
            show();
        }
    });
    target.addEventListener('blur', hideSoon);

    if (target instanceof HTMLButtonElement) {
        target.addEventListener('click', () => {
            if (inspected === target && pinned) {
                closeInspector();
            } else {
                show();
                pinned = true;
            }
        });
    }
}

inspector.addEventListener('pointerenter', () => clearTimeout(dismissTimer));
inspector.addEventListener('pointerleave', () => {
    if (!pinned && document.activeElement !== inspected) {
        closeInspector();
    }
});
document.addEventListener('pointerdown', (event) => {
    if (inspected && !inspected.contains(event.target) && !inspector.contains(event.target)) {
        closeInspector();
    }
});
document.addEventListener('focusin', (event) => {
    if (inspected && event.target !== inspected && !inspector.contains(event.target)) {
        closeInspector();
    }
});
document.addEventListener('keydown', (event) => {
    if (!inspected) {
        return;
    }

    if (event.key === 'Escape') {
        closeInspector();
    }

    if (event.target === inspected && ['PageUp', 'PageDown'].includes(event.key) && inspector.scrollHeight > inspector.clientHeight) {
        event.preventDefault();
        inspector.scrollBy(0, (event.key === 'PageDown' ? 1 : -1) * inspector.clientHeight * 0.75);
    }
});

for (const id of ['index-scroll', 'item-page-scroll']) {
    el(id).addEventListener('scroll', () => {
        if (inspected) {
            moveInspector();
        }
    }, { passive: true });
}

window.addEventListener('resize', () => {
    if (inspected) {
        moveInspector();
    }
});

export { closeInspector, inspectable };
