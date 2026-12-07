import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { test } from 'vitest';

import {
    recurringWeaponTick, skillPacketRange, targetDamage, weaponComponentRange, weaponLevelCenter, weaponLevelComponents, weaponSkillEndpoint,
} from '../../src/damage.js';
import { blockChance, damageTypes, hitChance, hitComponent, mixedTargetDamage, spellCriticalChance } from '../../src/hit.js';
import { redirectedAmount, resolveStrikes, routeDamage } from '../../src/strikes.js';

import { builds } from './builds.js';
import { mapPeImage } from './pe-image.js';
import { createReplay } from './replay.js';

const packets = [
    [0, 100, 10, 1, 100, 100, 0, 0], [6, 100, 10, 1, 100, 100, 0, 5],
    [57, 100, 10, 2, 100, 100, 25, 30], [57, 250, 10, 2.65, 100, 100, -15, 25],
    [200, 20, 5, 1, 100, 100, 0, 0], [388, 70, 10, 1, 100, 100, 15, 35],
    [88, 75, 0, 1.5, 125, 80, 0, 10], [16, 30, 5, 1, 100, 100, 0, 50],
    [103, 155, 15, 1.35, 110, 125, 20, 30], [124, 67, 20, 1.15, 80, 95, -25, -20],
];
const weapons = [
    [1, 1, 0, 0, 100, 0], [80, 100, 0, 0, 70, 0], [71, 108, 17, 0, 125, 15], [57, 62, 0, 30, 100, 30],
    [80, 104, 20, 9, 100, 25], [13, 14, -25, 0, 110, 0], [33, 37, 0, 67, 130, 0], [18, 23, 50, 35, 150, 50],
];
const levels = Array.from({ length: 35 }, (_, index) => index + 1);
const physicalRange = [{ type: 'Physical', low: 1, high: 100, resistance: 0 }];

/**
 * @callback Check
 * @param {string} boundary - Replay stage.
 * @param {unknown} inputs - Fixture input.
 * @param {unknown} actual - Observed replay result.
 * @param {unknown} expected - Expected application or reference result.
 */

/**
 * Read the shipped fixtures used by the Python reference.
 *
 * @param {string} name - Dataset filename without its extension.
 * @returns {object} Data keyed by edition.
 */
function loadData(name) {
    return JSON.parse(readFileSync(new URL(`../../public/data/${name}.json`, import.meta.url), 'utf8'));
}

/**
 * Replay the combat stages and compare them to the application's combat functions.
 *
 * @param {object} replay - An open emulator for this edition.
 * @param {Check} check - Value comparison with a boundary and fixture inputs.
 */
function checkCombat(replay, check) {
    const packetRanges = packets.map((values) => replay.packet(values));

    check('packet-ranges', packets, packetRanges, packets.map((values) => {
        const { low, high } = skillPacketRange(...values);

        return [low, high];
    }));

    const defences = [1, 2, 3, 4, 6, 7, 8, 9, 10].flatMap((kind) =>
        [[0, 0], [25, 70], [200, 200]].map(([physical, magic]) => [kind, physical, magic]));

    for (const value of [1, 37, 108]) {
        for (const adjustment of [-33, 0, 10]) {
            for (const resistance of [-25, 0, 33, 100, 125]) {
                for (const [kind, physical, magic] of defences) {
                    const values = [value, adjustment, resistance, kind, physical, magic];
                    const magicArmour = kind === 4 || kind >= 6 ? magic : 0;
                    const armour = [1, 3].includes(kind) ? physical : magicArmour;

                    check('target', values, replay.target(...values), targetDamage(value, adjustment, resistance, armour, kind === 3 || kind === 4));
                }
            }
        }
    }

    for (const [accuracy, dodge, adjustment] of [[95, 10, 0], [120, -10, -15], [0, 100, 15], [95, 110, 0], [83, 33, 4]]) {
        for (const critical of [0, 1, 10, 33, 100]) {
            for (const [multiplier, bonus] of [[150, 0], [185, 20], [160, -10]]) {
                for (const roll of [0, 1, 9, 10, 32, 33, 85, 86, 99]) {
                    const values = [accuracy, dodge, adjustment, critical, multiplier, bonus, roll];
                    const hit = hitChance(accuracy, dodge, adjustment);
                    const spell = spellCriticalChance(critical, 100);

                    check('hit-critical', values, replay.hit(values),
                        [hit, roll < critical, spell, roll < spell, hitComponent(37, multiplier, bonus), roll >= hit && roll < hit + 10]);
                }
            }
        }
    }

    const mixed = [
        [[25, 1], [30, 3], [28, 4], [25, 6], [10, 8], [9, 2]],
        [[9, 2], [85, 4], [14, 1], [5, 3], [12, 6], [13, 10]],
        [[15, 1], [19, 1], [22, 6], [30, 7], [20, 4]],
    ];

    for (const entries of mixed) {
        for (const physical of [0, 30, 40, 100]) {
            for (const magic of [0, 30, 40, 100]) {
                const { physicalLost, magicLost } = mixedTargetDamage(entries.map(([amount, kind]) => ({
                    amount, type: damageTypes[kind - (kind >= 6 ? 2 : 1)], resistance: 0,
                })), physical, magic, 0);

                check('mixed-armour', [entries, physical, magic], replay.pooledArmour(entries, physical, magic), [physicalLost, magicLost]);
            }
        }
    }

    for (const blocking of [0, 1, 5, 20, 99, 100]) {
        for (let raw = 0; raw < 200; raw += 1) {
            check('shield-block', [blocking, raw], replay.block(blocking, raw), raw % 100 < blockChance(blocking));
        }
    }

    for (const amount of [-111, -5, -1, 0, 1, 5, 33, 74, 111]) {
        for (const guardian of [true, false]) {
            for (const scale of guardian ? [1, 25, 50, 75] : [0.5, 1, 1.5]) {
                const moved = redirectedAmount(amount, scale, guardian);

                check('transfer', [amount, scale, guardian], replay.transfer(amount, scale, guardian),
                    [guardian ? amount - moved : amount, moved === 0 ? 0 : moved]);
            }
        }
    }

    const sequence = [[59, 0, 21, 90], [61, 0, 20, 0], [70, 95, 21, 0], [45, 0, 99, 9], [51, 0, 99, 10]];
    const strikes = resolveStrikes(physicalRange, sequence.map(([amount, hit, block, critical]) => ({ amounts: [amount], hit, block, critical })),
        { hit: 95, block: blockChance(20), chance: 10, multiplier: 150, bonus: 0 },
        { physical: 75, magic: 0, incoming: 0 }, 'low');
    let armour = 75;

    for (const [index, strike] of strikes.entries()) {
        const [amount, hit, block, critical] = sequence[index];
        let outcome = 'Hit';
        let damage = amount;

        if (hit >= 95) {
            outcome = 'Miss';
            damage = 0;
        } else if (replay.block(20, block)) {
            outcome = 'Blocked';
            damage = 0;
        } else if (replay.hit([95, 0, 0, 10, 150, 0, critical])[1]) {
            outcome = 'Critical hit';
            damage += Math.floor(damage / 2);
        }

        const [lost] = replay.pooledArmour([[damage, 1]], armour, 0);

        armour -= lost;
        check('strike-sequence', { hit, block, critical, damageBeforeArmour: damage, lost }, [outcome, damage - lost, armour],
            [strike.outcome, strike.vitality, strike.physical]);
    }
}

/**
 * Compare status and transfer guards, chained damage and target switching.
 *
 * @param {object} replay - An open emulator for this edition.
 * @param {Check} check - Value comparison with a boundary and fixture inputs.
 */
function checkRouting(replay, check) {
    for (const direct of [false, true]) {
        const initial = direct ? 0x4_00_00 : 1;
        const first = replay.shackleFlags(initial, direct);

        check('shackles-initial', [initial, direct], first, initial | 0x4_00);
        const repeat = replay.shackleFlags(first, direct);

        assert.equal(repeat & 0xC_00, 0xC_00);
        check('shackles-stop', [repeat, direct], replay.shackleFlags(repeat, direct), null);
    }

    for (const value of [-27, 0, 1, 37, 111, 203]) {
        check('guardian', [value, 0x4_00_00], replay.directGuardian(value, 0x4_00_00), [value, 6, 0x4_00_00, 17]);
        check('status', [value, 6], replay.statusPacket(value, 6), [value, 6, 0x4_00_00]);
    }

    const targets = [0, 1, 2].map((index) => ({ physical: 0, magic: 0, incoming: 0, resistances: [index * 25] }));
    const packet = [{ type: 'Fire', amount: 111, resistance: 0, slot: 0 }];

    targets[0].redirect = { kind: 'guardian', to: 1, scale: 50 };
    targets[1].redirect = { kind: 'shackles', to: 2, scale: 1 };
    targets[2].redirect = { kind: 'shackles', to: 0, scale: 1 };
    const normal = routeDamage(packet, 0, targets, false);
    const direct = routeDamage(packet, 0, targets, true);

    targets[0].resistances = [125];
    const healing = routeDamage(packet, 0, targets, true);
    const switched = resolveStrikes(physicalRange,
        [{ target: 0, amounts: [50] }, { target: 1, amounts: [35], hit: 76 }, { target: 1, amounts: [50], hit: 75, block: 20 },
            { target: 1, amounts: [42], hit: 75, block: 21, critical: 9 }, { target: 0, amounts: [55] }],
        { hit: 95, accuracy: 95, adjustment: 0, weapon: true, block: 0, chance: 10, multiplier: 150, bonus: 0 },
        { physical: 75, magic: 0, incoming: 0, others: [{ physical: 35, magic: 0, incoming: 0, dodge: 20, blocking: 20, resistances: [0] }] },
        'low',
    ).map(({ index, outcome, vitality, physical }) => [index, outcome, vitality, physical]);

    const [retained, moved] = replay.transfer(111, 50, true);
    const [, copied] = replay.transfer(moved, 1, false);
    const [, returned] = replay.transfer(copied, 1, false);
    const [lastRemain, lastMoved] = replay.transfer(returned, 50, true);

    check('normal-routing', 111, [[1, moved], [2, copied], [1, lastMoved], [0, lastRemain], [0, retained]],
        normal.events.map(({ index, vitality }) => [index, vitality]));

    const [forwarded] = replay.directGuardian(111, 0x4_00_00);
    const firstCopy = replay.target(forwarded, 0, 25, 6, 0, 0).vitality;
    const secondCopy = replay.target(firstCopy, 0, 50, 6, 0, 0).vitality;
    const final = replay.target(secondCopy, 0, 25, 6, 0, 0).vitality;

    check('direct-routing', 111, [[1, firstCopy], [2, secondCopy], [1, final], [0, 0], [0, 0]],
        direct.events.map(({ index, vitality }) => [index, vitality]));
    const amplified = replay.target(forwarded, 0, 125, 6, 0, 0).healing;
    const [forwardedHealing] = replay.directGuardian(-amplified, 0x4_00_00);

    check('healing-routing', forwardedHealing, [[1, replay.target(forwardedHealing, 0, 25, 6, 0, 0).healing], [0, 0]],
        healing.events.map(({ index, healing: amount }) => [index, amount]));

    assert.equal(replay.hit([95, 20, 0, 10, 150, 0, 9])[0], 76);
    check('switched-target-block', [20, 20], replay.block(20, 20), true);
    check('switched-target-block', [20, 21], replay.block(20, 21), false);
    assert.equal(replay.pooledArmour([[63, 1]], 35, 0)[0], 35);
    assert.equal(replay.pooledArmour([[55, 1]], 25, 0)[0], 25);
    check('switched-target-js', null, switched, [[0, 'Hit', 0, 25], [1, 'Miss', 0, 35], [1, 'Blocked', 0, 35],
        [1, 'Critical hit', 28, 0], [0, 'Hit', 30, 0]]);
}

/**
 * Check weapon ranges, endpoints, level selectors and all grouped component fixtures.
 *
 * @param {object} replay - An open emulator for this edition.
 * @param {string} edition - Edition key in the shipped datasets.
 * @param {Check} check - Value comparison with a boundary and fixture inputs.
 */
function checkWeapons(replay, edition, check) {
    const weaponActual = weapons.map((values) => {
        const { range, rolls } = replay.weapon(values);

        for (const { random, width, expected, observed } of rolls) {
            check('weapon-roll', { weapon: values, random, width, expected }, observed, expected);
        }

        return range;
    });

    check('weapon-ranges', weapons, weaponActual, weapons.map(([low, high, boost, percent, skill, ability]) => {
        const range = weaponComponentRange(low, high, boost, percent);

        return [range.low, range.high, recurringWeaponTick(range, ability), weaponSkillEndpoint(range.high, skill)];
    }));

    const rules = loadData('damage')[edition];
    const { center, buildComponent, grouped } = replay.setupLevels(rules);
    const centers = levels.map((level) => [0, 1, 2].map((mode) => center(level, mode)));
    const records = [1, 3, 8, 9, 13, 16, 18, 20, 35].flatMap((level) => [[0, 10], [1, 5], [2, 15]].map(([damage, spread]) =>
        [level, { damage, spread }, buildComponent(level, damage, spread)]));
    const weaponProfiles = [
        [1, { damage: 0, spread: 10, percent: 67, boost: 0, minimum: 1, element: 'Physical', boosts: [] }],
        [13, { damage: 1, spread: 5, percent: 30, boost: 0, minimum: 1, element: 'Fire', boosts: [] }],
        [9, {
            damage: 2, spread: 5, percent: 100, boost: 0, minimum: 1, element: 'Fire',
            boosts: [{ damage: -1, spread: 0, percent: 30, boost: 0, element: 'Fire' }],
        }],
        [20, {
            damage: 0, spread: 15, percent: 105, boost: 20, minimum: 13, element: 'Physical',
            boosts: [{ damage: -1, spread: 0, percent: 9, boost: 0, element: 'Air' }],
        }],
    ];
    const items = loadData('items')[edition];
    const attacks = loadData('attacks')[edition];
    const skills = [...attacks.skills, ...Object.values(attacks.summons).flatMap(({ attacks: moves }) => moves)];
    const unique = new Map();

    for (const { weaponProfile } of [...Object.values(items), ...skills, ...skills.flatMap(({ secondary }) => secondary ?? [])]) {
        if (weaponProfile) {
            const key = JSON.stringify(weaponProfile, (_, value) =>
                value && typeof value === 'object' && !Array.isArray(value)
                    ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]]))
                    : value);

            unique.set(key, weaponProfile);
        }
    }

    for (const profile of unique.values()) {
        weaponProfiles.push(...levels.map((level) => [level, profile]));
    }

    const baseRolls = rules.weaponRolls.filter(({ boost }) => boost);
    const typeRolls = rules.weaponRolls.filter(({ percent }) => percent);

    for (const level of [1, 13, 20, 35]) {
        for (const base of baseRolls) {
            for (const bonus of typeRolls) {
                weaponProfiles.push([level, { damage: 0, spread: 10, percent: 100, boost: 0, minimum: 1, element: 'Physical', boosts: [base, bonus] }]);
            }
        }
    }

    const groupedResults = weaponProfiles.map(([level, profile]) => [level, profile, grouped(profile, level)]);

    for (const [index, observed] of centers.entries()) {
        const level = index + 1;

        check('level-map', level, observed, [0, 1, 2].map((mode) => weaponLevelCenter(level, mode, rules)));
    }

    for (const [level, profile, [low, high]] of records) {
        const element = 'Physical';

        for (const [boost, percent] of [[0, 67], [20, 100], [0, 30]]) {
            const { low: minimum, high: maximum } = weaponComponentRange(low, high, boost, percent);
            const fixture = { ...profile, boost, percent, minimum: 1, element, boosts: [] };

            check('weapon-initializer', [level, fixture], [{ element, low: minimum, high: maximum }], weaponLevelComponents(fixture, level, rules));
        }
    }

    for (const [level, profile, observed] of groupedResults) {
        const expected = weaponLevelComponents(profile, level, rules).sort((a, b) => (a.element || '').localeCompare(b.element || ''));

        check('grouped-weapon', [level, profile], observed, expected);
    }
}

test.each(Object.entries(builds))('%s installed damage instructions agree with the application', async (edition, build) => {
    assert.ok(process.env.DOS2_INSTALL, 'DOS2_INSTALL is required. Run npm run test:native -- "<DOS2 install path>".');
    const image = mapPeImage(readFileSync(join(process.env.DOS2_INSTALL, build.path)), build);
    const replay = await createReplay(image, build);

    try {
        /**
         * Compare one fixture, reporting its native boundary and input on failure.
         *
         * @param {string} boundary - Replay stage.
         * @param {unknown} inputs - Fixture input.
         * @param {unknown} actual - Observed replay result.
         * @param {unknown} expected - Expected application or reference result.
         */
        function check(boundary, inputs, actual, expected) {
            assert.deepEqual(actual, expected, `${edition} ${boundary} ${JSON.stringify(inputs)}`);
        }

        checkCombat(replay, check);
        checkRouting(replay, check);
        checkWeapons(replay, edition, check);
    } finally {
        replay.close();
    }
}, 120_000);
