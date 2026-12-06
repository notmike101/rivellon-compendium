import { damageAfterResistance } from './damage.js';
import { blockChance, hitChance, hitComponent, mixedTargetDamage, strikeOutcome } from './hit.js';

/**
 * Scale a resolved component for Guardian Angel or Shackles of Pain.
 *
 * @param {number} amount - Signed damage after the original target's resistance.
 * @param {number} scale - Transfer percentage for Guardian Angel, multiplier for Shackles.
 * @param {boolean} guardian - Whether the transfer splits the original hit.
 * @returns {number} Transferred damage of the same type.
 */
function redirectedAmount(amount, scale, guardian) {
    const f = Math.fround;

    if (guardian) {
        const portion = f(f(Math.imul(amount, scale)) / 100);

        return Math.sign(portion) * Math.round(Math.abs(portion));
    }

    return Math.trunc(f(f(amount) * f(scale)));
}

/**
 * Evaluate a direct event or a normal hit's transfers and apply each retained packet.
 *
 * @param {object[]} packet - Damage components identified by input order.
 * @param {number} first - Index of the selected target.
 * @param {object[]} targets - Current defences and active outgoing links.
 * @param {boolean} direct - Use the direct event resolver at each hop.
 * @returns {object} Ordered applications and whether a Guardian cycle was encountered.
 */
function routeDamage(packet, first, targets, direct) {
    const events = [];
    let cycle = false;

    /**
     * Process a packet at an eligible target.
     *
     * @param {object[]} parts - Packet to resolve.
     * @param {number} index - Recipient's target index.
     * @param {boolean} adjusted - Whether resistance has already been applied.
     * @param {number} copies - Shackles flags carried by this packet.
     * @param {Set<string>} guardians - Guardian redirects traversed with the same flags.
     */
    function visit(parts, index, adjusted, copies, guardians) {
        const target = targets[index];
        const link = target.redirect;
        const prepared = adjusted && !direct
            ? parts
            : parts.map((part) => {
                    const resistance = target.resistances ? (target.resistances[part.slot] ?? 0) : part.resistance;

                    return { ...part, amount: damageAfterResistance(part.amount, target.incoming, resistance) };
                });
        const key = `${index}:${copies}`;
        const guardian = link?.kind === 'guardian';
        const positive = prepared.some(({ amount }) => amount > 0);
        const nonzero = prepared.some(({ amount }) => amount);
        const followGuardian = guardian && nonzero && !guardians.has(key);
        const followShackles = link?.kind === 'shackles' && copies < 2 && positive;
        const moved = followGuardian || followShackles
            ? prepared.map((part) => ({
                    ...part, amount: direct && guardian ? part.amount : redirectedAmount(guardian ? part.amount : Math.max(0, part.amount), link.scale, guardian),
                }))
            : [];
        const retained = followGuardian ? prepared.map((part, i) => ({ ...part, amount: part.amount - moved[i].amount })) : prepared;

        // shortcut: an unresolved Guardian cycle stops at the repeated link; revisit when engine eligibility state can be reproduced.
        cycle ||= guardian && nonzero && guardians.has(key);

        if (followGuardian && moved.some(({ amount }) => amount)) {
            visit(moved, link.to, true, copies, new Set([...guardians, key]));
        }

        const result = mixedTargetDamage(retained.map(({ type, amount }) => ({
            type, amount: Math.max(0, amount), resistance: 0,
        })), target.physical, target.magic, 0);

        result.healing = retained.reduce((sum, { amount }) => sum + Math.max(0, -amount), 0);
        target.physical -= result.physicalLost;
        target.magic -= result.magicLost;
        events.push({ ...result, index, physical: target.physical, magic: target.magic });

        if (followShackles && moved.some(({ amount }) => amount > 0)) {
            visit(moved, link.to, true, copies + 1, guardians);
        }
    }

    for (const parts of direct ? packet.map((part) => [part]) : [packet]) {
        visit(parts, first, false, 0, new Set());
    }

    return { events, cycle };
}

/**
 * Apply independent strikes in order, carrying remaining armour to the next strike.
 *
 * @param {object[]} components - Pre-critical damage ranges and their effective resistances.
 * @param {object[]} strikes - Supplied rolls and optional component amounts in strike order.
 * @param {object} thresholds - Effective hit, block and critical settings.
 * @param {object} target - Current target defences and optional redirect.
 * @param {string} endpoint - Damage endpoint to use for unspecified component amounts.
 * @returns {object[]} Damage and remaining armour for each strike and recipient.
 */
function resolveStrikes(components, strikes, thresholds, target, endpoint) {
    const targets = [target, ...(target.others || [])].map((entry) => ({ ...entry }));

    return strikes.map((strike) => {
        const index = strike.target ?? 0;
        const current = targets[index];
        const targetThresholds = index && thresholds.weapon
            ? {
                    ...thresholds, hit: hitChance(thresholds.accuracy, current.dodge, thresholds.adjustment),
                    block: blockChance(current.blocking), duck: current.duck,
                }
            : thresholds;
        const outcome = strikeOutcome(targetThresholds, strike);
        const landed = outcome === 'Hit' || outcome === 'Critical hit';
        const multiplier = outcome === 'Critical hit' ? thresholds.multiplier : 100;
        const packet = components.map(({ type, resistance, [endpoint]: value }, slot) => ({
            type, resistance, slot, amount: landed ? hitComponent(strike.amounts?.[slot] ?? value, multiplier, thresholds.bonus) : 0,
        }));
        const { events, cycle } = routeDamage(packet, index, targets, target.direct);
        const initial = events.filter((event) => event.index === index);
        const totals = Object.fromEntries(['damage', 'absorbed', 'physicalLost', 'magicLost', 'vitality', 'healing'].map((key) => [
            key, initial.reduce((sum, event) => sum + event[key], 0),
        ]));

        return { ...totals, index, outcome, physical: current.physical, magic: current.magic, events, cycle };
    });
}

export { redirectedAmount, resolveStrikes, routeDamage };
