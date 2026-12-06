import { el, node } from '../dom.js';
import { targetOptions } from './targets.js';

/**
 * Configure the independent strike rows and damage transfer inputs.
 *
 * @returns {object} Scenario control readers and output elements.
 */
function initStrikes() {
    const panel = el('combat-strikes');
    const count = el('combat-strike-count');
    const rows = el('combat-strike-rows');
    const types = el('combat-strike-types');
    const output = el('combat-transfer-result');
    const results = el('combat-strike-results');
    let switches;

    return {
        /**
         * Reset strike rows for an attack and show its applicable controls.
         *
         * @param {number} strikes - Known strike count.
         * @param {boolean} available - Whether strikes and hit-packet routing apply.
         * @param {boolean} switchTarget - Whether to preselect a second target.
         */
        setup(strikes, available, switchTarget) {
            count.value = strikes;
            panel.hidden = !available;
            panel.open = strikes > 1;
            rows.replaceChildren();
            results.replaceChildren();
            output.textContent = '';
            switches = switchTarget;
        },
        /**
         * Render and read unique rolls for each strike.
         *
         * @param {object[]} components - Damage types in input order.
         * @param {object} thresholds - Effective hit, block and critical settings.
         * @param {number} targetCount - Number of selectable targets.
         * @returns {object[]|undefined} Valid strike inputs in order.
         */
        read(components, thresholds, targetCount) {
            if (panel.hidden || count.valueAsNumber === 1) {
                rows.replaceChildren();
                types.textContent = '';

                return [thresholds.rolls];
            }

            if (!count.value || !count.validity.valid) {
                return undefined;
            }

            const labels = [['hit', 'Hit roll'], ['block', 'Shield block roll'], ['critical', 'Critical roll'], ['amounts', 'Damage amounts']];

            while (rows.childElementCount < count.valueAsNumber) {
                const field = node('fieldset', null, 'combat-strike');
                const inputs = node('div', null, 'character-grid');
                const target = node('select');
                const targetLabel = node('label', 'Target');

                field.append(node('legend', `Strike ${rows.childElementCount + 1}`), inputs);
                target.setAttribute('aria-label', 'Target');
                targetOptions(target, targetCount);
                target.value = switches && rows.childElementCount === 1 ? '1' : '0';
                targetLabel.append(target);
                inputs.append(targetLabel);

                for (const [id, name] of labels) {
                    const label = node('label', name);
                    const input = node('input');

                    if (id !== 'amounts') {
                        input.type = 'number';
                        input.min = 0;
                        input.max = 99;
                    }

                    label.append(input);
                    inputs.append(label);
                }

                rows.append(field);
            }

            while (rows.childElementCount > count.valueAsNumber) {
                rows.lastElementChild.remove();
            }

            types.textContent = components.map(({ type }) => type).join(' · ');
            const strikes = [];

            for (const field of rows.children) {
                const [hit, block, critical, damage] = field.querySelectorAll('input');
                const target = field.querySelector('select');

                targetOptions(target, targetCount);
                hit.closest('label').hidden = !thresholds.weapon;
                block.closest('label').hidden = !thresholds.weapon;
                critical.closest('label').hidden = thresholds.chance === 0;
                const rolls = [hit, block, critical].map((input) => input.closest('label').hidden ? Number.NaN : input.valueAsNumber);
                const amounts = damage.value.split(',').map((amount) => amount.trim());

                if ([hit, block, critical].some((input) => !input.closest('label').hidden && !input.validity.valid)
                    || amounts.length > components.length || amounts.some((amount) => amount && !/^\d{1,7}$/u.test(amount))) {
                    return undefined;
                }

                strikes.push({
                    target: Number(target.value), hit: rolls[0], block: rolls[1], critical: rolls[2],
                    amounts: amounts.map((amount) => amount ? Number(amount) : undefined),
                });
            }

            return strikes;
        },
        count, output, results,
    };
}

export { initStrikes };
