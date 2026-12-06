import { targetDamage } from './damage.js';

const damageTypes = ['Physical', 'Piercing', 'Corrosive', 'Magic', 'Fire', 'Air', 'Water', 'Earth', 'Poison'];
const physicalTypes = ['Physical', 'Corrosive'];
const magicTypes = ['Magic', 'Fire', 'Air', 'Water', 'Earth', 'Poison'];

/**
 * Resolve the weapon hit threshold from effective attacker and target stats.
 *
 * @param {number} accuracy - Accuracy before the target's dodge check.
 * @param {number} dodge - Effective target dodge.
 * @param {number} [adjustment] - Flat hit chance adjustment applied after dodge.
 * @returns {number} Number of successful rolls out of 100.
 */
function hitChance(accuracy, dodge, adjustment = 0) {
    const f = Math.fround;
    const chance = Math.round(f(f(f(100 - dodge) * f(accuracy)) / 100));

    return Math.max(0, Math.min(100, Math.max(0, Math.min(100, chance)) + adjustment));
}

/**
 * Return the number of rolls that block a connected hit.
 *
 * @param {number} blocking - Effective shield Blocking stat.
 * @returns {number} Successful block rolls out of 100.
 */
function blockChance(blocking) {
    return blocking > 0 ? Math.min(100, blocking + 1) : 0;
}

/**
 * Evaluate a strike's independent hit, block and critical rolls.
 *
 * @param {object} thresholds - Effective hit, block, and critical thresholds.
 * @param {object} rolls - Optional zero-based rolls for this strike.
 * @returns {string} The outcome used to resolve damage.
 */
function strikeOutcome(thresholds, rolls) {
    if (thresholds.hit === 0 || rolls.hit >= thresholds.hit) {
        return thresholds.duck && rolls.hit < thresholds.hit + 10 ? 'Dodged' : 'Miss';
    }

    if (thresholds.block === 100 || rolls.block < thresholds.block) {
        return 'Blocked';
    }

    return thresholds.chance === 100 || rolls.critical < thresholds.chance ? 'Critical hit' : 'Hit';
}

/**
 * Calculate the native Savage Sortilege critical threshold.
 *
 * @param {number} chance - Effective attacker critical chance.
 * @param {number} percent - Edition's Savage Sortilege coefficient.
 * @returns {number} Number of successful rolls out of 100.
 */
function spellCriticalChance(chance, percent) {
    const f = Math.fround;
    const hundredth = f(0.01);

    return Math.min(100, Math.max(1, Math.trunc(f(f(f(f(chance * hundredth) * f(percent * hundredth)) * 100)))));
}

/**
 * Apply the shared combat multiplier to one rolled damage component.
 *
 * @param {number} damage - Integer damage before the hit-context bonus.
 * @param {number} critical - Effective multiplier of this outcome in percent.
 * @param {number} [bonus] - Additional hit-context bonus percentage.
 * @returns {number} Damage after the native per-component truncation.
 */
function hitComponent(damage, critical, bonus = 0) {
    const f = Math.fround;
    const delta = f(f(bonus / 100) + f(f(f(critical) * f(0.01)) - 1));

    return damage + Math.trunc(f(f(damage) * delta));
}

/**
 * Resolve one roll of a mixed damage list against both armour pools.
 *
 * @param {object[]} components - Damage amounts and effective resistances by type.
 * @param {number} physical - Current physical armour.
 * @param {number} magic - Current magic armour.
 * @param {number} incoming - Effective incoming damage adjustment.
 * @returns {object} Damage, armour losses, vitality loss and healing.
 */
function mixedTargetDamage(components, physical, magic, incoming) {
    let damage = 0;
    let healing = 0;
    let vitality = 0;
    let physicalOnly = 0;
    let magicOnly = 0;
    let physicalDamage = 0;
    let magicDamage = 0;

    for (const { type, amount, resistance } of components) {
        const resolved = targetDamage(amount, incoming, resistance, 0, false);

        damage += resolved.damage;
        healing += resolved.healing;

        if (type === 'Corrosive') {
            physicalOnly += resolved.damage;
        } else if (type === 'Magic') {
            magicOnly += resolved.damage;
        } else if (physicalTypes.includes(type)) {
            physicalDamage += resolved.damage;
        } else if (magicTypes.includes(type)) {
            magicDamage += resolved.damage;
        } else {
            vitality += resolved.damage;
        }
    }

    const physicalOnlyLost = Math.min(physical, physicalOnly);
    const magicOnlyLost = Math.min(magic, magicOnly);
    const physicalHit = Math.min(physical - physicalOnlyLost, physicalDamage);
    const magicHit = Math.min(magic - magicOnlyLost, magicDamage);

    return {
        damage, absorbed: physicalOnlyLost + magicOnlyLost + physicalHit + magicHit,
        physicalLost: physicalOnlyLost + physicalHit, magicLost: magicOnlyLost + magicHit,
        vitality: vitality + (physicalDamage - physicalHit) + (magicDamage - magicHit), healing,
    };
}

export { blockChance, damageTypes, hitChance, hitComponent, mixedTargetDamage, spellCriticalChance, strikeOutcome };
