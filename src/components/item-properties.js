import { activeCharacter } from '../characters.js';
import { estimateDamage, weaponLevelComponents } from '../damage.js';
import { attacks, damageRules } from '../data.js';
import { node } from '../dom.js';
import { weaponWithRunes } from '../view/loadout.js';
import { art } from './item-icon.js';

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

/** Game stats shared by the dossier, tooltip and combat reference. */
class ItemProperties extends HTMLElement {
    /**
     * Render properties and skills for a specific item variant.
     *
     * @param {object} info - Mined item properties and skill metadata.
     * @param {string} [edition] - Edition of this item variant.
     * @param {object[]} [runes] - Selected rune effects for this configured item.
     */
    render(info, edition, runes = []) {
        this.replaceChildren();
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

            this.append(section);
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
            this.append(group);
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

            this.prepend(section);
        }

        if (info.description) {
            this.append(node('p', info.description, 'inspect-description'));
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

            this.append(footer);
        }
    }
}

customElements.define('item-properties', ItemProperties);
