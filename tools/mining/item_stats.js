import { basename } from 'node:path';

import { decode } from 'html-entities';

import { compare, decodeText, records, startsWithAny, stringsFrom, templatesFrom } from './names.js';

const itemTypes = new Set(['Weapon', 'Armor', 'Shield', 'Potion', 'Object']);
const schools = {
    Warrior: 'Warfare', Ranger: 'Huntsman', Rogue: 'Scoundrel',
    Fire: 'Pyrokinetic', Water: 'Hydrosophist', Air: 'Aerotheurge',
    Earth: 'Geomancer', Death: 'Necromancer', Summoning: 'Summoning', Polymorph: 'Polymorph',
};
const armour = { PhysicalArmor: 'Physical Armour', MagicArmor: 'Magic Armour' };
const abilities = {
    WarriorLore: 'Warfare', RangerLore: 'Huntsman', RogueLore: 'Scoundrel',
    FireSpecialist: 'Pyrokinetic', WaterSpecialist: 'Hydrosophist',
    AirSpecialist: 'Aerotheurge', EarthSpecialist: 'Geomancer',
    Necromancy: 'Necromancer', Summoning: 'Summoning', Polymorph: 'Polymorph',
    DualWielding: 'Dual Wielding', SingleHanded: 'Single-Handed',
    TwoHanded: 'Two-Handed', Ranged: 'Ranged',
};
const attributes = ['Strength', 'Finesse', 'Intelligence', 'Constitution', 'Memory', 'Wits'];
const elements = ['Fire', 'Water', 'Air', 'Earth', 'Poison', 'Physical', 'Piercing'];
const otherModes = ['Public/GameMaster/', 'Public/DOS2_Arena/'];
const weaponAttributes = {
    Bow: 'Finesse', Crossbow: 'Finesse', Dagger: 'Finesse', Spear: 'Finesse',
    Staff: 'Intelligence', Wand: 'Intelligence', Sword: 'Strength', Axe: 'Strength',
    Mace: 'Strength', Club: 'Strength',
};
const signedInteger = /^-?\d+$/u;
const unsignedInteger = /^\d+$/u;
const combatInteger = /^[+-]?\d(?:_?\d)*$/u;
const combatDecimal = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/u;

/**
 * Check for an authored positive integer.
 *
 * @param {string|undefined} value - Stat text.
 * @returns {boolean} Whether the text is a positive integer.
 */
const positive = (value) => /^[1-9]\d*$/u.test(value ?? '');

/**
 * Format an integer with an explicit sign.
 *
 * @param {string} value - Integer stat text.
 * @returns {string} Signed display value.
 */
const signed = (value) => `${Number(value) >= 0 ? '+' : ''}${Number(value)}`;

/**
 * Strip markup and decode escaped player-facing text.
 *
 * @param {string} text - Raw description or label.
 * @returns {string} Display text.
 */
const clean = (text) => decode(text.replaceAll(/<[^>]+>/gu, ''), { scope: 'body' }).replaceAll(/^[| \r\n]+|[| \r\n]+$/gu, '');

/**
 * Order campaign stats after other selected members.
 *
 * @param {string} left - First member path.
 * @param {string} right - Second member path.
 * @returns {number} Sort order.
 */
const memberOrder = (left, right) => Number(left.includes('/DivinityOrigins_')) - Number(right.includes('/DivinityOrigins_'))
    || compare(left, right);
/**
 * Read an authored localization key with a reference fallback.
 *
 * @param {object} fields - Effective stat fields.
 * @param {Map} strings - Localized strings.
 * @param {string} key - Stat field name.
 * @returns {string} Display text.
 */
const localized = (fields, strings, key) => clean(strings.get(fields[key]) || fields[`${key}Ref`] || '');

/**
 * Match the six significant digits and exponent threshold of Python's general format.
 *
 * @param {number} value - Numeric value from the item stats.
 * @returns {string} Display number.
 */
function general(value) {
    const rounded = Number(value.toPrecision(6));

    if (rounded !== 0 && (Math.abs(rounded) < 1e-4 || Math.abs(rounded) >= 1e6)) {
        return rounded.toExponential().replace(/e([+-])(\d)$/u, 'e$10$2');
    }

    return String(rounded);
}

/**
 * Display an authored stat key as a readable label.
 *
 * @param {string} key - Stat key.
 * @returns {string} Display label.
 */
function label(key) {
    return Object.hasOwn(abilities, key) ? abilities[key] : key.replaceAll('_', ' ').replaceAll(/(?<=[a-z])(?=[A-Z])/gu, ' ');
}

/**
 * Read the item, skill and status records in their gameplay precedence order.
 *
 * @param {Map} files - Winning archives by virtual member.
 * @returns {Map} Stat ID to kind, fields and parent.
 */
function readStats(files) {
    const entries = new Map();

    // Campaign stats supersede Shared, while GM and Arena are separate modes.
    for (const member of [...files.keys()].sort(memberOrder)) {
        if (!member.includes('/Stats/Generated/Data/') || startsWithAny(member, otherModes)) {
            continue;
        }

        const kind = basename(member).replace(/\.txt$/u, '');

        if (!itemTypes.has(kind) && !['SkillData', 'StatusData'].includes(kind) && !startsWithAny(kind, ['Skill_', 'Status_'])) {
            continue;
        }

        for (const [key, fields, parent] of records(files.get(member).read(member))) {
            entries.set(key, [kind, fields, parent]);
        }
    }

    return entries;
}

/**
 * Add inherited fields without overwriting the nearest authored value.
 *
 * @param {string} key - Stat ID.
 * @param {Map} entries - Stat records.
 * @returns {object} Effective stat fields.
 */
function inherited(key, entries) {
    const fields = {};
    const seen = new Set();

    while (entries.has(key) && !seen.has(key)) {
        seen.add(key);

        const [, own, parent] = entries.get(key);

        for (const [field, value] of Object.entries(own)) {
            if (!Object.hasOwn(fields, field)) {
                Object.defineProperty(fields, field, { value, enumerable: true });
            }
        }

        key = parent;
    }

    return fields;
}

/**
 * Read the integer fields shared by weapon profiles and damage components.
 *
 * @param {string} stat - Weapon stat ID.
 * @param {object} fields - Effective weapon stats.
 * @returns {object} Damage values with authored defaults.
 */
function weaponDamageValues(stat, fields) {
    return {
        damage: combatValue(fields.Damage?.trim() ?? '0', `${stat}.Damage`),
        spread: combatValue(fields['Damage Range']?.trim() ?? '0', `${stat}.Damage Range`),
        percent: combatValue(fields.DamageFromBase?.trim() ?? '0', `${stat}.DamageFromBase`),
        boost: combatValue(fields.DamageBoost?.trim() ?? '0', `${stat}.DamageBoost`),
    };
}

/**
 * Read weapon damage components and the native level-map inputs.
 *
 * @param {string} stat - Weapon stat ID.
 * @param {object} fields - Weapon stats.
 * @param {Map} entries - Stat records.
 * @returns {object|null} Weapon profile.
 */
function weaponProfile(stat, fields, entries) {
    const damage = fields.Damage ?? '0';
    const spread = fields['Damage Range'] ?? '0';

    if (!signedInteger.test(damage) || !unsignedInteger.test(spread)) {
        return null;
    }

    const boosts = [];

    for (const key of (fields.Boosts ?? '').split(/[;,]/u)) {
        if (entries.get(key)?.[0] !== 'Weapon') {
            continue;
        }

        const boost = inherited(key, entries);

        if (['DamageFromBase', 'Damage', 'DamageBoost'].some((field) => positive(boost[field]))) {
            boosts.push({
                element: boost['Damage Type'] ?? null,
                ...weaponDamageValues(key, boost),
            });
        }
    }

    return {
        ...weaponDamageValues(stat, fields),
        minimum: combatValue(fields.MinLevel?.trim() ?? '1', `${stat}.MinLevel`),
        element: fields['Damage Type'] ?? null,
        boosts,
    };
}

/**
 * Validate a required combat number before it can reach the datasets.
 *
 * @param {string|undefined} raw - Authored numeric text.
 * @param {string} key - Source field for diagnostics.
 * @param {RegExp} [format] - Accepted numeric format.
 * @returns {number} Finite number.
 */
function combatValue(raw, key, format = combatInteger) {
    const number = Number(raw?.replaceAll('_', ''));

    if (!format.test(raw) || !Number.isFinite(number)) {
        const detail = raw === undefined ? 'missing' : JSON.stringify(raw);

        throw new Error(`Invalid combat value for ${key}: ${detail}`);
    }

    return number;
}

/**
 * Extract the combat constants, statuses and roll profiles used by the damage model.
 *
 * @param {Map} files - Winning stats archives.
 * @returns {object} Edition damage rules.
 */
function damageRules(files) {
    const dataMember = 'Public/Shared/Stats/Generated/Data/Data.txt';
    const constants = new Map([...decodeText(files.get(dataMember).read(dataMember))
        .matchAll(/key "([^"]+)","([^"\r\n]*)"/gu)].map(([, key, value]) => [key, value]));

    /**
     * Read a required constant from the shared Data.txt file.
     *
     * @param {string} key - Constant name.
     * @param {RegExp} [format] - Accepted numeric format.
     * @returns {number} Combat constant.
     */
    const readConstant = (key, format = combatDecimal) => combatValue(constants.get(key), `${dataMember} / ${key}`, format);
    const entries = readStats(files);
    const statuses = Object.fromEntries(['Flesh_Sacrifice', 'Burning', 'Wet']
        .map((key) => [key, inherited(`Stats_${key}`, entries)]));
    const weaponRolls = [];
    const deltaMember = 'Public/Shared/Stats/Generated/DeltaModifier.txt';
    const modifiers = decodeText(files.get(deltaMember).read(deltaMember));

    for (const block of modifiers.split(/new deltamod "[^"]+"/u).slice(1)) {
        const params = Object.fromEntries([...block.matchAll(/param "([^"]+)" "([^"]+)"/gu)].map(([, key, value]) => [key, value]));
        const tier = params.BoostType;

        if (params.ModifierType !== 'Weapon' || !['BaseUncommon', 'BaseRare', 'BaseEpic', 'Normal', 'Legendary'].includes(tier)) {
            continue;
        }

        for (const [, key] of block.matchAll(/new boost "([^"]+)"/gu)) {
            if (key.startsWith('_Boost_Weapon_Damage_')) {
                const boost = weaponProfile(key, inherited(key, entries), entries);

                if (boost && (boost.percent || boost.boost)) {
                    weaponRolls.push({
                        tier,
                        kind: params.WeaponType ?? null,
                        hands: params.Handedness ?? null,
                        level: combatValue(params.MinLevel?.trim() ?? '1', `${deltaMember} / ${key}.MinLevel`),
                        ...boost,
                    });
                }
            }
        }
    }

    const onslaught = /Attack (\d+) times/u.exec(inherited('Target_Flurry', entries).DescriptionRef);

    return {
        weaponRolls,
        combatStatuses: {
            flesh: combatValue(statuses.Flesh_Sacrifice.DamageBoost?.trim(), 'Stats_Flesh_Sacrifice.DamageBoost'),
            guardian: combatValue(inherited('GUARDIAN_ANGEL', entries).DamagePercentage?.trim(), 'GUARDIAN_ANGEL.DamagePercentage'),
            target: Object.fromEntries(['Burning', 'Wet'].map((name) => [name, Object.fromEntries(elements
                .filter((kind) => Object.hasOwn(statuses[name], `${kind}Resistance`))
                .map((kind) => [kind, combatValue(statuses[name][`${kind}Resistance`].trim(), `Stats_${name}.${kind}Resistance`)]))])),
        },
        onslaughtHits: combatValue(onslaught?.[1], 'Target_Flurry.DescriptionRef attack count'),
        strikeCounts: {
            MultiStrike_BlinkStrike: combatValue(inherited('MultiStrike_BlinkStrike', entries).MaxAttacks?.trim(), 'MultiStrike_BlinkStrike.MaxAttacks'),
            Projectile_Multishot: combatValue(inherited('Projectile_Multishot', entries).AmountOfTargets?.trim(), 'Projectile_Multishot.AmountOfTargets'),
        },
        vitality: [readConstant('VitalityStartingAmount'), readConstant('VitalityLinearGrowth'), readConstant('VitalityExponentialGrowth')],
        leaps: ['First', 'Second', 'Third', 'Fourth'].map((key) => [readConstant(`${key}VitalityLeapLevel`), readConstant(`${key}VitalityLeapGrowth`)]),
        ratio: [readConstant('VitalityToDamageRatio'), readConstant('VitalityToDamageRatioGrowth')],
        attributeBase: readConstant('AttributeBaseValue', signedInteger),
        attributeBoost: readConstant('DamageBoostFromAttribute'),
        abilityBoost: readConstant('CombatAbilityDamageBonus'),
        highGround: [readConstant('HighGroundBaseDamageBonus'), readConstant('SkillAbilityHighGroundBonusPerPoint')],
        lowGround: readConstant('LowGroundBaseDamagePenalty'),
        offhand: readConstant('DualWieldingDamagePenalty'),
        throwWeight: readConstant('DamageToThrownWeightRatio'),
        unstable: readConstant('UnstableDamagePercentage'),
        shackles: readConstant('Shackles Of Pain Damage Modifier'),
        critical: [readConstant('CriticalBonusFromWits'), readConstant('SkillAbilityCritMultiplierPerPoint'), readConstant('CombatAbilityCritMultiplierBonus'),
            readConstant('TalentViolentMagicCriticalChancePercent'), readConstant('CombatAbilityCritBonus')],
        summonBoost: readConstant('SkillAbilitySummonsStatsPerPoint'),
        lifeSteal: readConstant('SkillAbilityLifeStealPerPoint'),
        weaponLevel: [readConstant('ExpectedDamageBoostFromWeaponAbilityPerLevel'), readConstant('ExpectedDamageBoostFromAttributePerLevel'),
            readConstant('ExpectedDamageBoostFromSkillAbilityPerLevel'), readConstant('MonsterDamageBoostPerLevel')],
        elementBoost: Object.fromEntries([
            ['Fire', 'Fire'], ['Poison', 'PoisonAndEarth'], ['Earth', 'PoisonAndEarth'],
            ['Air', 'Air'], ['Water', 'Water'], ['Physical', 'Physical'],
        ].map(([element, school]) => [element, readConstant(`SkillAbility${school}DamageBoostPerPoint`)])),
    };
}

/**
 * Format item attribute, ability and resistance bonuses in display order.
 *
 * @param {object} fields - Effective item stats.
 * @param {boolean} consumable - Whether this item uses potion stat keys.
 * @returns {Array<string>} Ordered item bonuses.
 */
function bonuses(fields, consumable = false) {
    const lines = [];

    for (const key of attributes) {
        const value = fields[consumable ? key : `${key}Boost`];

        if (signedInteger.test(value) && Number(value)) {
            lines.push(`${signed(value)} ${key}`);
        }
    }

    if (!consumable) {
        for (const [key, title] of Object.entries(abilities)) {
            const value = fields[key];

            if (signedInteger.test(value) && Number(value)) {
                lines.push(`${signed(value)} ${title}`);
            }
        }
    }

    for (const element of elements) {
        const value = fields[consumable ? `${element}Resistance` : element];

        if (signedInteger.test(value) && Number(value)) {
            lines.push(`${signed(value)}% ${element} resistance`);
        }
    }

    for (const [key, title, unit] of [
        ['AccuracyBoost', 'accuracy', '%'], ['DodgeBoost', 'dodging', '%'],
        ['CriticalChance', 'critical chance', '%'], ['Initiative', 'initiative', ''],
        ['MagicArmorBoost', 'magic armour', '%'], ['ArmorBoost', 'physical armour', '%'],
        ['VitalityBoost', 'maximum vitality', '%'],
    ]) {
        const value = fields[key];

        if (signedInteger.test(value) && Number(value)) {
            lines.push(`${signed(value)}${unit} ${title}`);
        }
    }

    return lines;
}

/**
 * Read skill and status localization records.
 *
 * @param {Map} files - Winning stat members.
 * @param {Map} english - English content by handle.
 * @returns {Map} Localized stat text.
 */
function skillStrings(files, english) {
    const strings = new Map();

    for (const member of [...files.keys()].sort(memberOrder)) {
        if (/_(?:Description|DisplayName)\.lsb$/u.test(member) && member.includes('/Localization/Stats/') && !startsWithAny(member, otherModes)) {
            for (const [key, value] of stringsFrom(files.get(member).read(member), english)) {
                strings.set(key, value);
            }
        }
    }

    return strings;
}

/**
 * Resolve skill text placeholders using stable or scaling stat descriptions.
 *
 * @param {object} fields - Effective skill stats.
 * @param {Map} entries - Stat records.
 * @param {Map} strings - Localized stat text.
 * @returns {string} Display description.
 */
function skillText(fields, entries, strings) {
    const text = localized(fields, strings, 'Description');
    const params = (fields.StatsDescriptionParams ?? '').split(';');

    return text.replaceAll(/\[(\d+)\]/gu, (match, number, offset) => {
        const param = params[Number(number) - 1] ?? '';
        const trailing = text.slice(offset + match.length);

        if (['Damage', 'WeaponDamage'].includes(param) || (startsWithAny(param, ['Weapon:', 'Skill:']) && param.endsWith(':Damage'))) {
            const element = fields.DamageType;
            const damage = element && element !== 'None' ? `scaling ${element.toLowerCase()}` : 'scaling';

            return /^\s+damage\b/iu.test(trailing) ? damage : `${damage} damage`;
        }

        let value = fields[param];
        const parts = param.split(':');

        if (param.startsWith('Potion:') && parts.length === 3) {
            const [, status, stat] = parts;

            if (['Armor', 'MagicArmor', 'Vitality', 'Damage'].includes(stat)) {
                return 'a scaling amount';
            }

            value = inherited(status, entries)[stat];
        }

        if (value && /^-?\d+(?:\.\d+)?$/u.test(value)) {
            const unit = /(?:Radius|Distance)$/u.test(param) && !/^\s*m\b/u.test(trailing) ? ' m' : '';

            return value + unit;
        }

        return /^\s*(?:m\s+)?radius/u.test(trailing) ? 'variable' : 'a variable amount';
    }).replaceAll('variablem radius', 'variable radius');
}

/**
 * Describe authored status applications.
 *
 * @param {string} properties - Semicolon-delimited skill or item properties.
 * @param {Map} entries - Stat records.
 * @param {Map} strings - Localized stat text.
 * @returns {Array<string>} Ordered status effects.
 */
function statusLines(properties, entries, strings) {
    const effects = [];

    for (const part of properties.split(';')) {
        const match = /^(?:(SELF|TARGET):)?([A-Z][A-Z_0-9]+),(\d+(?:\.\d+)?),([1-9]\d*)(?:\.0+)?$/u.exec(part.trim());

        if (!match || !entries.get(match[2])?.[0].startsWith('Status')) {
            continue;
        }

        const [, target, key, chance, duration] = match;
        const status = inherited(key, entries);
        const fallback = label(key.toLowerCase().replaceAll(/(?<![a-z])[a-z]/gu, (character) => character.toUpperCase()));
        const name = clean(strings.get(status.DisplayName) || status.DisplayNameRef || fallback);
        const turns = duration === '1' ? 'turn' : 'turns';
        let line = `Applies ${name}${target === 'SELF' ? ' to the caster' : ''} for ${duration} ${turns}`;

        if (Number(chance) !== 100) {
            line += ` (${general(Number(chance))}% chance)`;
        }

        if (Object.hasOwn(armour, status.SavingThrow)) {
            line += ` · Resisted by ${armour[status.SavingThrow]}`;
        }

        effects.push(line);
    }

    return effects;
}

/**
 * Extract secondary damage driven by status weapon stats.
 *
 * @param {string} properties - Semicolon-delimited skill properties.
 * @param {Map} entries - Stat records.
 * @param {Map} strings - Localized stat text.
 * @returns {Array} Secondary damage entries.
 */
function secondaryDamage(properties, entries, strings) {
    const effects = [];

    for (const part of properties.split(';')) {
        const match = /^(?:(?:SELF|TARGET):)?(?:OnHit:)?([A-Z][A-Z_0-9]+),(\d+(?:\.\d+)?),(\d+)(?:\.0+)?$/u.exec(part.trim());

        if (!match) {
            continue;
        }

        const [, key, chance, turns] = match;
        const status = inherited(key, entries);
        const damage = inherited(status.DamageStats, entries);

        if (status.DamageEvent && damage['Damage Type'] && positive(damage.DamageFromBase)) {
            effects.push({
                name: localized(status, strings, 'DisplayName'),
                event: status.DamageEvent,
                turns: Number(turns),
                chance: Number(chance),
                element: damage['Damage Type'],
                multiplier: Number(damage.DamageFromBase),
                spread: unsignedInteger.test(damage['Damage Range']) ? Number(damage['Damage Range']) : null,
                weaponProfile: weaponProfile(status.DamageStats, damage, entries),
            });
        }
    }

    return effects;
}

/**
 * Join summon templates to their skill sets and equipment.
 *
 * @param {Map} virtual - Winning virtual members.
 * @param {Map} entries - Stat records.
 * @param {Map} english - English content by handle.
 * @param {Map} strings - Localized stat text.
 * @returns {object} Loadouts by summon template ID.
 */
function summonLoadouts(virtual, entries, english, strings) {
    const sets = new Map();
    const equipment = new Map();
    const characters = new Map();

    for (const [member, archive] of virtual) {
        if (!startsWithAny(member, ['Public/Shared/', 'Public/DivinityOrigins_'])) {
            continue;
        }

        if (member.endsWith('/SkillSet.txt') || member.endsWith('/Equipment.txt')) {
            const isSkill = member.endsWith('/SkillSet.txt');
            const text = decodeText(archive.read(member));
            const pattern = isSkill ? /add skill "([^"]+)"/gu : /add equipment entry "([^"]+)"/gu;

            for (const section of text.split(isSkill ? 'new skillset ' : 'new equipment ').slice(1)) {
                const name = /^"([^"]+)"/u.exec(section);

                if (name) {
                    (isSkill ? sets : equipment).set(name[1], [...section.matchAll(pattern)].map((match) => match[1]));
                }
            }
        } else if (member.includes('/RootTemplates/') && member.endsWith('.lsf')) {
            for (const row of templatesFrom(archive.read(member), english, 'character')) {
                characters.set(row.MapKey, row);
            }
        }
    }

    /**
     * Build a summon attack from a weapon or spell.
     *
     * @param {string} name - Attack name.
     * @param {object} fields - Effective attack stats.
     * @param {string} [weaponStat] - Underlying stat ID of a basic weapon attack.
     * @returns {object} Summon attack metadata.
     */
    const attack = (name, fields, weaponStat) => {
        const weapon = weaponStat !== undefined;
        const multiplier = fields[weapon ? 'DamageFromBase' : 'Damage Multiplier'];
        const spread = fields['Damage Range'];

        return {
            name,
            element: fields[weapon ? 'Damage Type' : 'DamageType'] ?? null,
            multiplier: positive(multiplier) ? Number(multiplier) : null,
            basic: weapon,
            weapon: fields.UseWeaponDamage === 'Yes',
            spread: !weapon && unsignedInteger.test(spread) ? Number(spread) : null,
            weaponProfile: weapon ? weaponProfile(weaponStat, fields, entries) : null,
            description: weapon ? '' : skillText(fields, entries, strings),
            secondary: secondaryDamage(fields.SkillProperties ?? '', entries, strings),
        };
    };

    const loadouts = new Map();

    for (const [guid, character] of characters) {
        if (!character.Name?.startsWith('Summons_')) {
            continue;
        }

        const attacks = [];

        for (const entry of equipment.get(character.Equipment) ?? []) {
            if (entries.get(entry)?.[0] === 'Weapon') {
                attacks.push(attack('Basic attack', inherited(entry, entries), entry));
            }
        }

        for (const skill of sets.get(character.SkillSet) ?? []) {
            const fields = inherited(skill, entries);
            const name = localized(fields, strings, 'DisplayName');

            if (name) {
                attacks.push(attack(name, fields));
            }
        }

        if (attacks.length) {
            loadouts.set(guid, { name: character.DisplayName || 'Summon', attacks });
        }
    }

    return Object.fromEntries(loadouts);
}

/**
 * Describe an attack, spell, or ability granted by an item.
 *
 * @param {string} skillId - Skill stat ID.
 * @param {object} fields - Effective skill stats.
 * @param {Map} entries - Stat records.
 * @param {Map} strings - Localized stat text.
 * @param {object} sprites - Icon map for the edition.
 * @param {string} kind - Relationship to the item.
 * @param {object} item - Effective item stats.
 * @returns {object} Skill metadata.
 */
function describeSkill(skillId, fields, entries, strings, sprites, kind, item) {
    const info = { name: localized(fields, strings, 'DisplayName'), kind, id: skillId };
    const sprite = sprites[(fields.Icon ?? '').toLowerCase()];
    const description = skillText(fields, entries, strings);
    const itemCast = kind === 'Casts skill';

    if (sprite) {
        info.sprite = sprite;
    }

    if (description) {
        info.description = description;
    }

    if (itemCast && unsignedInteger.test(item.UseAPCost)) {
        info.itemAP = Number(item.UseAPCost);
    }

    for (const [stat, key] of [['ActionPoints', 'ap'], ['Magic Cost', 'source'], ['Memory Cost', 'memory'], ['Cooldown', 'cooldown']]) {
        if (unsignedInteger.test(fields[stat])) {
            info[key] = Number(fields[stat]);
        }
    }

    if (Object.hasOwn(schools, fields.Ability)) {
        info.school = schools[fields.Ability];
    }

    const multiplier = fields['Damage Multiplier'];
    const element = fields.DamageType ?? null;
    const spread = fields['Damage Range'];
    const params = fields.StatsDescriptionParams ?? '';
    const weapon = fields.UseWeaponDamage === 'Yes';
    const grenade = fields.ProjectileType === 'Grenade';

    if (positive(multiplier) && params.split(';').includes('Damage')) {
        const ranged = ['Projectile', 'ProjectileStrike'].includes(fields.SkillType);
        const armourSource = {
            SourceShieldPhysicalArmor: 'Shield physical armour',
            SourceCurrentPhysicalArmor: 'Current physical armour',
        }[fields.Damage];
        const attribute = {
            Target_TentacleLash: 'Strength',
            Projectile_LaunchOilBlob: 'Strength',
            Shout_PetrifyingVisage: 'Strength',
            Projectile_Chloroform: 'Finesse',
        }[skillId];
        const hit = { multiplier: Number(multiplier), element };

        if (weapon) {
            info.hit = { mode: 'weaponSkill', ...hit, ranged };
        } else if (unsignedInteger.test(spread)) {
            const spell = elements.includes(element) && !fields.Damage
                && (['Fire', 'Water', 'Air', 'Earth', 'Death'].includes(fields.Ability) || grenade);

            if (armourSource) {
                info.hit = { mode: 'armor', ...hit, spread: Number(spread), armor: armourSource, ranged };
            } else if (spell) {
                info.hit = { mode: 'spell', ...hit, spread: Number(spread), attribute: grenade ? null : 'Intelligence', ranged };
            } else if (attribute) {
                info.hit = { mode: 'spell', ...hit, spread: Number(spread), attribute, ranged };
            }
        }
    }

    const facts = [];

    for (const req of (fields.MemorizationRequirements ?? '').split(';')) {
        const match = /^([A-Za-z]+) ([1-9]\d*)$/u.exec(req.trim());

        if (match) {
            facts.push(`${itemCast ? 'To learn: ' : 'Requires '}${label(match[1])} ${match[2]}`);
        }
    }

    for (const [stat, name] of [['TargetRadius', 'Range'], ['AreaRadius', 'Area radius'], ['ExplodeRadius', 'Blast radius']]) {
        const value = fields[stat];

        if (/^\d+(?:\.\d+)?$/u.test(value) && Number(value) > 0) {
            facts.push(`${name}: ${general(Number(value))} m`);
        }
    }

    if (fields.AddWeaponRange === 'Yes') {
        facts.push('Uses equipped weapon range');
    }

    if (weapon) {
        facts.push('Damage scales with the equipped weapon');
    } else if (params.startsWith('Damage') || positive(multiplier)) {
        facts.push('Damage amount depends on the caster or item');
    }

    const properties = fields.SkillProperties ?? '';
    const effects = statusLines(properties, entries, strings);
    const secondary = secondaryDamage(properties, entries, strings);
    const surfaces = [...properties.matchAll(/(?:^|;)CreateSurface,([\d.]+),([\d.]*),([A-Za-z_]+)/gu)];

    if (facts.length) {
        info.facts = facts;
    }

    if (effects.length) {
        info.effects = effects;
    }

    if (secondary.length) {
        info.secondary = secondary;
    }

    if (surfaces.length) {
        info.surfaces = surfaces.filter(([, , , surface]) => surface !== 'None')
            .map(([, radius, turns, surface]) => ({ name: label(surface), radius: Number(radius), turns: turns ? Number(turns) : null }));
    }

    if (skillId !== 'Summon_Incarnate') {
        const grants = new Map();

        for (const [, statusId] of properties.matchAll(/\b(INF_[A-Z_]+),100,-1/gu)) {
            const status = inherited(statusId, entries);

            for (const granted of (status.Skills ?? '').split(';').filter(Boolean)) {
                const skill = inherited(granted, entries);
                const name = localized(skill, strings, 'DisplayName');

                if (name) {
                    grants.set(name, {
                        name,
                        element: skill.DamageType ?? null,
                        weapon: skill.UseWeaponDamage === 'Yes',
                        multiplier: positive(skill['Damage Multiplier']) ? Number(skill['Damage Multiplier']) : null,
                        spread: unsignedInteger.test(skill['Damage Range']) ? Number(skill['Damage Range']) : null,
                        description: skillText(skill, entries, strings),
                        secondary: secondaryDamage(skill.SkillProperties ?? '', entries, strings),
                    });
                }
            }
        }

        if (grants.size) {
            info.grantsAttacks = [...grants.values()];
        }
    }

    if (fields.SkillType === 'Summon') {
        info.summonTemplates = [...new Set([fields.Template, fields.TemplateAdvanced].filter(Boolean))];
    }

    if (positive(fields.ProjectileCount) && Number(fields.ProjectileCount) > 1) {
        info.projectiles = Number(fields.ProjectileCount);
    }

    if (positive(multiplier)) {
        info.coefficient = { percent: Number(multiplier), element };

        if (unsignedInteger.test(spread) && !weapon) {
            info.coefficient.spread = Number(spread);
        }
    }

    if (fields.Damage) {
        info.damageSource = fields.Damage;
    }

    return info;
}

/**
 * Join Dreamer Pipe story rules to their effective statuses and stat bonuses.
 *
 * @param {Map} virtual - Winning virtual members.
 * @param {import('./names.js').Lookup} lookup - Item resolver with templates.
 * @param {Map} entries - Stat records.
 * @param {Map} strings - Localized stat text.
 * @returns {Map} Herbmix effects by stat ID.
 */
function herbmixEffects(virtual, lookup, entries, strings) {
    const suffix = '/Story/RawFiles/Goals/RC_DW_DreamerHole.txt';
    const member = [...virtual.keys()].find((key) => key.startsWith('Mods/DivinityOrigins_') && key.endsWith(suffix));
    const effects = new Map();

    if (!member) {
        return effects;
    }

    const archive = virtual.get(member);
    const script = decodeText(archive.read(member));
    const duration = /RealProduct\(([\d.]+),_PotentModifier,_Duration\)/u.exec(script);
    const multipliers = new Map([...script.matchAll(/DB_RC_DW_Herbmix(_Potent)?\((?:_,)?_HerbmixTemplate,_Effect\)\s+THEN\s+PROC_Herbmix_Effect\(_Character,_Effect,([\d.]+)\);/gu)]
        .map(([, potent, multiplier]) => [potent ?? '', multiplier]));

    for (const [, potent, template, statusId] of script.matchAll(/^DB_RC_DW_Herbmix(_Potent)?\((?:"[^"]+",)?"[^"]+_([\da-f-]{36})","(HERBMIX_[A-Z]+)"\);/gmu)) {
        const item = lookup.templates.get(template)?.Stats;
        const multiplier = multipliers.get(potent ?? '');
        const status = inherited(statusId, entries);

        if (!item || !duration || !multiplier || !status.StatsId) {
            continue;
        }

        const fields = inherited(status.StatsId, entries);
        const lines = bonuses(fields, true);

        for (const [field, caption] of [['APStart', 'starting AP'], ['APRecovery', 'AP recovery per turn']]) {
            if (positive(fields[field])) {
                lines.push(`${signed(fields[field])} ${caption}`);
            }
        }

        lines.push(`Duration: ${general(Number(duration[1]) * Number(multiplier))} seconds`);
        effects.set(item, {
            name: localized(status, strings, 'DisplayName'),
            lines,
            source: `${basename(archive.path)} / ${member} · ${statusId}`,
        });
    }

    return effects;
}

/**
 * Choose the player-facing item type from its stat kind and catalog category.
 *
 * @param {string} kind - Stat kind.
 * @param {object} fields - Effective item stats.
 * @param {string} category - Catalog category.
 * @returns {string} Item type label.
 */
function itemType(kind, fields, category) {
    if (kind === 'Weapon') {
        return label(fields.WeaponType ?? 'Weapon') + (fields.IsTwoHanded === 'Yes' ? ' · Two-handed' : '');
    }

    if (fields.Slot && kind === 'Armor') {
        return `Armour · ${label(fields.Slot)}`;
    }

    const categories = { Food: 'Food', Potions: 'Potion', Arrows: 'Arrow', Grenades: 'Grenade', Runes: 'Rune', Scrolls: 'Scroll', Skillbooks: 'Skillbook' };

    if (Object.hasOwn(categories, category)) {
        return categories[category];
    }

    return ({ Armor: 'Armour', Potion: 'Consumable' }[kind] ?? kind) || 'Crafted item';
}

/**
 * Extract the weapon level inputs and damage model parameters.
 *
 * @param {object} info - Item metadata to populate.
 * @param {string} stat - Weapon stat ID.
 * @param {object} fields - Effective weapon stats.
 * @param {Map} entries - Stat records.
 */
function weaponDetails(info, stat, fields, entries) {
    const element = fields['Damage Type'];

    if (element) {
        info.damage = element;
    }

    info.scales = 'Damage varies with the item level and character.';

    const profile = weaponProfile(stat, fields, entries);
    const kind = fields.WeaponType;
    const twoHanded = fields.IsTwoHanded === 'Yes';

    if (profile) {
        info.weaponProfile = profile;
        info.weaponKind = kind ?? null;
        info.weaponHands = twoHanded ? '2' : '1';
    }

    const attribute = weaponAttributes[kind];

    if (attribute && elements.includes(element) && positive(fields.DamageFromBase) && unsignedInteger.test(fields['Damage Range'])) {
        const bow = kind === 'Bow' || kind === 'Crossbow';
        let ability = twoHanded ? 'Two-Handed' : 'Single-Handed';

        if (bow) {
            ability = 'Ranged';
        }

        info.hit = {
            mode: 'weapon',
            element,
            multiplier: profile?.percent ?? combatValue(fields.DamageFromBase, `${stat}.DamageFromBase`),
            spread: profile?.spread ?? combatValue(fields['Damage Range'], `${stat}.Damage Range`),
            attribute,
            ability,
            boost: profile?.boost ?? combatValue((fields.DamageBoost || '0').trim(), `${stat}.DamageBoost`),
            minimum: profile?.minimum ?? combatValue((fields.MinLevel || '1').trim(), `${stat}.MinLevel`),
            critical: combatValue((fields.CriticalDamage || '150').trim(), `${stat}.CriticalDamage`),
            ranged: bow || kind === 'Wand',
            dual: !bow && !twoHanded,
        };
    }
}

/**
 * Build the ordered item bonus, requirement, handling and rune groups.
 *
 * @param {object} info - Item metadata to populate.
 * @param {string} stat - Item stat ID.
 * @param {string} kind - Item stat kind.
 * @param {object} fields - Effective item stats.
 * @param {Map} entries - Stat records.
 * @param {Map} strings - Localized stat text.
 * @param {object} effect - Optional Dreamer Pipe effect.
 */
function itemGroups(info, stat, kind, fields, entries, strings, effect) {
    const groups = {};
    const equipment = ['Weapon', 'Armor', 'Shield'].includes(kind);
    const potion = kind === 'Potion';
    const stats = equipment || potion ? bonuses(fields, potion) : [];

    if (equipment && positive(fields.CriticalDamage)) {
        stats.unshift(`${fields.CriticalDamage}% critical damage`);
    }

    if (potion) {
        const vitality = fields.VitalityPercentage;

        if (signedInteger.test(vitality) && Number(vitality)) {
            stats.unshift(`${Number(vitality) > 0 ? 'Restores' : 'Removes'} ${Math.abs(Number(vitality))}% vitality`);
        } else if (positive(fields.Vitality)) {
            stats.unshift('Restores vitality');
        }

        if (positive(fields.Armor)) {
            stats.push('Grants physical armour');
        }

        if (positive(fields.MagicArmor)) {
            stats.push('Grants magic armour');
        }

        if (positive(fields.Duration)) {
            stats.push(`Duration: ${fields.Duration} turns`);
        } else if (stat === 'Quest_BlackRoseElixir' && fields.Duration === '-1') {
            stats.push('Duration: No turn limit');
        }
    }

    stats.push(...statusLines(fields.ExtraProperties ?? '', entries, strings));

    if (stats.length) {
        groups['Bonuses & effects'] = stats;
    }

    if (effect) {
        groups['Dreamer Pipe effects'] = effect.lines;
    }

    const requirements = [];

    for (const req of (fields.Requirements ?? '').split(';')) {
        const match = /^([A-Za-z]+) ([1-9]\d*)$/u.exec(req.trim());

        if (match) {
            requirements.push(`${label(match[1])} ${match[2]}`);
        }
    }

    if (requirements.length) {
        groups.Requirements = requirements;
    }

    const handling = [];

    for (const [field, caption] of [['AttackAPCost', 'AP per attack'], ['UseAPCost', 'AP to use'], ['Durability', 'durability']]) {
        if (positive(fields[field])) {
            handling.push(`${fields[field]} ${caption}`);
        }
    }

    if (positive(fields.WeaponRange)) {
        handling.push(`${general(Number(fields.WeaponRange) / 100)} m weapon range`);
    }

    const slots = fields.RuneSlots ?? fields.RuneSlots_V1;

    if (positive(slots)) {
        handling.push(`${slots} rune ${slots === '1' ? 'slot' : 'slots'}`);
        const socket = kind === 'Weapon' ? 'Weapon' : ({ Breast: 'Armour', Amulet: 'Amulet' }[fields.Slot] ?? null);

        info.sockets = { count: Number(slots), socket };
    }

    if (handling.length) {
        groups['Item properties'] = handling;
    }

    for (const [field, slot] of [['RuneEffectWeapon', 'Weapon'], ['RuneEffectUpperbody', 'Armour'], ['RuneEffectAmulet', 'Amulet']]) {
        const runeStats = entries.get(fields[field])?.[1];

        if (!runeStats) {
            continue;
        }

        const effects = bonuses(runeStats);
        const damage = slot === 'Weapon' && positive(runeStats.DamageFromBase) && runeStats['Damage Type'];

        if (damage) {
            effects.unshift(`+${runeStats.DamageFromBase}% damage as ${runeStats['Damage Type']}`);
        }

        if (effects.length) {
            groups[`Socketed in ${slot.toLowerCase()}`] = effects;

            const rune = {
                effects,
                attributes: Object.fromEntries(attributes.filter((key) => signedInteger.test(runeStats[`${key}Boost`]))
                    .map((key) => [key, Number(runeStats[`${key}Boost`])])),
            };

            if (damage) {
                rune.damage = { percent: Number(runeStats.DamageFromBase), element: runeStats['Damage Type'] };
            }

            (info.rune ??= {})[slot] = rune;
        }
    }

    if (Object.keys(groups).length) {
        info.groups = groups;
    }
}

/**
 * Extract player-facing metadata for catalog items and combat skills.
 *
 * @param {Array} rows - Recipes for this edition.
 * @param {Map} files - Winning stat members.
 * @param {import('./names.js').Lookup} lookup - Item resolver and metadata.
 * @param {object} sprites - Icon map for the edition.
 * @param {Map} catalog - Catalog entries in registration order.
 * @param {Map} virtual - Winning virtual members.
 * @returns {{items: object, attacks: object}} Edition item and combat datasets.
 */
function itemDetails(rows, files, lookup, sprites, catalog, virtual) {
    const entries = readStats(files);
    const strings = skillStrings(files, lookup.english);
    const pipeEffects = herbmixEffects(virtual, lookup, entries, strings);

    for (const recipe of rows) {
        if (recipe.ingredients.some(({ id }) => id === 'QUEST_DreamerPipe')) {
            for (const { id } of recipe.ingredients) {
                if (pipeEffects.has(id)) {
                    recipe.scriptedEffect = pipeEffects.get(id);
                }
            }
        }
    }

    const items = new Map();
    const keySkills = new Set();

    for (const [key, record] of catalog) {
        const stat = record.stat ?? key;
        const kind = entries.get(stat)?.[0] ?? '';
        const fields = inherited(stat, entries);
        const type = itemType(kind, fields, record.category);
        const info = { type };

        if (kind === 'Weapon') {
            weaponDetails(info, stat, fields, entries);
        } else if (kind === 'Armor' || kind === 'Shield') {
            info.scales = 'Armour values vary with the item level.';
        }

        if (fields.DamageType) {
            info.damage = fields.DamageType;
        }

        itemGroups(info, stat, kind, fields, entries, strings, pipeEffects.get(stat));

        const skills = [];
        const templateSkills = lookup.useSkills.get(key) ?? lookup.useSkills.get(stat) ?? [];

        for (const keySkill of new Set([...(fields.Skills ?? '').split(/[;,]/u), ...templateSkills])) {
            if (keySkill && entries.has(keySkill)) {
                const skill = inherited(keySkill, entries);
                let relation = type === 'Skillbook' ? 'Teaches skill' : 'Casts skill';

                if (['Weapon', 'Armor', 'Shield'].includes(kind)) {
                    relation = 'Grants skill';
                }

                const skillInfo = describeSkill(keySkill, skill, entries, strings, sprites, relation, fields);

                if (skillInfo.name) {
                    skills.push(skillInfo);
                    keySkills.add(keySkill);
                }
            }
        }

        if (skills.length) {
            info.skills = skills;
        }

        const description = clean(lookup.descriptions.get(key) ?? lookup.descriptions.get(stat) ?? '');

        if (description) {
            info.description = description;
        }

        if (positive(fields.Weight)) {
            info.weight = general(Number(fields.Weight) / 1_000);
        }

        if (positive(fields.Value)) {
            info.value = Number(fields.Value);
        }

        if (fields.Unique === '1' || fields.Unique === 'Yes') {
            info.rarity = 'Unique';
        }

        items.set(key, info);
    }

    const summons = summonLoadouts(virtual, entries, lookup.english, strings);
    const skills = [];

    for (const [key, [kind]] of entries) {
        if (!kind.startsWith('Skill') || /_(?:Enemy|GM)|_-\d+$/u.test(key)) {
            continue;
        }

        const fields = inherited(key, entries);

        if (!keySkills.has(key) && (!fields.MemorizationRequirements || /_Quest_|_Incarnate/u.test(key))) {
            continue;
        }

        const skill = describeSkill(key, fields, entries, strings, sprites, 'Skill', {});

        if (skill.name && ['coefficient', 'secondary', 'summonTemplates', 'grantsAttacks', 'surfaces']
            .some((field) => Object.hasOwn(skill, field))) {
            skills.push(skill);
        }
    }

    skills.sort((left, right) => compare(left.name.toLowerCase(), right.name.toLowerCase()) || compare(left.id, right.id));

    return { items: Object.fromEntries(items), attacks: { skills, summons } };
}

export {
    damageRules,
    inherited,
    itemDetails,
    itemTypes,
    label,
    readStats,
};
