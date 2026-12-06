const elementalAbility = {
    Physical: 'Warfare', Fire: 'Pyrokinetic', Earth: 'Geomancer',
    Poison: 'Geomancer', Air: 'Aerotheurge', Water: 'Hydrosophist',
};

/**
 * Evaluate the installed engines' level-to-damage conversion in single precision.
 *
 * @param {number} level - Character or item level.
 * @param {object} rules - Edition-specific game constants.
 * @returns {number} Base damage before any attack coefficient or character bonus.
 */
function levelDamage(level, rules) {
    const [initial, linear, growth] = rules.vitality.map(Math.fround);
    const [ratio, ratioGrowth] = rules.ratio.map(Math.fround);
    const steps = level - 1;
    let curve = Math.fround(growth ** steps);

    for (const [threshold, factor] of rules.leaps) {
        if (level >= threshold) {
            curve = Math.fround(curve * Math.fround(Math.fround(factor) / growth));
        }
    }

    const vitality = Math.fround(Math.fround(initial * curve) + Math.fround(level * linear));
    const roundedVitality = 5 * Math.trunc(Math.round(vitality) / 5);

    return Math.fround(roundedVitality / Math.fround(ratio + Math.fround(ratioGrowth * steps)));
}

/**
 * Resolve the game's Weapon Damage level-map selector before any item percentages.
 *
 * @param {number} level - Effective item, summon or status level.
 * @param {number} selector - Raw game data Damage field.
 * @param {object} rules - Edition-specific level constants.
 * @returns {number} Integer center supplied to the weapon record initializer.
 */
function weaponLevelCenter(level, selector, rules) {
    if (selector < 0) {
        return 0;
    }

    const f = Math.fround;
    const [weapon, attribute, skill, monster] = rules.weaponLevel.map((rate) => f(1 + f(f(level) * f(rate))));
    const base = levelDamage(level, rules);
    let center;

    if (selector === 0 || selector === 2) {
        const ordinary = f(base / weapon);

        center = selector === 0 ? ordinary : f(monster * ordinary);
    } else {
        center = f(f(attribute * base) * skill);
    }

    return Math.max(0, Math.round(center));
}

/**
 * Resolve each weapon damage type using the engine's level map, spread and named boosts.
 *
 * @param {object} profile - Mined weapon initializer fields.
 * @param {number} level - Effective item, summon or status level.
 * @param {object} rules - Edition-specific level constants.
 * @returns {object[]} Damage components before character modifiers and defences.
 */
function weaponLevelComponents(profile, level, rules) {
    if (!profile || !rules?.weaponLevel || !Number.isInteger(level) || level < 1 || level > 35) {
        return [];
    }

    const f = Math.fround;
    const hundredth = f(0.01);
    const parts = [profile, ...profile.boosts];
    const groups = new Map();
    const effectiveLevel = Math.max(level, profile.minimum);

    /**
     * Apply the weapon record initializer to a damage selector and spread.
     *
     * @param {object} entry - Weapon stat or boost.
     * @returns {number[]} Integer endpoints before damage percentages.
     */
    function raw(entry) {
        const center = weaponLevelCenter(effectiveLevel, entry.damage, rules);
        const offset = f(f(f(entry.spread) * f(0.005)) * f(center));

        return [Math.max(0, Math.round(f(center - offset))), Math.max(0, Math.round(f(center + offset)))];
    }

    const root = raw(profile);
    let boost = 0;

    for (const entry of parts) {
        let range = entry === profile ? [...root] : raw(entry);

        boost += entry.boost;

        if (entry.percent) {
            if (entry === profile) {
                range = range.map((value) => value ? Math.max(1, f(f(Math.imul(value, entry.percent)) * hundredth)) : 0);
            } else {
                const parent = f(f(profile.percent) * hundredth);
                const percent = f(f(entry.percent) * hundredth);

                range = root.map((value) => Math.max(1, f(f(f(value) * parent) * percent)));
            }
        }

        if (range[0] > 0) {
            range[1] = Math.max(range[1], f(range[0] + 1));
        }

        const previous = groups.get(entry.element) || [0, 0];

        groups.set(entry.element, range.map((value, i) => f(previous[i] + value)));
    }

    const scale = f(1 + f(f(boost) * hundredth));

    return [...groups.entries()].filter(([, [low, high]]) => low || high).map(([element, [low, high]]) => ({
        element, low: boost ? Math.ceil(f(low * scale)) : Math.round(low), high: boost ? Math.ceil(f(high * scale)) : Math.round(high),
    }));
}

/**
 * Calculate the inclusive native skill-roll packet before post-roll bonuses and target defences.
 *
 * @param {number} base - Integer damage source selected by the engine.
 * @param {number} multiplier - Skill damage coefficient in percent.
 * @param {number} spread - Skill damage spread in percentage points.
 * @param {number} attribute - Effective attribute multiplier.
 * @param {number} [extra1] - First caller-supplied percentage modifier.
 * @param {number} [extra2] - Second caller-supplied percentage modifier.
 * @param {number} [boost] - Effective post-roll damage boost percentage.
 * @param {number} [element] - Effective damage-type ability bonus percentage.
 * @returns {{low: number, high: number}} Inclusive range of native packet rolls.
 */
function skillPacketRange(base, multiplier, spread, attribute, extra1 = 100, extra2 = 100, boost = 0, element = 0) {
    const round = Math.fround;
    const percent = round(0.01);
    const scale = round(multiplier * percent);
    const first = round(extra1 * percent);
    const second = round(extra2 * percent);

    /**
     * Evaluate one endpoint of the engine's discrete roll.
     *
     * @param {number} roll - Roll from zero through the spread.
     * @returns {number} Native packet damage.
     */
    function endpoint(roll) {
        const variance = round(1 + round(round(roll - round(spread * 0.5)) * percent));
        const scaled = round(round(base * variance) * round(attribute));

        const hit = Math.max(1, Math.round(round(round(round(scaled * scale) * first) * second)));

        const boosted = damageBoostEndpoint(hit, boost);

        return boosted > 0 ? boosted + Math.ceil(round(round(boosted * round(element)) / 100)) : boosted;
    }

    return { low: endpoint(0), high: endpoint(spread) };
}

/**
 * Apply the effective attacker damage boost before damage-type bonuses.
 *
 * @param {number} value - Integer damage before the boost.
 * @param {number} percent - Effective damage boost.
 * @returns {number} Boosted damage.
 */
function damageBoostEndpoint(value, percent) {
    return value + Math.ceil(Math.fround(Math.fround(Math.imul(value, percent)) / 100));
}

/**
 * Apply the native incoming adjustment and resistance to a signed component.
 *
 * @param {number} value - Signed damage before this recipient's defences.
 * @param {number} adjustment - Incoming damage adjustment in percent.
 * @param {number} resistance - Effective resistance percentage.
 * @returns {number} Signed result before armour and healing callbacks.
 */
function damageAfterResistance(value, adjustment, resistance) {
    const f = Math.fround;
    const adjusted = value + Math.trunc(f(f(value) * f(f(adjustment) / 100)));
    const excess = resistance > 100;
    const resisted = Math.trunc(f(f(Math.imul(adjusted, excess ? resistance - 100 : resistance)) / -100));

    return excess ? resisted : adjusted + resisted;
}

/**
 * Resolve one damage component after the target-side adjustment, resistance and armour.
 *
 * @param {number} value - Incoming integer damage before target defences.
 * @param {number} adjustment - Effective incoming damage adjustment in percent.
 * @param {number} resistance - Effective resistance for the incoming damage type.
 * @param {number} armour - Remaining armour applicable to this component.
 * @param {boolean} armourOnly - Whether excess damage is discarded.
 * @returns {object} Damage after resistance, absorbed armour, vitality loss and healing.
 */
function targetDamage(value, adjustment, resistance, armour, armourOnly) {
    const resolved = damageAfterResistance(value, adjustment, resistance);
    const damage = Math.max(0, resolved);
    const absorbed = Math.min(armour, damage);

    return { damage, absorbed, vitality: armourOnly ? 0 : damage - absorbed, healing: Math.max(0, -resolved) };
}

/**
 * Resolve the engine's range for a single already-scaled weapon damage component.
 *
 * @param {number} low - Low endpoint before component boost.
 * @param {number} high - High endpoint before component boost.
 * @param {number} boost - Weapon component damage boost percentage.
 * @param {number} percent - Damage as a percentage of the base weapon component, or zero for a flat component.
 * @returns {{low: number, high: number}} Verified component endpoints.
 */
function weaponComponentRange(low, high, boost, percent) {
    const f = Math.fround;
    const hundredth = f(0.01);

    if (percent) {
        low = low ? Math.max(1, f(f(Math.imul(low, percent)) * hundredth)) : 0;
        high = high ? Math.max(1, f(f(Math.imul(high, percent)) * hundredth)) : 0;
    }

    if (low > 0) {
        high = Math.max(high, f(low + 1));
    }

    if (boost) {
        const scale = f(1 + f(f(boost) * hundredth));

        return { low: Math.ceil(f(low * scale)), high: Math.ceil(f(high * scale)) };
    }

    return { low: Math.round(low), high: Math.round(high) };
}

/**
 * Return the recurring status tick selected from the engine's weapon component endpoints.
 *
 * @param {{low: number, high: number}} range - Weapon component after its own boost.
 * @param {number} [bonus] - Effective damage-type ability bonus of the status source.
 * @returns {number} Tick damage before target defences and event-specific modifiers.
 */
function recurringWeaponTick({ low, high }, bonus = 0) {
    const value = Math.trunc((low + high) / 2);

    return value > 0 ? value + Math.ceil(Math.fround(Math.fround(value * Math.fround(bonus)) / 100)) : value;
}

/**
 * Scale a weapon-skill tooltip endpoint with the game's single-precision coefficient.
 *
 * @param {number} value - Effective input component damage.
 * @param {number} percent - Skill damage multiplier in percent.
 * @returns {number} Scaled tooltip endpoint.
 */
function weaponSkillEndpoint(value, percent) {
    return Math.round(Math.fround(Math.fround(value) * Math.fround(Math.fround(percent) * Math.fround(0.01))));
}

/**
 * Apply the game's off-hand penalty to an endpoint.
 *
 * @param {number} value - Damage before the off-hand penalty.
 * @param {number} factor - Off-hand multiplier from the selected edition.
 * @returns {number} Rounded off-hand damage.
 */
function offhandEndpoint(value, factor) {
    return Math.ceil(Math.fround(Math.fround(value) * Math.fround(factor)));
}

/**
 * Apply elevation and calculate a separate critical range where eligible.
 *
 * @param {object} hit - Damage metadata.
 * @param {object} stats - Selected character stats.
 * @param {object} rules - Edition-specific constants.
 * @returns {object} Elevation multiplier, critical multiplier, and critical chance.
 */
function combatModifiers(hit, stats, rules) {
    const [height, huntsman] = rules.highGround;
    const [wits, scoundrel, twoHanded, savage, ranged] = rules.critical;
    let elevation = 1;

    if (hit.ranged && stats.Position === 'high') {
        elevation += height + (stats.Huntsman ?? 0) * huntsman / 100;
    } else if (hit.ranged && stats.Position === 'low') {
        elevation += rules.lowGround;
    }

    const weapon = hit.mode === 'weapon';
    const magic = hit.mode === 'spell' && hit.attribute && stats['Savage Sortilege'];
    const bonusChance = stats['Bonus critical chance (%)'] ?? 0;
    const rangedCrit = hit.ability === 'Ranged' ? (stats.Ranged ?? 0) * ranged : 0;
    const chance = Math.max(0, Math.min(100, ((stats.Wits ?? rules.attributeBase) - rules.attributeBase) * wits + bonusChance + rangedCrit));
    const weaponCrit = hit.ability === 'Two-Handed' ? (stats['Two-Handed'] ?? 0) * twoHanded : 0;
    const critical = ((hit.critical ?? 150) + (stats.Scoundrel ?? 0) * scoundrel + weaponCrit
        + (stats['Bonus critical damage (%)'] ?? 0)) / 100;

    const spellChance = magic ? chance * savage / 100 : 0;

    return { elevation, critical, chance: weapon ? chance : spellChance };
}

/**
 * Estimate the unmitigated range for one damage event.
 *
 * @param {object} hit - Damage profile from game stats.
 * @param {object} stats - Selected character stats.
 * @param {object} rules - Edition-specific constants from the game files.
 * @param {object} [resolvedWeapon] - Native weapon endpoints before character bonuses.
 * @returns {object|undefined} Estimated regular and eligible critical ranges.
 */
function estimateDamage(hit, stats, rules, resolvedWeapon) {
    if (!hit || !stats || !rules) {
        return undefined;
    }

    const scale = hit.multiplier / 100;
    const { elevation, critical, chance } = combatModifiers(hit, stats, rules);

    if (hit.mode === 'weaponSkill') {
        const low = stats['Attack minimum'];
        const high = stats['Attack maximum'];

        return Number.isFinite(low) && Number.isFinite(high) && high >= low
            ? { low: Math.round(low * scale * elevation), high: Math.round(high * scale * elevation), element: '', level: stats.Level, elevation }
            : undefined;
    }

    const level = hit.mode === 'weapon' ? Math.max(hit.minimum, stats['Weapon item level'] ?? stats.Level) : stats.Level;

    if (!Number.isInteger(level) || level < 1 || level > 35) {
        return undefined;
    }

    const base = levelDamage(level, rules);
    const attribute = hit.attribute ? ((stats[hit.attribute] ?? rules.attributeBase) - rules.attributeBase) * rules.attributeBoost : 0;
    const ability = hit.dual && stats.Setup === 'dual' ? 'Dual Wielding' : hit.ability;
    const weapon = ability ? (stats[ability] ?? 0) * rules.abilityBoost / 100 : 0;
    const element = (stats[elementalAbility[hit.element]] ?? 0) * (rules.elementBoost[hit.element] ?? 0) / 100;
    const source = hit.armor ? stats[hit.armor] : base;

    if (!Number.isFinite(source)) {
        return undefined;
    }

    const center = source * scale * (1 + (hit.boost ?? 0) / 100) * (1 + attribute + weapon);
    const spread = hit.spread / 200;
    const low = resolvedWeapon ? resolvedWeapon.low * (1 + attribute + weapon) : center * (1 - spread);
    const high = resolvedWeapon ? resolvedWeapon.high * (1 + attribute + weapon) : center * (1 + spread);
    const native = hit.mode === 'spell' || hit.mode === 'armor'
        ? skillPacketRange(Math.round(source), hit.multiplier, hit.spread, 1 + attribute, 100, 100, 0, element * 100)
        : undefined;
    const contextualLow = (native?.low ?? low * (1 + element)) * elevation;
    const contextualHigh = (native?.high ?? high * (1 + element)) * elevation;

    return {
        low: Math.round(contextualLow), high: Math.round(contextualHigh),
        element: hit.element, level, elevation, chance,
        criticalLow: Math.round(contextualLow * critical), criticalHigh: Math.round(contextualHigh * critical),
    };
}

export {
    damageAfterResistance, damageBoostEndpoint, elementalAbility, estimateDamage, levelDamage, offhandEndpoint, recurringWeaponTick, skillPacketRange, targetDamage,
    weaponComponentRange, weaponLevelCenter, weaponLevelComponents, weaponSkillEndpoint,
};
