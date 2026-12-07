import { basename, posix } from 'node:path';

import { itemTypes, readStats } from './item_stats.js';
import { compare, decodeText, lsf, nulString, translatedString } from './names.js';

const guidPattern = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const callPattern = /^(\w+)\s*\((.*)\)\s*(;?)$/u;
const commentPattern = /"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu;
const argPattern = /\s*((?:"(?:\\.|[^"\\])*"|[^,"])+)\s*(?:,|$)/gu;
const giftPattern = /\b(?:Rewards?|Gives?|Gift|Receive|Received|Recieved)\b/iu;
const playerSpeaker = 'e0d1ff71-04a8-4340-ae64-9684d846eb83';
const regions = {
    TUT: 'Merryweather',
    FTJ: 'Fort Joy',
    RC: 'Reaper’s Coast',
    COS: 'Nameless Isle',
    ARX: 'Arx',
    VUL02: 'Reaper’s Coast',
    CON02: 'Reaper’s Coast',
};
const captionPrefixes = new Set(['GLO', 'LV', 'DW', 'DF', 'GY', 'FL', 'SW', 'MIL', 'OIL', 'BF', 'UT', 'WH']);
const conditionsSections = ['IF', 'PROC', 'QRY'];
const sections = ['INITSECTION', 'KBSECTION', 'EXITSECTION', ...conditionsSections];
const eventCalls = ['DB_GiveItemToEvent', 'DB_GiveItemToEventWithClear'];
const placedFields = new Set(['MapKey', 'TemplateName', 'Stats', 'DisplayName', 'Name']);

/**
 * Identify modules carrying authored campaign story.
 *
 * @param {string} module - Module name.
 * @returns {boolean} Whether to mine this module.
 */
const campaign = (module) => ['Shared', 'Shared_DOS', 'ArmorSets'].includes(module) || module.startsWith('DivinityOrigins_');

/**
 * Extract the trailing GUID from a story reference.
 *
 * @param {string} value - Story reference.
 * @returns {string|undefined} Canonical object identifier.
 */
const guid = (value) => guidPattern.exec(value)?.[0].toLowerCase();

/**
 * Read a quoted story argument.
 *
 * @param {string} value - Raw argument.
 * @returns {string} Literal argument, or an empty string.
 */
const literal = (value) => value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : '';

/**
 * Strip comments while keeping authored line numbers.
 *
 * @param {string} value - Script text.
 * @returns {string} Text with comments removed.
 */
const clean = (value) => value.replaceAll(commentPattern, (match) => match.startsWith('"') ? match : '\n'.repeat(match.split('\n').length - 1));

/**
 * Compare exact lists of story arguments.
 *
 * @param {Array<string>} args - Parsed arguments.
 * @param {Array<string>} expected - Required arguments.
 * @returns {boolean} Whether every argument matches.
 */
const sameArgs = (args, expected) => args.length === expected.length && expected.every((value, index) => value === args[index]);

/**
 * Find a condition with an exact call and argument list.
 *
 * @param {Array} conditions - Parsed conditions.
 * @param {string} call - Required call name.
 * @param {Array<string>} expected - Required arguments.
 * @returns {boolean} Whether a matching condition exists.
 */
const hasCondition = (conditions, call, expected) =>
    conditions.some(([name, args]) => name === call && sameArgs(args, expected));

/**
 * Turn a story identifier into a label without its region prefixes.
 *
 * @param {string} value - Story identifier.
 * @returns {string} Display label.
 */
function caption(value) {
    const parts = value.split('_');

    while (parts.length > 1 && (Object.hasOwn(regions, parts[0].toUpperCase()) || captionPrefixes.has(parts[0]))) {
        parts.shift();
    }

    return parts.join(' ').replaceAll(/(?<=[a-z])(?=[A-Z])/gu, ' ').trim();
}

/**
 * Parse a goal's initial facts and rule groups, preserving source line numbers.
 *
 * @param {import('node:buffer').Buffer} blob - Raw story goal.
 * @yields {Array} Conditions and actions for a rule.
 */
function* groupsFrom(blob) {
    let conditions = [];
    let actions = [];
    let section;

    for (const [index, raw] of clean(decodeText(blob)).split(/\r\n?|\n/u).entries()) {
        const line = raw.trim().replace(/^AND /u, '').trimStart();

        if (sections.includes(line)) {
            if (actions.length) {
                yield [conditions, actions];
            }

            conditions = [];
            actions = [];
            section = line;
        } else if (line === 'THEN' && conditionsSections.includes(section)) {
            section = 'THEN';
        } else {
            const match = callPattern.exec(line);

            if (match) {
                const [, name, rawArgs, terminator] = match;
                const args = [...rawArgs.matchAll(argPattern)].map(([, arg]) => arg.trim().replace(/^\(\w+\)\s*/u, ''));

                if (conditionsSections.includes(section) && !terminator) {
                    conditions.push([name, args]);
                } else if ((section === 'INITSECTION' || section === 'THEN') && terminator) {
                    actions.push([index + 1, name, args]);
                }
            }
        }
    }

    if (actions.length) {
        yield [conditions, actions];
    }
}

/**
 * Read story-facing identifiers and names from a GameObjects member.
 *
 * @param {import('node:buffer').Buffer} blob - Placed item or character member.
 * @param {Map} english - English content by handle.
 * @yields {object} Placed object with a map key.
 */
function* placedObjects(blob, english) {
    const layout = lsf(blob);

    if (!layout) {
        return;
    }

    for (const { name, attribute } of layout.nodes) {
        if (name !== 'GameObjects') {
            continue;
        }

        const row = {};

        for (const [field, kind, raw] of layout.attributes(attribute, placedFields)) {
            if (kind === 28 && field === 'DisplayName') {
                row[field] = translatedString(raw, english).replaceAll(/^[| ]+|[| ]+$/gu, '');
            } else if (kind === 22 || kind === 23) {
                row[field] = nulString(raw);
            }
        }

        if (row.MapKey) {
            yield row;
        }
    }
}

/**
 * Read character-scoped flags set by dialog nodes.
 *
 * @param {string} text - LSJ dialog JSON.
 * @yields {Array} Flag and speaker GUID.
 */
function* dialogFlags(text) {
    const { dialog = {} } = JSON.parse(text).save.regions;
    const speakers = new Map((dialog.speakerlist ?? []).flatMap((group) =>
        (group.speaker ?? []).map((speaker) => [Number(speaker.index.value), speaker.list.value.toLowerCase()])));

    const nodes = (dialog.nodes ?? []).flatMap((group) => group.node ?? []);

    for (const node of nodes) {
        const groups = (node.setflags ?? []).flatMap((rules) => rules.flaggroup ?? []);

        for (const flags of groups) {
            if (flags.type.value !== 'Character') {
                continue;
            }

            for (const flag of flags.flag ?? []) {
                if (flag.value.value === 1) {
                    yield [flag.name.value, speakers.get(flag.paramval.value)];
                }
            }
        }
    }
}

/**
 * Read the goals, placed objects and treasure links in story precedence order.
 *
 * @param {Map} files - Winning archives by virtual member.
 * @param {Map} english - English content by handle.
 * @returns {object} Story inputs indexed by name or identifier.
 */
function storyInputs(files, english) {
    const goals = new Map();
    const placements = new Map();
    const tables = new Map();
    const members = [...files].sort(([left, a], [right, b]) => a.priority - b.priority
        || Number(left.includes('/DivinityOrigins_')) - Number(right.includes('/DivinityOrigins_')) || compare(left, right));

    for (const [member, pak] of members) {
        const parts = member.split('/');

        if (parts.length < 3 || !campaign(parts[1])) {
            continue;
        }

        if (member.includes('/Story/RawFiles/Goals/') && member.endsWith('.txt')) {
            goals.set(member, [...groupsFrom(pak.read(member))]);
        } else if (['Levels', 'Globals'].includes(parts[2]) && ['Items', 'Characters'].includes(parts.at(-2)) && member.endsWith('.lsf')) {
            for (const row of placedObjects(pak.read(member), english)) {
                placements.set(row.MapKey.toLowerCase(), [row, member]);
            }
        } else if (member.endsWith('/Stats/Generated/TreasureTable.txt')) {
            const data = clean(decodeText(pak.read(member)));

            for (const block of data.split(/^new treasuretable /mu).slice(1)) {
                const header = /^"([^"]+)"/u.exec(block);

                if (header) {
                    const entries = [...block.matchAll(/^object category "([IT]_[^"]+)",[ \t]*[1-9]\d*,/gmu)].map((match) => match[1]);

                    tables.set(header[1], [entries, member]);
                }
            }
        }
    }

    return { goals, placements, tables };
}

/**
 * Find dialog evidence for story gifts and trade, keyed by flag and dialog.
 *
 * @param {Map} files - Winning archives by virtual member.
 * @param {Map} goals - Parsed goals.
 * @returns {object} Dialog member evidence.
 */
function dialogEvidence(files, goals) {
    const giftFlags = new Set();

    for (const groups of goals.values()) {
        for (const [conditions, actions] of groups) {
            for (const [call, args] of conditions) {
                if (call === 'ObjectFlagSet' && args.length && giftPattern.test(caption(literal(args[0])))) {
                    giftFlags.add(literal(args[0]));
                }
            }

            for (const [, call, args] of actions) {
                if (eventCalls.includes(call) && args.length === 2 && giftPattern.test(caption(literal(args[1])))) {
                    giftFlags.add(literal(args[1]));
                }
            }
        }
    }

    const tokens = [...new Set([...giftFlags, 'StartTrade'])].map((flag) => flag.replaceAll(/[.*+?^$(){}|[\]\\]/gu, '\\$&'));
    const dialogToken = new RegExp(`"(?:${tokens.join('|')})"`, 'u');
    const playerFlags = new Map();
    const tradeDialogs = new Map();

    for (const member of [...files.keys()].sort(compare)) {
        if (!member.includes('/Story/Dialogs/') || !member.endsWith('.lsj') || !campaign(member.split('/')[1])) {
            continue;
        }

        const text = decodeText(files.get(member).read(member));

        if (!dialogToken.test(text)) {
            continue;
        }

        for (const [flag, speaker] of dialogFlags(text)) {
            if (speaker !== playerSpeaker) {
                continue;
            }

            if (giftFlags.has(flag)) {
                if (!playerFlags.has(flag)) {
                    playerFlags.set(flag, member);
                }
            } else if (flag === 'StartTrade') {
                const dialog = posix.parse(member).name;

                if (!tradeDialogs.has(dialog)) {
                    tradeDialogs.set(dialog, member);
                }
            }
        }
    }

    return { playerFlags, tradeDialogs };
}

/**
 * Recover explicit scripted rewards, stock, handoffs and generated drops.
 *
 * @param {Map} files - Winning archives by virtual member.
 * @param {import('./names.js').Lookup} lookup - Name resolver and item metadata.
 * @returns {Map} Acquisition sources by item ID or root template GUID.
 */
export function storySources(files, lookup) {
    const { goals, placements, tables } = storyInputs(files, lookup.english ?? new Map());
    const result = new Map();

    if (!goals.size) {
        return result;
    }

    const { templates, statsModules } = lookup;
    const stats = statsModules ?? new Set([...readStats(files)].filter(([, [kind]]) => itemTypes.has(kind)).map(([key]) => key));
    const { playerFlags, tradeDialogs } = dialogEvidence(files, goals);
    /**
     * Format the winning archive, member and optional line as evidence.
     *
     * @param {string} member - Archive member.
     * @param {number} [line] - Story line number.
     * @returns {string} Source citation.
     */
    const source = (member, line) => `${basename(files.get(member).path)} / ${member}${line ? `:${line}` : ''}`;
    /**
     * Recover the specific item stat or template cited by story.
     *
     * @param {string} ref - Placed item reference.
     * @returns {Array} Item ID and placement member if resolved.
     */
    const placedItem = (ref) => {
        const [row, member] = placements.get(guid(ref)) ?? [{}];
        const template = guid(row.TemplateName ?? '');
        const stat = row.Stats;

        if (stats.has(stat)) {
            if (row.DisplayName && stat.startsWith('Gen_') && templates.get(template)?.Stats !== stat) {
                return [];
            }

            return [stat, member];
        }

        return templates.has(template) ? [template, member] : [];
    };

    /**
     * Resolve the authored name and evidence of a story actor.
     *
     * @param {string} ref - Placed actor reference.
     * @returns {Array} Actor name and placement member.
     */
    const actor = (ref) => {
        const [row, member] = placements.get(guid(ref)) ?? [{}];

        return [row.DisplayName, member];
    };

    /**
     * Append a distinct story source for an item.
     *
     * @param {string} key - Item identifier.
     * @param {string} kind - Acquisition kind.
     * @param {string} name - Source name.
     * @param {string|undefined} region - Campaign region.
     * @param {string} detail - Source detail.
     * @param {...string} evidence - Evidence in source order.
     */
    const add = (key, kind, name, region, detail, ...evidence) => {
        if (!key) {
            return;
        }

        const row = { kind, name, detail, source: [...new Set(evidence)].join(' | ') };

        if (region) {
            row.region = region;
        }

        if (!result.has(key)) {
            result.set(key, []);
        }

        const sources = result.get(key);

        if (!sources.some((old) => old.kind === kind && old.name === name && old.detail === detail && old.region === region)) {
            sources.push(row);
        }
    };

    /**
     * Follow direct item and nested table links within a story action.
     *
     * @param {string} table - Treasure table identifier.
     * @param {Array} seen - Table IDs on this route.
     * @yields {Array} Item ID and chain of table sources.
     */
    function* tableItems(table, seen = []) {
        if (seen.includes(table)) {
            return;
        }

        const [entries, member] = tables.get(table) ?? [[]];

        for (const entry of entries) {
            const key = entry.slice(2);

            if (entry.startsWith('I_')) {
                if (stats.has(key)) {
                    yield [key, [source(member)]];
                }
            } else {
                for (const [item, evidence] of tableItems(key, [...seen, table])) {
                    yield [item, [source(member), ...evidence]];
                }
            }
        }
    }

    const eventHandlers = new Map();

    for (const [member, groups] of goals) {
        if (posix.parse(member).name !== '_GLOBAL_ItemEvents') {
            continue;
        }

        for (const [conditions, actions] of groups) {
            if (!hasCondition(conditions, 'ObjectFlagSet', ['_Event', '_Char', '_'])) {
                continue;
            }

            for (const [call, args] of conditions) {
                if (!eventCalls.includes(call) || !sameArgs(args, ['_Item', '_Event'])) {
                    continue;
                }

                const transfers = actions.filter(([, action, target]) =>
                    action === 'ItemToInventory' && sameArgs(target.slice(0, 2), ['_Item', '_Char']));

                for (const [line] of transfers) {
                    eventHandlers.set(call, source(member, line));
                }
            }
        }
    }

    for (const [member, groups] of goals) {
        const goal = posix.parse(member).name;

        if (/debug|^_?test|^_QA/iu.test(goal)) {
            continue;
        }

        const region = regions[goal.split('_')[0].toUpperCase()];
        let backupDispatch;
        let loharDispatch;

        for (const [conditions, actions] of groups) {
            for (const [line, call, args] of actions) {
                if (!backupDispatch && call === 'ItemTemplateAddTo' && sameArgs(args.slice(0, 2), ['_RewardTemplate', '_Player'])
                    && hasCondition(conditions, 'DB_GLO_SourcePointSecondaryReward', ['_NPC', '_RewardTemplate'])) {
                    backupDispatch = source(member, line);
                }

                if (!loharDispatch && call === 'PROC_RC_DW_LoharFinished' && args.length
                    && conditions.some(([name, params]) => name === 'DialogGetInvolvedPlayer' && sameArgs(params.slice(2, 3), args))) {
                    loharDispatch = source(member, line);
                }
            }
        }

        for (const [conditions, actions] of groups) {
            if (conditions.some(([name]) => name === 'TextEventSet')) {
                continue;
            }

            const playerVars = new Set();
            const flags = new Map();
            const deaths = new Set();
            const dialog = conditions.find(([name, args]) => name === 'DialogEnded' && args.length);

            for (const [name, args] of conditions) {
                if (name === 'DB_IsPlayer' && args.length) {
                    playerVars.add(args[0]);
                } else if (name === 'DialogGetInvolvedPlayer' && args.length > 2) {
                    playerVars.add(args[2]);
                } else if (name === 'ObjectFlagSet' && args.length > 1 && giftPattern.test(caption(literal(args[0])))) {
                    flags.set(args[1], literal(args[0]));
                } else if ((name === 'CharacterDying' || name === 'CharacterDied') && args.length && guid(args[0])) {
                    deaths.add(guid(args[0]));
                }
            }

            for (const [line, call, args] of actions) {
                if (args.length < 2) {
                    continue;
                }

                const [first, second] = args;
                const evidence = source(member, line);

                if (call === 'CharacterSetCustomTradeTreasure') {
                    const [name, actorMember] = actor(first);

                    if (name) {
                        const table = literal(second);

                        for (const [key, chain] of tableItems(table)) {
                            add(key, 'Purchased', name, region, `Conditional stock from ${table}. Treasure rolls and level rules apply.`,
                                evidence, source(actorMember), ...chain);
                        }
                    }
                } else if (call === 'DB_GLO_SourcePointSecondaryReward' && backupDispatch) {
                    const [name, actorMember] = actor(first);
                    const key = guid(literal(second));

                    if (name && templates.has(key)) {
                        add(key, 'Reward', name, 'Reaper’s Coast', 'Backup reward at maximum Source capacity.',
                            evidence, backupDispatch, source(actorMember));
                    }
                } else if (eventCalls.includes(call)) {
                    const flag = literal(second);

                    if (playerFlags.has(flag) && eventHandlers.has(call)) {
                        const [key, itemMember] = placedItem(first);

                        if (key) {
                            add(key, 'Reward', caption(flag), region, `Dialogue handoff on ${flag}.`,
                                evidence, eventHandlers.get(call), source(playerFlags.get(flag)), source(itemMember));
                        }
                    }
                } else if (call === 'ItemTemplateAddTo' || call === 'ItemToInventory') {
                    const template = call === 'ItemTemplateAddTo' ? guid(literal(first)) : undefined;
                    const [key, itemMember] = call === 'ItemTemplateAddTo'
                        ? [templates.has(template) ? template : undefined]
                        : placedItem(first);
                    const itemEvidence = itemMember ? [source(itemMember)] : [];
                    const flag = flags.get(second);

                    if (flag && (playerVars.has(second) || /^(?:CHARACTERGUID_)?S_Player_/u.test(second)
                        || (second.startsWith('_') && playerFlags.has(flag)))) {
                        const dialogSource = playerFlags.has(flag) ? [source(playerFlags.get(flag))] : [];

                        add(key, 'Reward', caption(flag), region, `Scripted handoff on ${flag}.`, evidence, ...dialogSource, ...itemEvidence);
                    } else if (dialog && playerVars.has(second) && literal(dialog[1][0]) === 'VUL02_TheVulture') {
                        add(key, 'Reward', 'The Vulture', region, 'Peaceful dialogue reward.', evidence, ...itemEvidence);
                    } else if (goal === 'ARX_AntiqueTraders' && !conditions.length && call === 'ItemToInventory') {
                        const [name, actorMember] = actor(second);
                        const matched = actions.find(([, action, params]) =>
                            action === 'DB_Dialogs' && params.length === 2 && guid(params[0]) === guid(second));
                        const tradeDialog = matched && tradeDialogs.get(literal(matched[2][1]));

                        if (name && tradeDialog) {
                            add(key, 'Purchased', name, region, 'Stock assigned by the antique traders’ story.',
                                evidence, source(tradeDialog), source(actorMember), ...itemEvidence);
                        }
                    }
                } else if (call === 'CharacterGiveReward') {
                    const lohar = loharDispatch && hasCondition(conditions, 'PROC_RC_DW_LoharFinished', [first]);

                    if (!playerVars.has(first) && !playerFlags.has(flags.get(first)) && !lohar) {
                        continue;
                    }

                    const table = literal(second);

                    if (region && regions[table.split('_')[0].toUpperCase()] === region) {
                        for (const [key, chain] of tableItems(table)) {
                            const dispatch = lohar ? [loharDispatch] : [];

                            add(key, 'Reward', lohar ? 'Lohar' : caption(goal), region, `Quest reward table ${table}.`,
                                evidence, ...dispatch, ...chain);
                        }
                    }
                } else if (call === 'GenerateTreasure' && deaths.size) {
                    for (const [moveLine, action, move] of actions) {
                        if (action === 'MoveAllItemsTo' && move.length >= 2 && move[0] === first
                            && deaths.has(guid(move[1])) && moveLine > line) {
                            const [name, actorMember] = actor(move[1]);

                            if (name) {
                                for (const [key, chain] of tableItems(literal(second))) {
                                    add(key, 'Dropped', name, region, 'Generated and transferred on death.',
                                        evidence, source(member, moveLine), source(actorMember), ...chain);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    return result;
}
