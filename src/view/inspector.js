import { itemInfo } from '../data.js';
import { art, el, node } from '../dom.js';

const inspector = el('item-inspector');
let inspected = null;
let inspectedIcon = null;
let pinned = false;
let dismissTimer;

/**
 * Dismiss the item tooltip and clear its focus association.
 */
function closeInspector() {
    clearTimeout(dismissTimer);
    inspected?.removeAttribute('aria-describedby');
    inspected = null;
    inspectedIcon = null;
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

    const name = inspected.getBoundingClientRect();
    const icon = inspectedIcon?.getBoundingClientRect() || name;
    const bounds = {
        left: Math.min(name.left, icon.left), right: Math.max(name.right, icon.right),
        top: Math.min(name.top, icon.top), bottom: Math.max(name.bottom, icon.bottom),
    };
    const pane = el('index-scroll').getBoundingClientRect();

    if (bounds.bottom < pane.top || bounds.top > pane.bottom) {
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
 * Show the underlying spell's casting costs beside the item's use cost.
 *
 * @param {HTMLElement} panel - Spell details container.
 * @param {object} skill - Spell metadata from the installed game.
 */
function appendSpellCosts(panel, skill) {
    const costs = node('ul', null, 'inspect-costs');

    for (const [field, label] of [['ap', 'AP'], ['source', 'Source'], ['memory', 'memory slots'], ['cooldown', 'turn cooldown']]) {
        const amount = skill[field];

        if (amount === null || amount === undefined || (amount <= 0 && field !== 'source' && field !== 'ap')) {
            continue;
        }

        const value = node('li', `${amount} ${field === 'memory' && amount === 1 ? 'memory slot' : label}`);

        value.dataset.cost = field;
        costs.append(value);
    }

    if (!costs.childElementCount) {
        return;
    }

    if (skill.kind === 'Casts skill') {
        panel.append(node('p', 'Learned spell', 'inspect-type'));
    }

    panel.append(costs);
}

/**
 * Render the selected item variant's properties and skills in the tooltip.
 *
 * @param {HTMLElement} target - Focusable name that owns the tooltip.
 * @param {object} item - Catalog item or crafted variant being inspected.
 * @param {object} info - Mined item properties and skill metadata.
 * @param {string} variant - Readable item variant qualifier.
 * @param {boolean} differentVariants - Whether the same heading covers distinct item variants.
 * @param {HTMLElement|undefined} icon - Optional item icon that also opens the tooltip.
 */
function showInspector(target, item, info, variant, differentVariants, icon) {
    clearTimeout(dismissTimer);

    if (inspected === target) {
        return;
    }

    closeInspector();
    inspected = target;
    inspectedIcon = icon;
    inspected.setAttribute('aria-describedby', inspector.id);
    const heading = node('header', null, 'inspect-heading');
    const title = node('div');

    title.append(node('strong', item.name), node('span', info.type + (variant ? ` · ${variant}` : ''), 'inspect-type'));
    heading.append(art(item.sprite, true), title);
    inspector.replaceChildren(heading);

    if (info.damage || info.scales) {
        const section = node('section', null, 'inspect-section');

        if (info.damage) {
            const damage = node('p', `${info.damage} damage`, 'inspect-damage');

            damage.dataset.damage = info.damage.toLowerCase();
            section.append(damage);
        }

        if (info.scales) {
            section.append(node('p', info.scales, 'inspect-note'));
        }

        inspector.append(section);
    }

    for (const [label, values] of Object.entries(info.groups || {})) {
        const group = node('section', null, 'inspect-section');
        const list = node('ul');

        for (const value of values) {
            list.append(node('li', value));
        }

        group.append(node('h4', label), list);
        inspector.append(group);
    }

    if (info.skills?.length) {
        const section = node('section', null, 'inspect-spells');

        for (const skill of info.skills) {
            const panel = node('div', null, 'inspect-spell');
            const skillRow = node('div', null, 'inspect-skill');
            const text = node('div');

            text.append(node('span', [skill.kind, skill.school].filter(Boolean).join(' · '), 'inspect-type'), node('h4', skill.name));

            if (skill.sprite) {
                skillRow.append(art(skill.sprite, true));
            }

            skillRow.append(text);
            panel.append(skillRow);

            if (skill.itemAP !== null && skill.itemAP !== undefined) {
                panel.append(node('p', `${skill.itemAP} AP to use this item`, 'inspect-item-cost'));
            }

            if (info.type === 'Scroll' || skill.kind !== 'Casts skill') {
                appendSpellCosts(panel, skill);
            }

            if (skill.description) {
                panel.append(node('p', skill.description, 'inspect-skill-description'));
            }

            for (const [cls, values] of [['inspect-effects', skill.effects], ['inspect-facts', skill.facts]]) {
                if (!values?.length) {
                    continue;
                }

                const list = node('ul', null, cls);

                for (const value of values) {
                    list.append(node('li', value));
                }

                panel.append(list);
            }

            section.append(panel);
        }

        heading.after(section);
    }

    if (info.description) {
        inspector.append(node('p', info.description, 'inspect-description'));
    }

    if (info.rarity || info.weight || info.value) {
        const footer = node('footer', null, 'inspect-footer');

        if (info.rarity) {
            footer.append(node('span', info.rarity));
        }

        if (info.weight) {
            footer.append(node('span', `Weight ${info.weight}`));
        }

        if (info.value) {
            footer.append(node('span', `Base value ${info.value}`));
        }

        inspector.append(footer);
    }

    if (differentVariants) {
        inspector.append(node('p', 'Inspect a recipe result or an item variant for its exact properties.', 'inspect-note inspect-variant-note'));
    }

    inspector.hidden = false;
    inspector.scrollTop = 0;
    moveInspector();
}

/**
 * Bind item inspection to the name, icon, keyboard focus, and taps.
 *
 * @param {HTMLElement} target - Focusable name that owns the tooltip.
 * @param {object} item - Catalog item or crafted variant being inspected.
 * @param {string} edition - Game edition, or an empty string when both are active.
 * @param {object} [options] - Optional icon and variant display settings.
 * @param {HTMLElement} [options.icon] - Item icon to use as a second hover target.
 * @param {string} [options.variant] - Readable variant label.
 * @param {boolean} [options.differentVariants] - Whether distinct variants share the same name.
 */
function inspectable(target, item, edition, options = {}) {
    const { icon, variant = '', differentVariants = false } = options;
    const info = itemInfo[edition]?.[item.id];

    if (!info) {
        return;
    }

    /**
     * Open the tooltip for this exact item variant.
     */
    const show = () => {
        showInspector(target, item, info, variant, differentVariants, icon);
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

    for (const area of icon ? [target, icon] : [target]) {
        area.addEventListener('pointerenter', (event) => {
            if (event.pointerType === 'mouse' && (!pinned || inspected === target)) {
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
    target.addEventListener('click', () => {
        if (inspected === target && pinned) {
            closeInspector();
        } else {
            show();
            pinned = true;
        }
    });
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
el('index-scroll').addEventListener('scroll', () => {
    if (inspected) {
        moveInspector();
    }
}, { passive: true });
window.addEventListener('resize', () => {
    if (inspected) {
        moveInspector();
    }
});

export { closeInspector, inspectable };
