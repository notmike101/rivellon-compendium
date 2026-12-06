import { el, node } from '../dom.js';
import '../components/combat-strike.js';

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

            while (rows.childElementCount < count.valueAsNumber) {
                const strike = node('combat-strike');
                const number = rows.childElementCount + 1;

                strike.render(number, targetCount, switches && number === 2 ? 1 : 0);
                rows.append(strike);
            }

            while (rows.childElementCount > count.valueAsNumber) {
                rows.lastElementChild.remove();
            }

            types.textContent = components.map(({ type }) => type).join(' · ');
            const strikes = [];

            for (const field of rows.children) {
                const strike = field.read(thresholds, targetCount, components.length);

                if (!strike) {
                    return undefined;
                }

                strikes.push(strike);
            }

            return strikes;
        },
        count, output, results,
    };
}

export { initStrikes };
