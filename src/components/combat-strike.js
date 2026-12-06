import { node } from '../dom.js';
import { targetOptions } from './combat-target.js';

/** Per-hit target, roll and damage controls for one strike. */
class CombatStrike extends HTMLElement {
    #inputs = {};
    #target;

    /**
     * Build this strike's controls with the attack's initial target.
     *
     * @param {number} number - One-based strike number.
     * @param {number} targetCount - Available targets.
     * @param {number} selectedTarget - Initial zero-based target index.
     */
    render(number, targetCount, selectedTarget) {
        const field = node('fieldset', null, 'combat-strike');
        const inputs = node('div', null, 'character-grid');
        const target = node('select');
        const targetLabel = node('label', 'Target');

        field.append(node('legend', `Strike ${number}`), inputs);
        target.setAttribute('aria-label', 'Target');
        targetOptions(target, targetCount);
        target.value = String(selectedTarget);
        targetLabel.append(target);
        inputs.append(targetLabel);

        for (const [id, name] of Object.entries({ hit: 'Hit roll', block: 'Shield block roll', critical: 'Critical roll', amounts: 'Damage amounts' })) {
            const label = node('label', name);
            const input = node('input');

            if (id !== 'amounts') {
                input.type = 'number';
                input.min = 0;
                input.max = 99;
            }

            this.#inputs[id] = input;
            label.append(input);
            inputs.append(label);
        }

        this.#target = target;
        this.replaceChildren(field);
    }

    /**
     * Read the independent rolls after updating the controls for this attack.
     *
     * @param {object} thresholds - Hit, block and critical rules.
     * @param {number} targetCount - Current target roster size.
     * @param {number} componentCount - Damage amounts accepted for this strike.
     * @returns {object|undefined} Strike inputs when valid.
     */
    read(thresholds, targetCount, componentCount) {
        const { hit, block, critical, amounts: damage } = this.#inputs;
        const target = this.#target;

        targetOptions(target, targetCount);
        hit.closest('label').hidden = !thresholds.weapon;
        block.closest('label').hidden = !thresholds.weapon;
        critical.closest('label').hidden = thresholds.chance === 0;
        const rolls = [hit, block, critical].map((input) => input.closest('label').hidden ? Number.NaN : input.valueAsNumber);
        const amounts = damage.value.split(',').map((amount) => amount.trim());

        if ([hit, block, critical].some((input) => !input.closest('label').hidden && !input.validity.valid)
            || amounts.length > componentCount || amounts.some((amount) => amount && !/^\d{1,7}$/u.test(amount))) {
            return undefined;
        }

        return {
            target: Number(target.value), hit: rolls[0], block: rolls[1], critical: rolls[2],
            amounts: amounts.map((amount) => amount ? Number(amount) : undefined),
        };
    }
}

customElements.define('combat-strike', CombatStrike);
