import { el, node } from '../dom.js';
import { blockChance, damageTypes, hitChance, spellCriticalChance } from '../hit.js';

/**
 * Read scenario hit controls and resolve the supplied rolls.
 *
 * @returns {object} Attack defaults, roll resolution, and result output.
 */
function initHit() {
    const panel = el('combat-hit');
    const mode = el('combat-hit-mode');
    const accuracy = el('combat-accuracy');
    const dodge = el('combat-dodge');
    const adjustment = el('combat-hit-adjust');
    const hitRoll = el('combat-hit-roll');
    const duck = el('combat-duck');
    const blocking = el('combat-blocking');
    const blockRoll = el('combat-block-roll');
    const savage = el('combat-savage');
    const critical = el('combat-critical-chance');
    const multiplier = el('combat-critical-damage');
    const criticalRoll = el('combat-critical-roll');
    const guaranteed = el('combat-force-critical');
    const context = el('combat-hit-bonus');
    const output = el('combat-hit-result');

    return {
        /**
         * Set the hit mode for a newly selected attack.
         *
         * @param {string} initial - Default hit mode.
         * @param {boolean} hasSavage - Whether the active profile has Savage Sortilege.
         */
        setup(initial, hasSavage) {
            mode.value = initial;
            panel.hidden = initial === 'fixed';
            savage.checked = hasSavage;
        },
        /**
         * Calculate hit and critical thresholds and evaluate any entered rolls.
         *
         * @param {number} savagePercent - Edition-specific Savage Sortilege scaling.
         * @param {boolean} separate - Whether rolls are entered separately for each strike.
         * @param {boolean} direct - Whether this event skips attack rolls.
         * @returns {object|undefined} Thresholds and optional rolls.
         */
        read(savagePercent, separate, direct) {
            panel.hidden = direct;
            const weapon = !direct && mode.value === 'weapon';
            const spell = !direct && mode.value === 'spell';
            const canRollCritical = weapon || (spell && savage.checked);
            const canCritical = canRollCritical || (spell && guaranteed.checked);
            const optional = [hitRoll, blockRoll, criticalRoll];
            const controls = [...(weapon || spell ? [context] : []), ...(weapon ? [accuracy, dodge, adjustment, blocking] : []),
                ...(canCritical ? [critical, multiplier] : []), ...(!separate ? optional.filter((input) => weapon || (input === criticalRoll && canCritical)) : [])];

            for (const label of panel.querySelectorAll('[data-weapon-hit]')) {
                label.hidden = !weapon;
            }

            for (const label of panel.querySelectorAll('[data-critical]')) {
                label.hidden = !weapon && !spell;
            }

            el('combat-savage-label').hidden = !spell;
            hitRoll.closest('label').hidden = !weapon || separate;
            blockRoll.closest('label').hidden = !weapon || separate;
            criticalRoll.closest('label').hidden = !canCritical || separate;

            if (controls.some((input) => !input.validity.valid || (!input.value && !optional.includes(input)))) {
                output.textContent = 'Enter valid accuracy and critical values.';

                return undefined;
            }

            const hit = weapon ? hitChance(accuracy.valueAsNumber, dodge.valueAsNumber, adjustment.valueAsNumber) : 100;
            const threshold = spell ? spellCriticalChance(critical.valueAsNumber, savagePercent) : critical.valueAsNumber;
            const rolledChance = canRollCritical ? threshold : 0;
            const chance = canCritical && guaranteed.checked ? 100 : rolledChance;

            return {
                hit, chance, weapon, duck: weapon && duck.checked, block: weapon ? blockChance(blocking.valueAsNumber) : 0,
                accuracy: accuracy.valueAsNumber, adjustment: adjustment.valueAsNumber,
                multiplier: canCritical ? multiplier.valueAsNumber : 100, bonus: weapon || spell ? context.valueAsNumber : 0,
                rolls: {
                    hit: weapon ? hitRoll.valueAsNumber : Number.NaN,
                    block: weapon ? blockRoll.valueAsNumber : Number.NaN,
                    critical: canCritical ? criticalRoll.valueAsNumber : Number.NaN,
                },
            };
        },
        output,
    };
}

/**
 * Create editable entries for the other components of the same attack.
 *
 * @param {function(): void} redraw - Recalculate the damage scenario.
 * @returns {object} Read, clear, or load component rows.
 */
function initMixed(redraw) {
    const container = el('combat-extra-components');
    const load = el('combat-load-components');
    let weaponComponents = [];

    /**
     * Append one damage component.
     *
     * @param {object} [initial] - Suggested weapon endpoints.
     * @returns {HTMLSelectElement} Damage type control for the new row.
     */
    function append(initial = { type: 'Physical', low: 0, high: 0 }) {
        const row = node('div', null, 'character-grid');
        const type = node('select');
        const min = node('input');
        const max = node('input');
        const resistance = node('input');
        const remove = node('button', 'Remove component');

        for (const element of damageTypes) {
            type.add(new Option(element));
        }

        type.value = initial.type;

        for (const [input, label] of [[type, 'Component type'], [min, 'Minimum damage'], [max, 'Maximum damage'], [resistance, 'Component resistance (%)']]) {
            input.setAttribute('aria-label', label);

            if (input !== type) {
                input.type = 'number';
                input.min = input === resistance ? '-1000' : '0';
                input.max = input === resistance ? '1000' : '1000000';
                input.value = initial[input === min ? 'low' : 'high'];

                if (input === resistance) {
                    input.value = '0';
                }
            }

            const field = node('label', label);

            field.append(input);
            row.append(field);
        }

        remove.type = 'button';
        remove.addEventListener('click', () => {
            row.remove();
            redraw();
        });
        row.append(remove);
        container.append(row);

        return type;
    }

    el('combat-add-component').addEventListener('click', () => {
        append().focus();
        redraw();
    });
    load.addEventListener('click', () => {
        container.replaceChildren();

        for (const entry of weaponComponents) {
            append(entry);
        }

        redraw();
    });

    return {
        /** Remove the rows from the previous attack. */
        clear() {
            container.replaceChildren();
        },
        /**
         * Set the preset for loading the other components of a weapon.
         *
         * @param {object[]} components - Other available weapon damage types.
         */
        preset(components) {
            weaponComponents = components.filter(({ type }) => damageTypes.includes(type));
            load.hidden = weaponComponents.length === 0;
        },
        /**
         * Read the additional component inputs.
         *
         * @returns {object[]} Component types, damage ranges, resistances and validity.
         */
        read() {
            return [...container.children].map((row) => {
                const [type, min, max, resistance] = row.querySelectorAll('select, input');
                const valid = [min, max, resistance].every((input) => input.value && input.validity.valid);

                return { type: type.value, low: min.valueAsNumber, high: max.valueAsNumber, resistance: resistance.valueAsNumber, valid };
            });
        },
    };
}

export { initHit, initMixed };
