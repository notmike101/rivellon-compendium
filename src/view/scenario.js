import { el, node } from '../dom.js';
import { resolveStrikes } from '../strikes.js';
import { initHit, initMixed } from './hit.js';
import { initStrikes } from './strikes.js';
import { initTargets } from './targets.js';

const poolLosses = [['physical armour lost', 'physicalLost'], ['magic armour lost', 'magicLost']];
const vitalityChanges = [['vitality lost', 'vitality'], ['vitality healed', 'healing']];

/**
 * Format the low and high outcomes, including when they coincide.
 *
 * @param {number} low - Value when unspecified components take their lower endpoint.
 * @param {number} high - Value when unspecified components take their upper endpoint.
 * @returns {string} Number or interval for display.
 */
function range(low, high) {
    return low === high ? String(low) : `${Math.min(low, high)}–${Math.max(low, high)}`;
}

/**
 * Wire the combat scenario controls and report the outcome for one hit.
 *
 * @param {function(): void} redraw - Refresh the active packet and its outcome.
 * @returns {object} Scenario visibility, attacker boost, and outcome rendering.
 */
function initScenario(redraw) {
    const panel = el('combat-scenario');
    const output = el('combat-scenario-result');
    const kind = el('combat-type');
    const status = el('combat-target-status');
    const flesh = el('combat-flesh');
    const outgoing = el('combat-outgoing');
    const incoming = el('combat-incoming');
    const physical = el('combat-physical');
    const magic = el('combat-magic');
    const resistance = el('combat-resistance');
    const hit = initHit();
    const mixed = initMixed(redraw);
    const strikes = initStrikes();
    const targets = initTargets(redraw);

    panel.addEventListener('input', redraw);

    return {
        /**
         * Configure the controls for the selected attack.
         *
         * @param {boolean} available - Whether it exposes a damage packet.
         * @param {string} mode - Default hit mode.
         * @param {boolean} hasSavage - Whether the active profile has Savage Sortilege.
         * @param {number} count - Initial number of strikes.
         * @param {boolean} switches - Whether the second strike starts on another target.
         */
        setup(available, mode, hasSavage, count, switches) {
            panel.hidden = !available;
            el('combat-flesh-label').hidden = mode === 'fixed';
            el('combat-outgoing-label').hidden = mode === 'fixed';
            output.textContent = '';
            mixed.clear();
            mixed.preset([]);
            hit.setup(mode, hasSavage);
            strikes.setup(count, available, switches);
            targets.setup(available, mode === 'fixed');
        },
        preset: mixed.preset,
        /**
         * Read the selected attacker damage boost.
         *
         * @param {object} rules - Edition-specific status stats.
         * @returns {number} Effective boost percentage.
         */
        boost(rules) {
            return outgoing.validity.valid ? (outgoing.valueAsNumber || 0) + (flesh.checked ? rules.flesh : 0) : 0;
        },
        /**
         * Render the selected attack and any additional components against the current target.
         *
         * @param {number} low - Incoming damage at the low roll.
         * @param {number} high - Incoming damage at the high roll.
         * @param {string} element - Damage type when supplied by the attack.
         * @param {object} rules - Edition-specific damage rules.
         * @param {boolean} [recurring] - Whether the source is a recurring status.
         */
        show(low, high, element, rules, recurring = false) {
            el('combat-type-label').hidden = Boolean(element);
            const type = element || kind.value;
            const fields = [incoming, resistance, physical, magic, ...(!recurring ? [outgoing] : [])];
            const extra = mixed.read();
            const separate = strikes.count.valueAsNumber > 1;
            const roll = hit.read(rules.critical[3], separate, targets.direct);
            const scene = targets.read(rules);

            if (!Number.isFinite(low) || !type || !roll || !scene || fields.some((field) => !field.value || !field.validity.valid)
                || extra.some((entry) => !entry.valid || entry.low > entry.high)) {
                output.textContent = 'Enter the damage, type and defence values to see the outcome.';

                if (roll) {
                    hit.output.textContent = '';
                }

                strikes.output.textContent = '';
                strikes.results.replaceChildren();

                return;
            }

            const modifiers = rules.combatStatuses.target[status.value] || {};
            const effective = resistance.valueAsNumber + (modifiers[type] ?? 0);
            const components = [{ type, low, high, resistance: resistance.valueAsNumber }, ...extra].map((entry) => ({
                ...entry, resistance: entry.resistance + (modifiers[entry.type] ?? 0),
            }));
            const inputs = strikes.read(components, roll, scene.others.length + 1);
            const target = {
                ...scene, physical: physical.valueAsNumber, magic: magic.valueAsNumber, incoming: incoming.valueAsNumber,
            };

            if (!inputs) {
                output.textContent = 'Enter valid strike rolls and damage amounts.';
                strikes.output.textContent = '';
                strikes.results.replaceChildren();

                return;
            }

            const [lower, upper] = ['low', 'high'].map((endpoint) => resolveStrikes(components, inputs, roll, target, endpoint));
            const results = [
                ['after resistance', 'damage'],
                ...(extra.length ? poolLosses : [['armour lost', 'absorbed']]),
                ...vitalityChanges,
            ];
            const numbers = results.flatMap(([label, key]) => {
                const [min, max] = [lower, upper].map((hits) => hits.reduce((total, result) => total + result[key], 0));

                return key !== 'healing' || max ? [`${range(min, max)} ${label}`] : [];
            });

            const details = [`${roll.hit}% chance to hit`, `${roll.chance}% critical chance on a hit`];

            if (roll.block) {
                details.push(`${roll.block} of 100 rolls block a connected hit`);
            }

            if (!separate) {
                const [{ outcome }] = lower;

                if (outcome === 'Hit' && roll.chance > 0 && !Number.isFinite(inputs[0].critical)) {
                    const critical = ['low', 'high'].map((endpoint) =>
                        resolveStrikes(components, inputs, { ...roll, chance: 100 }, target, endpoint)[0].vitality);

                    details.push(`Critical hit · ${range(...critical)} vitality lost`);
                } else if (outcome === 'Critical hit') {
                    details.push(outcome);
                } else if (outcome !== 'Hit') {
                    details.push(`${outcome} · the attack deals zero damage`);
                }
            }

            hit.output.textContent = details.join(' · ');
            let heading = extra.length ? 'Mixed damage' : `${type} (${effective}% resistance)`;

            if (separate) {
                heading += ` · ${inputs.length} strikes`;
            }

            const switches = inputs.some(({ target }) => target > 0);
            const cycle = [...lower, ...upper].some((result) => result.cycle);

            output.textContent = `${heading} · ${numbers.join(' · ')}${cycle ? ' · Guardian loop stopped at the repeated link' : ''}`;
            strikes.results.replaceChildren(...(separate
                ? lower.map((result, index) => node('li',
                        `${switches ? `Target ${result.index + 1} · ` : ''}${result.outcome} · ${range(result.vitality, upper[index].vitality)} vitality lost · ${range(result.physical, upper[index].physical)} physical and ${range(result.magic, upper[index].magic)} magic armour left`))
                : []));
            const applications = [lower, upper].map((hits) => hits.flatMap(({ events }) => events));
            const active = new Set(applications.flat().map(({ index }) => index));
            const hasLinks = Boolean(scene.redirect) || scene.others.some(({ redirect }) => redirect);
            const recipientResults = [['after resistance', 'damage'], ...poolLosses, ...vitalityChanges];

            strikes.output.replaceChildren(...(hasLinks || switches
                ? [...active].sort((a, b) => a - b).map((index) => {
                        const numbers = recipientResults.flatMap(([label, key]) => {
                            const [min, max] = applications.map((events) => events.filter((event) => event.index === index)
                                .reduce((total, result) => total + result[key], 0));

                            return key !== 'healing' || max ? [`${range(min, max)} ${label}`] : [];
                        });

                        return node('p', `Target ${index + 1} · ${numbers.join(' · ')}`);
                    })
                : []));
        },
    };
}

export { initScenario };
