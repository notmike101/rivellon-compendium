import { activeCharacter } from '../characters.js';
import { estimateDamage, weaponLevelComponents } from '../damage.js';
import { attacks, damageRules, itemInfo } from '../data.js';
import { art, el, node } from '../dom.js';
import { weaponWithRunes } from './loadout.js';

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
 * Render a character's estimated range or the input needed to calculate it.
 *
 * @param {object|undefined} hit - Mined damage data.
 * @param {string} edition - Edition of this item variant.
 * @param {object} [attributes] - Attribute bonuses from the selected runes.
 * @param {object} [component] - Native component endpoints for the weapon.
 * @returns {HTMLElement|null} Damage estimate when a profile is active.
 */
function damageLine(hit, edition, attributes, component) {
    const character = activeCharacter();

    if (!hit || !character) {
        return null;
    }

    const stats = { ...character.stats };

    for (const [key, value] of Object.entries(attributes || {})) {
        stats[key] = (stats[key] ?? damageRules[edition].attributeBase) + value;
    }

    const range = estimateDamage(hit, stats, damageRules[edition], component);

    if (!range) {
        if (hit.armor) {
            return node('p', `Enter ${hit.armor.toLowerCase()} in your profile to estimate this hit.`, 'inspect-note');
        }

        return hit.mode === 'weaponSkill' ? node('p', 'Enter equipped weapon damage in your profile to estimate this hit.', 'inspect-note') : null;
    }

    const amounts = range.low === range.high ? `${range.low}` : `${range.low}–${range.high}`;
    const text = `${amounts}${range.element ? ` ${range.element.toLowerCase()}` : ''} damage per hit`;
    const qualifiers = {
        weapon: `item level ${range.level}`, weaponSkill: 'from equipped weapon range',
        spell: `level ${range.level}`, armor: `from ${hit.armor?.toLowerCase()}`,
    };
    const elevation = range.elevation === 1 ? '' : ` · ${character.stats.Position} ground`;
    const block = node('div');
    const line = node('p', `Estimated ${text} · ${qualifiers[hit.mode]}${elevation}`, 'inspect-damage damage-estimate');

    line.dataset.damage = range.element.toLowerCase();
    line.title = `For ${character.name}. Before target armour and resistances. Excludes secondary effects and additional damage types.`;
    block.append(line);

    if (range.chance > 0) {
        const critical = range.criticalLow === range.criticalHigh ? `${range.criticalLow}` : `${range.criticalLow}–${range.criticalHigh}`;

        block.append(node('p', `Estimated critical hit ${critical} · ${range.chance}% critical chance`, 'inspect-note'));
    }

    return block;
}

/**
 * Describe a tick using the game's own coefficient and trigger.
 *
 * @param {object} effect - Damage status from the game files.
 * @returns {string} Secondary damage rule.
 */
function secondaryText(effect) {
    const trigger = { OnTurn: 'per turn', OnMove: 'on movement', OnApply: 'on application' };
    const duration = effect.turns ? ` · ${effect.turns} ${effect.turns === 1 ? 'turn' : 'turns'}` : '';
    const chance = effect.chance === 100 ? '' : ` · ${effect.chance}% application chance`;
    const spread = Number.isInteger(effect.spread) ? ` · ${effect.spread}% spread in game data` : '';

    return `${effect.name} · ${effect.multiplier}% base ${effect.element.toLowerCase()} damage ${trigger[effect.event] || 'when triggered'}${duration}${chance}${spread}`;
}

/**
 * Render a summon or an infusion's individual actions.
 *
 * @param {HTMLElement} panel - Container for the source skill.
 * @param {string} title - Name of the summon or group.
 * @param {object[]} moves - Attack and utility records for this summon.
 */
function appendMoves(panel, title, moves) {
    const section = node('section', null, 'inspect-combat-effects');
    const list = node('ul');

    for (const move of moves) {
        const item = node('li');
        const scaling = move.weapon ? 'summon weapon damage' : 'base damage';
        const factor = move.multiplier ? ` · ${move.multiplier}% ${scaling}` : '';
        const element = move.element ? ` · ${move.element}` : '';

        item.append(node('strong', `${move.name}${factor}${element}`));

        if (move.description) {
            item.append(node('p', move.description));
        }

        for (const effect of move.secondary) {
            item.append(node('p', secondaryText(effect)));
        }

        list.append(item);
    }

    section.append(node('h5', title), list);
    panel.append(section);
}

/**
 * Render the game's damage coefficients and effects separately from the estimate.
 *
 * @param {HTMLElement} panel - Skill panel.
 * @param {object} skill - Mined skill metadata.
 * @param {string} edition - Edition for resolving summon templates.
 */
function appendCombatEffects(panel, skill, edition) {
    const lines = [];

    if (skill.coefficient) {
        const basis = skill.coefficient.basis || skill.hit?.armor?.toLowerCase()
            || (skill.hit?.mode === 'weaponSkill' ? 'weapon damage' : 'base damage');

        lines.push(`Damage coefficient · ${skill.coefficient.percent}% of ${basis}`);
    }

    if (skill.projectiles) {
        lines.push(`${skill.projectiles} projectiles · hits depend on which projectiles connect`);
    }

    for (const surface of skill.surfaces || []) {
        lines.push(`Creates ${surface.name.toLowerCase()} surface · ${surface.radius} m radius${surface.turns ? ` · ${surface.turns} turns` : ''}`);
    }

    lines.push(...(skill.secondary || []).map(secondaryText));

    if (lines.length) {
        const section = node('section', null, 'inspect-combat-effects');
        const list = node('ul');

        list.append(...lines.map((line) => node('li', line)));
        section.append(node('h5', 'Damage and effects'), list);
        panel.append(section);
    }

    for (const id of skill.summonTemplates || []) {
        const summon = attacks[edition]?.summons[id];

        if (summon) {
            appendMoves(panel, `${summon.name} attacks and abilities`, summon.attacks);
        }
    }

    if (skill.grantsAttacks?.length) {
        appendMoves(panel, 'Attacks granted by this infusion', skill.grantsAttacks);
    }
}

/**
 * Render properties and skills for a specific item variant.
 *
 * @param {HTMLElement} container - Container for the properties.
 * @param {object} info - Mined item properties and skill metadata.
 * @param {string} [edition] - Edition of this item variant.
 * @param {object[]} [runes] - Selected rune effects for this configured item.
 */
function appendProperties(container, info, edition, runes = []) {
    const attributes = {};

    for (const rune of runes) {
        for (const [key, value] of Object.entries(rune.attributes)) {
            attributes[key] = (attributes[key] ?? 0) + value;
        }
    }

    if (info.damage || info.scales) {
        const section = node('section', null, 'inspect-section');

        const stats = activeCharacter()?.stats;
        const level = stats?.['Weapon item level'] ?? stats?.Level;
        const weapon = info.weaponProfile;
        const components = weaponLevelComponents(weapon && weaponWithRunes(weapon, runes), level, damageRules[edition]);
        const estimates = info.hit && components.length
            ? components.map((component) => damageLine({ ...info.hit, element: component.element || info.hit.element }, edition, attributes, component))
            : [damageLine(info.hit, edition, attributes)];

        if (components.length) {
            const list = node('ul', null, 'weapon-level-ranges');

            for (const { low, high, element } of components) {
                list.append(node('li', `${low}–${high} ${element?.toLowerCase() || 'weapon'} damage`));
            }

            section.append(node('h4', `Level ${Math.max(level, weapon.minimum)} weapon damage before character bonuses`), list);
        }

        if (estimates.some(Boolean)) {
            section.append(...estimates.filter(Boolean));
        } else if (info.damage) {
            const damage = node('p', `${info.damage} damage`, 'inspect-damage');

            damage.dataset.damage = info.damage.toLowerCase();
            section.append(damage);
        }

        if (info.scales) {
            section.append(node('p', info.scales, 'inspect-note'));
        }

        container.append(section);
    }

    const groups = { ...info.groups };

    if (runes.length) {
        groups['Socketed rune effects'] = runes.flatMap((rune) => rune.effects);
    }

    for (const [label, values] of Object.entries(groups)) {
        const group = node('section', null, 'inspect-section');
        const list = node('ul');

        for (const value of values) {
            list.append(node('li', value));
        }

        group.append(node('h4', label), list);
        container.append(group);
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
            const estimate = damageLine(skill.hit, edition, skill.hit?.mode === 'weaponSkill' ? {} : attributes);

            if (estimate) {
                panel.append(estimate);
            }

            if (skill.itemAP !== null && skill.itemAP !== undefined) {
                panel.append(node('p', `${skill.itemAP} AP to use this item`, 'inspect-item-cost'));
            }

            if (info.type === 'Scroll' || skill.kind !== 'Casts skill') {
                appendSpellCosts(panel, skill);
            }

            const body = node('div', null, 'inspect-spell-body');
            const prose = node('div', null, 'inspect-prose');

            if (skill.description) {
                prose.append(node('p', skill.description, 'inspect-skill-description'));
            }

            for (const [cls, values] of [['inspect-effects', skill.effects], ['inspect-facts', skill.facts]]) {
                if (!values?.length) {
                    continue;
                }

                const list = node('ul', null, cls);

                for (const value of values) {
                    list.append(node('li', value));
                }

                (cls === 'inspect-effects' ? prose : body).append(list);
            }

            if (prose.childElementCount) {
                body.prepend(prose);
            }

            if (body.childElementCount) {
                panel.append(body);
            }

            appendCombatEffects(panel, skill, edition);

            section.append(panel);
        }

        container.prepend(section);
    }

    if (info.description) {
        container.append(node('p', info.description, 'inspect-description'));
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

        container.append(footer);
    }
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
    inspector.replaceChildren();
    appendProperties(inspector, info, edition);
    inspector.prepend(heading);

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

export { appendProperties, closeInspector, inspectable };
