import { node } from '../dom.js';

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

/** One recipient's armour, defences and outgoing damage transfer. */
class CombatTarget extends HTMLElement {
    /**
     * Build the labelled native controls for this target.
     *
     * @param {number} number - Target number displayed in the combat reference.
     * @returns {object} The controls used to read and validate this target.
     */
    render(number) {
        const field = node('fieldset', null, 'combat-strike');
        const armour = node('div', null, 'character-grid');
        const defences = node('div', null, 'character-grid');
        const inputs = {};

        for (const [key, label, min, max] of [
            ['physical', number === 2 ? 'Recipient physical armour' : 'Physical armour', 0, 1_000_000],
            ['magic', number === 2 ? 'Recipient magic armour' : 'Magic armour', 0, 1_000_000],
            ['dodge', 'Dodge (%)', -1_000, 1_000], ['blocking', 'Blocking', 0, 100],
            ['incoming', 'Incoming damage adjustment (%)', -100, 1_000], ['duck', 'Duck Duck Goose'],
            ['resistances', 'Resistances by damage component (%)'], ['kind', 'Transfer effect'], ['to', 'Recipient'],
        ]) {
            const input = node(key === 'kind' || key === 'to' ? 'select' : 'input');
            const wrapper = node('label', label);

            if (min !== undefined) {
                input.type = 'number';
                input.min = min;
                input.max = max;
                input.value = 0;
            }

            input.setAttribute('aria-label', label);
            inputs[key] = input;
            wrapper.append(input);
            (key === 'physical' || key === 'magic' ? armour : defences).append(wrapper);
        }

        inputs.duck.type = 'checkbox';
        inputs.kind.append(new Option('None', ''), new Option('Guardian Angel', 'guardian'), new Option('Shackles of Pain', 'shackles'));
        field.append(node('legend', `Target ${number}`), armour, defences);
        this.replaceChildren(field);

        return inputs;
    }
}

customElements.define('combat-target', CombatTarget);

export { targetOptions };
