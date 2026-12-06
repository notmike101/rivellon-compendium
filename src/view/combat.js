import { activeCharacter } from '../characters.js';
import {
    damageBoostEndpoint, elementalAbility, levelDamage, offhandEndpoint, recurringWeaponTick, skillPacketRange,
    weaponComponentRange, weaponLevelComponents, weaponSkillEndpoint,
} from '../damage.js';
import { attacks, catalog, damageRules, itemInfo } from '../data.js';
import { collator, el, node } from '../dom.js';
import { appendProperties } from './inspector.js';
import { savedWeaponRunes, weaponWithRunes } from './loadout.js';
import { initScenario } from './scenario.js';

/**
 * Wire the combat index to the edition and active character.
 *
 * @param {HTMLSelectElement} edition - Edition selector.
 */
function initCombat(edition) {
    const dialog = el('combat-dialog');
    const search = el('combat-search');
    const select = el('combat-attack');
    const result = el('combat-properties');
    const panel = el('native-roll');
    const base = el('roll-base');
    const attribute = el('roll-attribute');
    const first = el('roll-first');
    const second = el('roll-second');
    const boost = el('roll-boost');
    const element = el('roll-element');
    const output = el('roll-result');
    const weaponPanel = el('weapon-roll');
    const weaponLow = el('weapon-roll-low');
    const weaponHigh = el('weapon-roll-high');
    const weaponBonus = el('weapon-roll-bonus');
    const component = el('weapon-roll-component');
    const weaponBoost = el('weapon-roll-boost');
    const weaponPercent = el('weapon-roll-percent');
    const weaponOutput = el('weapon-roll-result');
    const levelControls = el('weapon-level-controls');
    const weaponLevel = el('weapon-roll-level');
    const weaponType = el('weapon-roll-type');
    const levelSource = el('weapon-level-source');
    const rollControls = el('weapon-item-rolls');
    const baseRoll = el('weapon-base-bonus');
    const typeRoll = el('weapon-type-bonus');
    const scenario = initScenario(() => {
        if (packet) {
            drawPacket();
        } else {
            drawWeapon();
        }
    });
    let source;
    let matches = [];
    let packet;
    let weapon;
    let damageType;
    let rolls = [];

    /** Populate the resolved endpoints for the selected damage type and effective level. */
    function fillWeapon() {
        if (!weapon?.profile) {
            return;
        }

        const level = weaponLevel.valueAsNumber;
        const selected = weaponType.value;
        const boosts = [...weapon.profile.boosts, ...[baseRoll, typeRoll].map((select) => rolls[select.value]).filter(Boolean)];
        const entries = weaponLevelComponents({ ...weapon.profile, boosts }, level, damageRules[source]);

        weaponType.replaceChildren(...entries.map(({ element }) => new Option(element || 'Weapon damage', element || '')));

        if (entries.some(({ element }) => (element || '') === selected)) {
            weaponType.value = selected;
        }

        const entry = entries[weaponType.selectedIndex];

        weapon.components = entries;
        weaponLow.value = entry?.low ?? '';
        weaponHigh.value = entry?.high ?? '';
        component.open = false;
        levelSource.textContent = entry
            ? `Filled from the installed game’s stat record and selected item rolls at level ${Math.max(level, weapon.profile.minimum)}, before character bonuses.`
            : 'Enter the effective weapon, summon, or status level to fill the damage endpoints.';
        drawWeapon();
    }

    /** Filter the game's direct damage rolls by the selected weapon and level. */
    function fillRolls() {
        const { kind, hands, profile } = weapon ?? {};
        const rules = damageRules[source];
        const level = Math.max(weaponLevel.valueAsNumber, profile?.minimum ?? 0);

        rolls = rules.weaponRolls;
        const available = rolls.flatMap((roll, index) =>
            (weapon?.item && level >= roll.level && (!roll.kind || roll.kind === kind) && (!roll.hands || roll.hands === hands))
                ? [[roll, index]]
                : []);

        rollControls.hidden = available.length === 0;
        el('weapon-item-roll-help').hidden = rollControls.hidden;

        for (const select of [baseRoll, typeRoll]) {
            const selected = select.value;
            const labels = new Map();

            for (const [roll, index] of available) {
                if (select === baseRoll ? roll.boost : roll.percent) {
                    const label = roll.boost
                        ? `+${roll.boost}% weapon damage`
                        : `+${roll.percent}% base damage as ${roll.element}`;

                    labels.set(label, index);
                }
            }

            select.replaceChildren(new Option('None', ''), ...[...labels].map(([label, index]) => new Option(label, index)));
            select.value = [...labels.values()].some((index) => String(index) === selected) ? selected : '';
        }
    }

    /** Use a single damage component to evaluate the verified weapon or status step. */
    function drawWeapon() {
        const controls = [weaponLow, weaponHigh];

        if (weapon?.effect) {
            controls.push(weaponBonus);
        }

        if (component.open) {
            controls.push(weaponBoost, weaponPercent);
        }

        if (!weapon || controls.some((input) => !input.value || !input.checkValidity()) || weaponLow.valueAsNumber > weaponHigh.valueAsNumber) {
            weaponOutput.textContent = 'Enter the minimum and maximum for one damage type.';

            if (!packet && weapon) {
                scenario.show(Number.NaN, Number.NaN, weaponType.value || damageType, damageRules[source], Boolean(weapon.effect));
            }

            return;
        }

        const low = weaponLow.valueAsNumber;
        const high = weaponHigh.valueAsNumber;
        const range = component.open ? weaponComponentRange(low, high, weaponBoost.valueAsNumber, weaponPercent.valueAsNumber) : { low, high };
        const rules = damageRules[source].combatStatuses;
        const boost = weapon.effect ? 0 : scenario.boost(rules);
        let min = damageBoostEndpoint(range.low, boost);
        let max = damageBoostEndpoint(range.high, boost);

        if (weapon.effect) {
            const tick = recurringWeaponTick(range, weaponBonus.valueAsNumber);

            min = tick;
            max = tick;
            weaponOutput.textContent = `Verified tick · ${tick} damage before target defences`;
        } else if (weapon.percent) {
            min = weaponSkillEndpoint(min, weapon.percent);
            max = weaponSkillEndpoint(max, weapon.percent);
            weaponOutput.textContent = `Verified skill scaling · ${min}–${max} damage before later adjustments`;
        } else if (weapon.offhand) {
            const factor = damageRules[source].offhand;

            min = offhandEndpoint(min, factor);
            max = offhandEndpoint(max, factor);
            weaponOutput.textContent = `Off-hand component · ${min}–${max} damage`;
        } else {
            weaponOutput.textContent = `Verified component range · ${min}–${max} damage before later adjustments`;
        }

        if (!packet) {
            const extra = (weapon.components || []).filter(({ element }) => element !== weaponType.value);

            scenario.preset(weapon.effect
                ? []
                : extra.map(({ element, low, high }) => {
                        const endpoints = [low, high].map((value) => damageBoostEndpoint(value, boost));

                        return {
                            type: element,
                            low: weapon.percent ? weaponSkillEndpoint(endpoints[0], weapon.percent) : endpoints[0],
                            high: weapon.percent ? weaponSkillEndpoint(endpoints[1], weapon.percent) : endpoints[1],
                        };
                    }));
            scenario.show(min, max, weaponType.value || damageType, damageRules[source], Boolean(weapon.effect));
        }
    }

    /** Show the inclusive range for the selected attack and supplied inputs. */
    function drawPacket() {
        if (!packet || [base, attribute, first, second, boost, element].some((input) => !input.value || !input.checkValidity())) {
            output.textContent = 'Enter the damage source and modifiers to calculate the roll.';

            if (packet) {
                scenario.show(Number.NaN, Number.NaN, damageType, damageRules[source]);
            }

            return;
        }

        const rules = damageRules[source].combatStatuses;
        const { low, high } = skillPacketRange(base.valueAsNumber, packet.percent, packet.spread, attribute.valueAsNumber / 100,
            first.valueAsNumber, second.valueAsNumber, boost.valueAsNumber + scenario.boost(rules), element.valueAsNumber);

        output.textContent = `Verified roll range · ${low}–${high} damage with these inputs`;
        scenario.show(low, high, damageType, damageRules[source]);
    }

    /** Show the selected attack and its available damage data. */
    function draw() {
        const skill = matches[select.selectedIndex];
        const coeff = skill?.move ? { percent: skill.move.multiplier, spread: skill.move.spread } : skill?.coefficient;
        const rules = damageRules[source];
        const stats = activeCharacter()?.stats;

        packet = coeff?.percent > 0 && Number.isInteger(coeff.spread) && !skill?.move?.weapon ? coeff : undefined;
        panel.hidden = !packet;
        const sourceDamage = skill?.hit?.armor ? stats?.[skill.hit.armor] : undefined;
        const levelBase = skill?.hit?.mode === 'spell' && !skill.damageSource && stats ? Math.round(levelDamage(stats.Level, rules)) : undefined;
        const relevantAttribute = skill?.hit?.attribute;

        base.value = sourceDamage ?? levelBase ?? '';
        attribute.value = relevantAttribute && stats
            ? Math.round(100 * (1 + ((stats[relevantAttribute] ?? rules.attributeBase)
                - rules.attributeBase) * rules.attributeBoost))
            : 100;
        first.value = 100;
        second.value = 100;
        boost.value = 0;
        damageType = skill?.effect?.element || skill?.move?.element || coeff?.element;

        element.value = skill?.move ? 0 : (stats?.[elementalAbility[damageType]] ?? 0) * (rules.elementBoost[damageType] ?? 0);

        const weaponSkill = skill?.move?.weapon || skill?.hit?.mode === 'weaponSkill';

        const runes = skill?.weaponItem ? savedWeaponRunes(skill.weaponItem) : [];
        const profile = skill?.weaponItem
            ? weaponWithRunes(skill.weaponProfile, runes)
            : skill?.effect?.weaponProfile || skill?.weaponProfile || skill?.move?.weaponProfile;

        weapon = skill?.effect || skill?.basic || weaponSkill || skill?.move?.basic || profile
            ? {
                    effect: skill?.effect, percent: weaponSkill ? coeff?.percent : undefined, offhand: skill?.basic === 'offhand',
                    profile, item: skill?.weaponItem, kind: skill?.weaponKind, hands: skill?.weaponHands,
                }
            : undefined;
        const hitMode = packet ? 'spell' : 'weapon';

        scenario.setup(Boolean(packet || weapon), weapon?.effect ? 'fixed' : hitMode, Boolean(stats?.['Savage Sortilege']),
            skill?.id === 'Target_Flurry' ? rules.onslaughtHits : (rules.strikeCounts[skill?.id] ?? 1),
            skill?.id === 'MultiStrike_BlinkStrike');
        drawPacket();
        weaponPanel.hidden = !weapon;
        component.open = false;
        weaponLow.value = skill?.basic === 'main' || skill?.hit?.mode === 'weaponSkill' ? (stats?.['Attack minimum'] ?? '') : '';
        weaponHigh.value = skill?.basic === 'main' || skill?.hit?.mode === 'weaponSkill' ? (stats?.['Attack maximum'] ?? '') : '';
        weaponBoost.value = 0;
        weaponPercent.value = weapon?.effect?.multiplier ?? 0;
        const statusType = skill?.effect?.element;

        weaponBonus.value = (stats?.[elementalAbility[statusType]] ?? 0) * (rules.elementBoost[statusType] ?? 0);
        levelControls.hidden = !profile;
        levelSource.hidden = !profile;
        weaponLevel.value = (skill?.weaponItem ? stats?.['Weapon item level'] : undefined) ?? stats?.Level ?? '';
        weaponType.replaceChildren();
        baseRoll.value = '';
        typeRoll.value = '';
        fillRolls();
        el('weapon-roll-bonus-label').hidden = !weapon?.effect;
        el('weapon-roll-help').textContent = weapon?.effect
            ? 'Enter the resolved status damage endpoints. The game uses their midpoint for each tick. For base endpoints, expand the component settings to apply the status coefficient.'
            : 'Enter effective endpoints for one damage type. For a summon, use the summon’s weapon range.';

        if (weapon?.offhand) {
            el('weapon-roll-help').textContent = 'Enter the endpoints for one damage type before the off-hand penalty.';
        }

        fillWeapon();
        drawWeapon();

        result.replaceChildren();

        if (!skill) {
            result.append(node('p', 'No matching attacks.'));
        } else if (skill.move) {
            const { multiplier, weapon, description, secondary } = skill.move;
            const coefficient = multiplier ? { percent: multiplier, basis: weapon ? 'summon weapon damage' : 'base damage' } : undefined;

            appendProperties(result, { skills: [{ name: skill.name, description, secondary, coefficient }] }, source);
        } else if (skill.effect) {
            appendProperties(result, { skills: [{ name: skill.name, secondary: [skill.effect] }] }, source);
        } else if (skill.weaponItem) {
            appendProperties(result, itemInfo[source][skill.weaponItem.id], source, runes);
        } else if (skill.mechanic) {
            result.append(node('p', skill.mechanic, 'inspect-description'));
        } else if (skill.basic === 'offhand') {
            result.append(node('p', `Off-hand damage factor · ${damageRules[source].offhand * 100}% of the off-hand weapon’s damage.`, 'inspect-description'));
        } else if (skill.basic) {
            const min = stats?.['Attack minimum'];
            const max = stats?.['Attack maximum'];

            result.append(node('p', min === undefined || max === undefined
                ? 'Enter your equipped weapon’s basic attack range in Character profiles.'
                : `Character sheet range · ${min}–${max} damage`, 'inspect-description'));
        } else {
            appendProperties(result, { skills: [skill] }, source);
        }
    }

    /** Filter skill names and their combat schools. */
    function filter() {
        const term = search.value.trim().toLowerCase();
        const rules = damageRules[source];
        const moves = Object.values(attacks[source].summons).flatMap((summon) => {
            const basic = summon.attacks.find((move) => move.basic);

            return summon.attacks.map((move) => ({
                name: `${summon.name} · ${move.name}`, move, weaponProfile: move.weapon ? basic?.weaponProfile : undefined,
            }));
        });
        const weapons = new Map();

        if (term) {
            for (const item of catalog) {
                const info = item.edition === source && itemInfo[source][item.id];

                if (info?.weaponProfile && item.name.toLowerCase().includes(term) && !weapons.has(item.name)) {
                    const { weaponProfile, weaponKind, weaponHands } = info;

                    weapons.set(item.name, { name: `${item.name} · basic attack`, weaponItem: item, weaponProfile, weaponKind, weaponHands });
                }
            }
        }

        const infusions = attacks[source].skills.flatMap((skill) =>
            (skill.grantsAttacks || []).map((move) => ({ name: `${skill.name} · ${move.name}`, move })));
        const effects = new Map();

        for (const skill of attacks[source].skills) {
            for (const effect of skill.secondary || []) {
                if (effect.event === 'OnTurn' && !effects.has(effect.name)) {
                    effects.set(effect.name, { name: `${effect.name} · recurring damage`, effect: { ...effect, turns: 0, chance: 100 } });
                }
            }
        }

        const options = [
            { name: 'Basic attack', basic: 'main' }, { name: 'Dual-wield off-hand attack', basic: 'offhand' },
            { name: 'Telekinesis · thrown objects', mechanic: `Game rule · ${rules.throwWeight} damage per unit of thrown weight before combat modifiers.` },
            { name: 'Unstable · death explosion', mechanic: `Game rule · ${rules.unstable}% vitality damage coefficient before combat modifiers.` },
            { name: 'Shackles of Pain · reflected damage', mechanic: `Game rule · ${rules.shackles * 100}% damage transfer coefficient.` },
            ...attacks[source].skills, ...moves, ...infusions, ...effects.values(),
            ...[...weapons.values()].sort((a, b) => collator.compare(a.name, b.name)),
        ];

        matches = options.filter(({ name, school }) => `${name} ${school || ''}`.toLowerCase().includes(term));
        select.replaceChildren(...matches.map((skill, i) => new Option(skill.name, i)));
        select.selectedIndex = 0;
        draw();
    }

    el('combat-reference').addEventListener('click', () => {
        source = edition.value || 'Definitive Edition';

        if (attacks[source]) {
            filter();
            dialog.showModal();
            search.focus();
        }
    });
    el('close-combat').addEventListener('click', () => dialog.close());
    search.addEventListener('input', filter);
    select.addEventListener('change', draw);
    panel.addEventListener('input', drawPacket);
    weaponPanel.addEventListener('input', drawWeapon);
    weaponLevel.addEventListener('input', () => {
        fillRolls();
        fillWeapon();
    });
    weaponType.addEventListener('change', fillWeapon);
    rollControls.addEventListener('change', fillWeapon);

    for (const endpoint of [weaponLow, weaponHigh]) {
        endpoint.addEventListener('input', () => {
            levelSource.textContent = 'Using manually entered endpoints for this check.';
        });
    }

    component.addEventListener('toggle', drawWeapon);
}

export { initCombat };
