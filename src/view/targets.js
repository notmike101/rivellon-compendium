import { targetOptions } from '../components/combat-target.js';
import { el, node } from '../dom.js';

/**
 * Read the target roster and its active redirect links.
 *
 * @param {function(): void} redraw - Recalculate the combat scenario.
 * @returns {object} Scene setup and target input reader.
 */
function initTargets(redraw) {
    const panel = el('combat-redirect');
    const route = el('combat-route');
    const primary = el('combat-transfer');
    const primaryTo = el('combat-transfer-target');
    const more = el('combat-more-targets');
    const roster = [];

    /**
     * Append one target editor, retaining its inputs for validation and damage resolution.
     *
     * @returns {HTMLInputElement} First armour field in the new target.
     */
    function addTarget() {
        const target = node('combat-target');
        const inputs = target.render(roster.length + 2);

        roster.push(inputs);
        more.append(target);

        return inputs.physical;
    }

    addTarget();
    el('combat-add-target').addEventListener('click', () => {
        addTarget().focus();
        redraw();
    });

    return {
        /**
         * Select the packet path for a newly chosen attack.
         *
         * @param {boolean} available - Whether damage routing applies to the attack.
         * @param {boolean} direct - Whether the attack uses the direct resolver.
         */
        setup(available, direct) {
            panel.hidden = !available;
            route.value = direct ? 'direct' : 'hit';
            route.disabled = direct;
        },
        /**
         * Validate and read the current roster and links.
         *
         * @param {object} rules - Edition-specific transfer coefficients.
         * @returns {object|undefined} Valid routes and target defences.
         */
        read(rules) {
            const count = roster.length + 1;

            /**
             * Read one active transfer link.
             *
             * @param {HTMLSelectElement} kind - Effect selector.
             * @param {HTMLSelectElement} to - Recipient selector.
             * @param {number} index - Source target index.
             * @returns {object|null} Recipient index and coefficient.
             */
            function link(kind, to, index) {
                targetOptions(to, count, index);
                to.disabled = !kind.value;

                return kind.value
                    ? {
                            kind: kind.value, to: Number(to.value), scale: kind.value === 'guardian' ? rules.combatStatuses.guardian : rules.shackles,
                        }
                    : null;
            }

            const redirect = link(primary, primaryTo, 0);
            const others = [];

            for (const [index, entry] of roster.entries()) {
                const { physical, magic, dodge, blocking, incoming, duck, resistances, kind, to } = entry;
                const values = resistances.value.split(',').map((value) => value.trim());

                if ([physical, magic, dodge, blocking, incoming].some((input) => !input.value || !input.validity.valid)
                    || values.some((value) => value && !/^-?\d{1,3}$|^-?1000$/u.test(value))) {
                    return undefined;
                }

                others.push({
                    physical: physical.valueAsNumber, magic: magic.valueAsNumber, incoming: incoming.valueAsNumber,
                    dodge: dodge.valueAsNumber, blocking: blocking.valueAsNumber, duck: duck.checked,
                    resistances: values.map(Number),
                    redirect: link(kind, to, index + 1),
                });
            }

            return { direct: route.value === 'direct', redirect, others };
        },
        /**
         * Read the active packet path before validating target inputs.
         *
         * @returns {boolean} Whether the direct resolver is selected.
         */
        get direct() {
            return route.value === 'direct';
        },
    };
}

export { initTargets };
