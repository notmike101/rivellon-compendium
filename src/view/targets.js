import { el, node } from '../dom.js';

/**
 * Refresh target options without changing an existing valid selection.
 *
 * @param {HTMLSelectElement} select - Target control.
 * @param {number} count - Number of usable targets.
 * @param {number} [excluded] - Index of the originating target.
 */
function targetOptions(select, count, excluded = -1) {
    const selected = select.value;
    const choices = Array.from({ length: count }, (_, index) => index).filter((index) => index !== excluded);

    if (select.options.length === choices.length) {
        return;
    }

    select.replaceChildren(...choices.map((index) => new Option(`Target ${index + 1}`, index)));

    if (selected && choices.includes(Number(selected))) {
        select.value = selected;
    }
}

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
     * Add defence and link controls to one target.
     *
     * @param {HTMLElement} container - Target container.
     * @param {HTMLInputElement} physical - Physical armour input.
     * @param {HTMLInputElement} magic - Magic armour input.
     */
    function addControls(container, physical, magic) {
        const grid = node('div', null, 'character-grid');
        const dodge = node('input');
        const blocking = node('input');
        const incoming = node('input');
        const duck = node('input');
        const resistances = node('input');
        const kind = node('select');
        const to = node('select');

        for (const [input, label, min, max] of [[dodge, 'Dodge (%)', -1_000, 1_000], [blocking, 'Blocking', 0, 100],
            [incoming, 'Incoming damage adjustment (%)', -100, 1_000], [duck, 'Duck Duck Goose'], [resistances, 'Resistances by damage component (%)'],
            [kind, 'Transfer effect'], [to, 'Recipient']]) {
            if (min !== undefined) {
                input.type = 'number';
                input.min = min;
                input.max = max;
                input.value = 0;
            }

            input.setAttribute('aria-label', label);
            const field = node('label', label);

            field.append(input);
            grid.append(field);
        }

        duck.type = 'checkbox';
        kind.append(new Option('None', ''), new Option('Guardian Angel', 'guardian'), new Option('Shackles of Pain', 'shackles'));
        container.append(grid);
        roster.push({ physical, magic, dodge, blocking, incoming, duck, resistances, kind, to });
    }

    addControls(el('combat-other-target'), el('combat-recipient-physical'), el('combat-recipient-magic'));
    el('combat-add-target').addEventListener('click', () => {
        const field = node('fieldset', null, 'combat-strike');
        const grid = node('div', null, 'character-grid');
        const physical = node('input');
        const magic = node('input');

        for (const [input, label] of [[physical, 'Physical armour'], [magic, 'Magic armour']]) {
            const wrapper = node('label', label);

            input.type = 'number';
            input.min = 0;
            input.max = 1_000_000;
            input.value = 0;
            wrapper.append(input);
            grid.append(wrapper);
        }

        field.append(node('legend', `Target ${roster.length + 2}`), grid);
        addControls(field, physical, magic);
        more.append(field);
        physical.focus();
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

export { initTargets, targetOptions };
