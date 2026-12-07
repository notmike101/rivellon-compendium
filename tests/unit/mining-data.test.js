import { Buffer } from 'node:buffer';

import { expect, test } from 'vitest';

import { buildCatalog } from '../../tools/mining/catalog.js';
import { damageRules, inherited, readStats } from '../../tools/mining/item_stats.js';
import { lootSources } from '../../tools/mining/loot.js';
import { encodeAcquisition } from '../../tools/mining/mine.js';
import { priorityFiles, records, resolver } from '../../tools/mining/names.js';
import { placements } from '../../tools/mining/placements.js';
import { storySources } from '../../tools/mining/story_sources.js';

/**
 * Make an in-memory archive index with exact member bytes.
 *
 * @param {string} path - Archive filename.
 * @param {number} priority - Archive priority.
 * @param {object} members - Virtual member paths and contents.
 * @returns {object} Archive fixture.
 */
function archive(path, priority, members) {
    const entries = new Map(Object.entries(members));

    return {
        path,
        priority,
        entries,
        /**
         * Read the fixture member as raw data.
         *
         * @param {string} member - Virtual member path.
         * @returns {Buffer} Fixture bytes.
         */
        read: (member) => Buffer.from(entries.get(member)),
    };
}

/**
 * Build one GameObjects node with an item and a float32 position.
 *
 * @returns {Buffer} Minimal extended LSF v3 fixture.
 */
function placedItem() {
    const keys = ['GameObjects', 'Type', 'Stats', 'Name', 'CanBePickedUp', 'Position'];
    const prefix = Buffer.alloc(6);

    prefix.writeUInt32LE(1);
    prefix.writeUInt16LE(keys.length, 4);

    const strings = Buffer.concat([prefix, ...keys.map((key) =>
        Buffer.concat([Buffer.from([key.length, 0]), Buffer.from(key)]))]);
    const node = Buffer.alloc(16);

    node.writeInt32LE(-1, 4);
    node.writeInt32LE(-1, 8);

    const position = Buffer.alloc(12);

    position.writeFloatLE(2.5);
    position.writeFloatLE(-1.5, 8);

    const values = [Buffer.from('item\0'), Buffer.from('Object_A\0'), Buffer.from('Test object\0'), Buffer.from([1]), position];
    const attributes = Buffer.alloc(16 * values.length);
    let offset = 0;

    for (const [index, raw] of values.entries()) {
        const start = index * 16;

        attributes.writeUInt32LE(index + 1, start);
        attributes.writeUInt32LE(raw.length * 64 + [22, 22, 22, 19, 12][index], start + 4);
        attributes.writeInt32LE(index < values.length - 1 ? index + 1 : -1, start + 8);
        attributes.writeUInt32LE(offset, start + 12);
        offset += raw.length;
    }

    const header = Buffer.alloc(52);

    header.write('LSOF');
    header.writeUInt32LE(3, 4);
    header.writeUInt32LE(strings.length, 12);
    header.writeUInt32LE(node.length, 20);
    header.writeUInt32LE(attributes.length, 28);
    header.writeUInt32LE(offset, 36);
    header.writeUInt32LE(1, 48);

    return Buffer.concat([header, strings, node, attributes, ...values]);
}

test('reads the first new record after a UTF-8 BOM', () => {
    const raw = Buffer.from('\uFEFFnew entry "Object_A"\r\nusing "Parent"\r\ndata "Damage" "4"\r\n');

    expect([...records(raw)]).toEqual([['Object_A', { Damage: '4' }, 'Parent']]);
});

test('rejects malformed UTF-8 in a stat record', () => {
    const raw = Buffer.concat([Buffer.from('new entry "Object_A"\ndata "Name" "'), Buffer.from([0xC3]), Buffer.from('"\n')]);

    expect(() => [...records(raw)]).toThrow(/UTF-8/iu);
});

const englishMember = 'Localization/English/english.xml';

test('decodes uppercase hexadecimal XML character references', () => {
    const pak = archive('English.pak', 0, {
        [englishMember]: '<contentList><content contentuid="h"> &#xAB;Name&#xBB; </content></contentList>',
    });

    expect(resolver('fixture', [pak]).english.get('h')).toBe(' «Name» ');
});

test('keeps literal comment markers in CDATA and reads direct localization entries', () => {
    const pak = archive('English.pak', 0, {
        [englishMember]: '<contentList><content contentuid="h">A<!--real--><![CDATA[<!--literal-->]]><b>B</b>C</content>'
            + '<group><content contentuid="nested">Excluded</content></group></contentList>',
    });

    expect([...resolver('fixture', [pak]).english]).toEqual([['h', 'A<!--literal-->BC']]);
});

test('rejects an unescaped ampersand in English localization XML', () => {
    const pak = archive('English.pak', 0, {
        [englishMember]: '<contentList><content contentuid="h">Salt & Pepper</content></contentList>',
    });

    expect(() => resolver('fixture', [pak])).toThrow(/English localization XML/iu);
});

const combatConstants = [
    'VitalityStartingAmount', 'VitalityLinearGrowth', 'VitalityExponentialGrowth',
    ...['First', 'Second', 'Third', 'Fourth'].flatMap((leap) => [`${leap}VitalityLeapLevel`, `${leap}VitalityLeapGrowth`]),
    'VitalityToDamageRatio', 'VitalityToDamageRatioGrowth', 'AttributeBaseValue', 'DamageBoostFromAttribute',
    'CombatAbilityDamageBonus', 'HighGroundBaseDamageBonus', 'SkillAbilityHighGroundBonusPerPoint',
    'LowGroundBaseDamagePenalty', 'DualWieldingDamagePenalty', 'DamageToThrownWeightRatio', 'UnstableDamagePercentage',
    'Shackles Of Pain Damage Modifier', 'CriticalBonusFromWits', 'SkillAbilityCritMultiplierPerPoint',
    'CombatAbilityCritMultiplierBonus', 'TalentViolentMagicCriticalChancePercent', 'CombatAbilityCritBonus',
    'SkillAbilitySummonsStatsPerPoint', 'SkillAbilityLifeStealPerPoint', 'ExpectedDamageBoostFromWeaponAbilityPerLevel',
    'ExpectedDamageBoostFromAttributePerLevel', 'ExpectedDamageBoostFromSkillAbilityPerLevel', 'MonsterDamageBoostPerLevel',
    ...['Fire', 'PoisonAndEarth', 'Air', 'Water', 'Physical'].map((school) => `SkillAbility${school}DamageBoostPerPoint`),
];

/**
 * Build a damage rule input with one overridden constant or status value.
 *
 * @param {string} key - Combat constant to override.
 * @param {string|undefined} value - Authored value, or undefined for an absent key.
 * @param {string} [flesh] - Flesh Sacrifice damage bonus.
 * @returns {Map} Winning fixture stat members.
 */
function combatFiles(key, value, flesh = '1') {
    const constants = combatConstants.filter((name) => name !== key || value !== undefined)
        .map((name) => `key "${name}","${name === key ? value : '1'}"`).join('\n');

    return priorityFiles([archive('Shared.pak', 0, {
        'Public/Shared/Stats/Generated/Data/Data.txt': constants,
        'Public/Shared/Stats/Generated/DeltaModifier.txt': '',
        'Public/Shared/Stats/Generated/Data/StatusData.txt':
            `new entry "Stats_Flesh_Sacrifice"\ndata "DamageBoost" "${flesh}"\nnew entry "GUARDIAN_ANGEL"\ndata "DamagePercentage" "1"\n`,
        'Public/Shared/Stats/Generated/Data/SkillData.txt': [
            'new entry "Target_Flurry"\ndata "DescriptionRef" "Attack 1 times"',
            'new entry "MultiStrike_BlinkStrike"\ndata "MaxAttacks" "1"',
            'new entry "Projectile_Multishot"\ndata "AmountOfTargets" "1"',
        ].join('\n'),
    })]);
}

test.each([
    ['AttributeBaseValue', undefined],
    ['AttributeBaseValue', '1.5'],
    ['VitalityLinearGrowth', '1.2.3'],
])('rejects missing or invalid combat constant %s with value %s', (key, value) => {
    expect(() => damageRules(combatFiles(key, value))).toThrow(key);
});

test('rejects an invalid required combat status integer', () => {
    expect(() => damageRules(combatFiles('AttributeBaseValue', '1', ''))).toThrow('Stats_Flesh_Sacrifice.DamageBoost');
});

test('returns an unknown lookup ID as itself with no icon', () => {
    const lookup = resolver('fixture', []);

    expect(lookup('unknown-id')).toBe('unknown-id');
    expect(lookup.icon('unknown-id')).toBeUndefined();
});

test('selects an entire patch file, breaking equal priority by archive order', () => {
    const member = 'Public/Shared/Stats/Generated/Data/Object.txt';
    const base = archive('Shared.pak', 0, { [member]: 'new entry "BaseOnly"\n' });
    const earlier = archive('Patch1.pak', 7, { [member]: 'new entry "EarlierOnly"\n' });
    const winner = archive('Patch2.pak', 7, { [member]: 'new entry "WinnerOnly"\n' });
    const entries = readStats(priorityFiles([earlier, base, winner]));

    expect([...entries.keys()]).toEqual(['WinnerOnly']);
});

test('resolves child stats first with campaign priority over Shared and ignores Arena', () => {
    const shared = 'Public/Shared/Stats/Generated/Data/Object.txt';
    const campaign = 'Public/DivinityOrigins_Fixture/Stats/Generated/Data/Object.txt';
    const arena = 'Public/DOS2_Arena/Stats/Generated/Data/Object.txt';
    const files = priorityFiles([archive('Game.pak', 0, {
        [campaign]: 'new entry "Child"\nusing "Parent"\ndata "Damage" "4"\n',
        [shared]: 'new entry "Child"\ndata "Damage" "1"\nnew entry "Parent"\ndata "Damage" "2"\ndata "Weight" "50"\n',
        [arena]: 'new entry "Parent"\ndata "Weight" "600"\n',
    })]);

    expect(inherited('Child', readStats(files))).toEqual({ Damage: '4', Weight: '50' });
});

test('rounds placement coordinates to even at positive and negative ties', () => {
    const member = 'Mods/DivinityOrigins_Fixture/Levels/FJ_FortJoy_Main/Items/Items.lsf';
    const files = priorityFiles([archive('Origins.pak', 0, { [member]: placedItem() })]);
    const lookup = resolver('fixture', []);

    expect(placements(files, lookup).items.get('Object_A')).toEqual([{
        kind: 'Found',
        region: 'Fort Joy',
        name: 'Test object',
        detail: 'Placed item · X 2, Z -2',
        source: `Origins.pak / ${member}`,
    }]);
});

test('emits a reduced fraction for a simple loot row and keeps the qualified odds', () => {
    const member = 'Public/Shared/Stats/Generated/TreasureTable.txt';
    const stats = 'Public/Shared/Stats/Generated/Data/Object.txt';
    const files = priorityFiles([archive('Shared.pak', 0, {
        [member]: 'new treasuretable "Loot"\nnew subtable "1,1"\nobject category "I_Object_A",2,0,0,0,0,0,0,0\nobject category "I_Object_B",1,0,0,0,0,0,0,0\n',
        [stats]: 'new entry "Object_A"\nnew entry "Object_B"\n',
    })]);
    const [source] = lootSources(files, new Map(), {}).get('Object_A');

    expect(source.detail).toContain('2/3 of listed row weight if one proportional draw uses all listed rows. World drop chance is unknown');
});

test('recovers a story handoff with its authored action line', () => {
    const guid = '12345678-abcd-abcd-abcd-123456789012';
    const member = 'Mods/DivinityOrigins_Fixture/Story/RawFiles/Goals/FTJ_Quest.txt';
    const files = priorityFiles([archive('Origins.pak', 0, {
        [member]: `IF\nObjectFlagSet("FTJ_GivesGift",_Player,_)\nAND DB_IsPlayer(_Player)\nTHEN\nItemTemplateAddTo("Gift_${guid}",_Player,1,1);\n`,
    })]);
    const lookup = { templates: new Map([[guid, {}]]), statsModules: new Map() };

    expect(storySources(files, lookup).get(guid)).toEqual([{
        kind: 'Reward',
        name: 'Gives Gift',
        region: 'Fort Joy',
        detail: 'Scripted handoff on FTJ_GivesGift.',
        source: `Origins.pak / ${member}:5`,
    }]);
});

test('registers crafted results and encodes their sorted sources before owners', () => {
    const rows = [{ category: 'Food', ingredients: [], results: [{ id: 'Object_A', name: 'Apple' }] }];
    const lookup = resolver('fixture', []);
    const sources = new Map([['Object_A', [
        { kind: 'Reward', name: 'Quest', region: 'Reaper’s Coast' },
        { kind: 'Found', name: 'Apple', region: 'Fort Joy' },
    ]]]);
    const catalog = buildCatalog(rows, new Map(), lookup, {}, [sources], {});
    const catalogs = { Classic: catalog };
    const owners = { Classic: new Map([['Table', [{ kind: 'Found', name: 'Chest', region: 'Fort Joy' }]]]) };
    const acquisition = encodeAcquisition(catalogs, owners);

    expect(acquisition).toEqual({
        strings: [null, 'Found', 'Apple', 'Fort Joy', 'Reward', 'Quest', 'Reaper\'s Coast', 'Chest'],
        owners: { Classic: { Table: [[1, 7, 3, 0, 0, 0]] } },
    });
    expect(catalog.get('Object_A')).toEqual({
        id: 'Object_A',
        name: 'Apple',
        category: 'Food',
        sources: [[1, 2, 3, 0, 0, 0], [4, 5, 6, 0, 0, 0]],
    });
});
