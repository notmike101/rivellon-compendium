import { archives } from './pak.js';

/** @typedef {ReturnType<typeof import('./pak.js').openPak>} Package */

/**
 * Callable item resolver with related metadata.
 *
 * @typedef {((identifier: string) => string) & {names: Map, icons: Map, descriptions: Map, useSkills: Map,
 *   english: Map, templates: Map, statsModules: Map, aliases: Map, icon: (identifier: string) => (string|undefined)}} Lookup
 */

/**
 * Apply name resolution priority after resolving whole virtual files.
 *
 * @param {string} path - Lowercase member path.
 * @returns {number} Increasing priority.
 */
const campaignOrder = (path) => path.startsWith('public/divinityorigins_') ? 2 : Number(path.startsWith('public/shared/'));

const englishPath = 'localization/english/english.xml';
const statsPath = /\/stats\/generated\/data\/(?:armor|object|potion|shield|weapon)\.txt$/u;
const previewPaths = ['itemcombopreviewdata.txt', '/itemcomboproperties.txt'];
const progressionPaths = ['/itemprogressionnames.txt', '/itemprogressionvisuals.txt'];
const templateFields = new Set([
    'MapKey', 'Name', 'Stats', 'Type', 'TemplateID', 'DisplayName', 'Description', 'Icon', 'SkillID',
    'CanBePickedUp', 'StoryItem', 'Equipment', 'SkillSet',
]);

/**
 * Compare strings without locale-specific collation.
 *
 * @param {string} left - Left string.
 * @param {string} right - Right string.
 * @returns {number} Sort order.
 */
const compare = (left, right) => Number(left > right) - Number(left < right);

/**
 * Check a string against multiple prefixes.
 *
 * @param {string} value - Input text.
 * @param {Array<string>} prefixes - Candidate prefixes.
 * @returns {boolean} Whether one prefix matches.
 */
const startsWithAny = (value, prefixes) => prefixes.some((prefix) => value.startsWith(prefix));

/**
 * Check a string against multiple suffixes.
 *
 * @param {string} value - Input text.
 * @param {Array<string>} suffixes - Candidate suffixes.
 * @returns {boolean} Whether one suffix matches.
 */
const endsWithAny = (value, suffixes) => suffixes.some((suffix) => value.endsWith(suffix));

/**
 * Decode UTF-8 text and discard the optional initial BOM.
 *
 * @param {import('node:buffer').Buffer} blob - Raw member bytes.
 * @returns {string} Member text.
 */
const decodeText = (blob) => blob.toString('utf8').replace(/^\uFEFF/u, '');

/**
 * Remove boundary pipes from a localized label.
 *
 * @param {string} value - Input text.
 * @returns {string} Label text.
 */
const trimPipes = (value) => value.replaceAll(/^\|+|\|+$/gu, '');

/**
 * Turn a generated crafting identifier into a label.
 *
 * @param {string} value - Input text.
 * @returns {string} Display label.
 */
const humanize = (value) => value.replaceAll('_', ' ').replaceAll(/(?<=[a-z])(?=[A-Z])/gu, ' ').trim();

/**
 * Index whole virtual members in package-priority order. Replacements keep the initial position.
 *
 * @param {Array<Package>|ReturnType<typeof archives>} packages - Packages in discovery order.
 * @returns {Map} Virtual member paths and winning packages.
 */
function priorityFiles(packages) {
    const files = new Map();

    for (const pak of [...packages].sort((left, right) => left.priority - right.priority)) {
        for (const member of pak.entries.keys()) {
            files.set(member, pak);
        }
    }

    return files;
}

/**
 * Parse generated stat and crafting preview records.
 *
 * @param {import('node:buffer').Buffer} blob - Raw generated text.
 * @yields {Array} Record ID, data fields and parent ID.
 */
function* records(blob) {
    for (const record of decodeText(blob).split(/^new /mu).slice(1)) {
        const match = /^(?:entry|CraftingPreviewData|ItemComboProperty) "([^"]+)"/u.exec(record);

        if (match) {
            const fields = Object.fromEntries([...record.matchAll(/^data "([^"]+)" "([^"]*)"/gmu)]
                .map(([, key, value]) => [key, value]));
            const parent = /^using "([^"]+)"/mu.exec(record);

            yield [match[1], fields, parent?.[1] ?? ''];
        }
    }
}

/**
 * Decode an LSF v3 header, text keys and node table once for the GameObjects readers.
 *
 * @param {import('node:buffer').Buffer} blob - Uncompressed LSF member.
 * @returns {object|null} Nodes and attribute reader, or null for an unsupported layout.
 */
function lsf(blob) {
    /**
     * Read a little-endian header word.
     *
     * @param {number} offset - Byte offset.
     * @returns {number} Unsigned header field.
     */
    const u32 = (offset) => blob.readUInt32LE(offset);
    const headerSize = 52;
    const tableRowSize = 16;

    if (blob.toString('latin1', 0, 4) !== 'LSOF' || u32(4) !== 3 || u32(48) !== 1
        || [16, 24, 32, 40, 44].some((offset) => u32(offset) !== 0)) {
        return null;
    }

    const nodeStart = headerSize + u32(12);
    const nodeBytes = u32(20);
    const attrStart = nodeStart + nodeBytes;
    const attrBytes = u32(28);
    const valueStart = attrStart + attrBytes;
    const valueBytes = u32(36);

    if (valueStart + valueBytes !== blob.length || nodeBytes % tableRowSize || attrBytes % tableRowSize) {
        return null;
    }

    let position = headerSize + 4;
    const keys = new Map();
    const buckets = u32(headerSize);

    for (let bucket = 0; bucket < buckets; bucket += 1) {
        const count = blob.readUInt16LE(position);

        position += 2;

        for (let index = 0; index < count; index += 1) {
            const length = blob.readUInt16LE(position);

            position += 2;
            keys.set(bucket * 65_536 + index, blob.toString('utf8', position, position + length));
            position += length;
        }
    }

    if (position !== nodeStart) {
        throw new Error('Invalid LSF string table size');
    }

    const nodes = [];

    for (let offset = nodeStart; offset < attrStart; offset += tableRowSize) {
        nodes.push({
            name: keys.get(u32(offset)),
            parent: blob.readInt32LE(offset + 4),
            attribute: blob.readInt32LE(offset + 12),
        });
    }

    return {
        nodes,
        /**
         * Read attributes in their linked-list order.
         *
         * @param {number} index - First attribute index.
         * @param {Set} fields - Requested field names.
         * @yields {Array} Name, type and value bytes.
         */
        * attributes(index, fields) {
            const seen = new Set();

            while (index !== -1) {
                if (index < 0 || index * tableRowSize >= attrBytes || seen.has(index)) {
                    throw new Error('Invalid LSF attribute link');
                }

                seen.add(index);

                const offset = attrStart + index * tableRowSize;
                const key = keys.get(u32(offset));
                const packed = u32(offset + 4);
                const length = packed >>> 6;
                const start = u32(offset + 12);

                index = blob.readInt32LE(offset + 8);

                if (fields.has(key)) {
                    if (start + length > valueBytes) {
                        throw new Error('Invalid LSF attribute value');
                    }

                    yield [key, packed & 63, blob.subarray(valueStart + start, valueStart + start + length)];
                }
            }
        },
    };
}

/**
 * Decode a binary string and discard its NUL terminators.
 *
 * @param {import('node:buffer').Buffer} raw - Raw string bytes.
 * @returns {string} Decoded text.
 */
const nulString = (raw) => raw.toString('utf8').replace(/\0+$/u, '');

/**
 * Resolve an LSF translated string with its inline fallback.
 *
 * @param {import('node:buffer').Buffer} raw - Translated string attribute.
 * @param {Map} english - English content by handle.
 * @returns {string} Localized or fallback text.
 */
function translatedString(raw, english) {
    const length = raw.readUInt32LE();
    const handleSize = raw.readUInt32LE(4 + length);

    if (length + 8 + handleSize !== raw.length) {
        throw new Error('Invalid LSF translated string');
    }

    return english.get(nulString(raw.subarray(8 + length))) || nulString(raw.subarray(4, 4 + length));
}

/**
 * Read item or character templates and their authored use actions.
 *
 * @param {import('node:buffer').Buffer} blob - Root template member.
 * @param {Map} english - English content by handle.
 * @param {string} objectType - Object type to retain.
 * @yields {object} Root template.
 */
function* templatesFrom(blob, english, objectType = 'item') {
    const layout = lsf(blob);

    if (!layout) {
        throw new Error('Unsupported root template format');
    }

    const { nodes } = layout;
    /**
     * Read template-specific values from an LSF row.
     *
     * @param {number} index - First attribute index.
     * @returns {object} Decoded template fields.
     */
    const read = (index) => {
        const row = {};

        for (const [field, kind, raw] of layout.attributes(index, templateFields)) {
            if (field === 'CanBePickedUp' || field === 'StoryItem') {
                row[field] = raw.some((byte) => byte !== 0);
            } else {
                row[field] = kind === 28 && (field === 'DisplayName' || field === 'Description')
                    ? translatedString(raw, english)
                    : nulString(raw);
            }
        }

        return row;
    };

    let active;
    let activeNode;

    for (const [number, { name, parent, attribute }] of nodes.entries()) {
        if (name === 'GameObjects') {
            if (active) {
                yield active;
            }

            const row = read(attribute);

            active = row.Type === objectType && row.MapKey ? row : undefined;
            activeNode = number;
        } else if (active && name === 'Attributes' && nodes[parent]?.name === 'Action') {
            const container = nodes[nodes[parent].parent]?.name;

            if (container !== 'OnUsePeaceActions' && container !== 'OnUseCombatActions') {
                continue;
            }

            let ancestor = parent;

            while (ancestor >= 0 && ancestor !== activeNode) {
                ancestor = nodes[ancestor].parent;
            }

            if (ancestor === activeNode) {
                const { SkillID } = read(attribute);

                if (SkillID) {
                    (active.UseSkills ??= new Set()).add(SkillID);
                }
            }
        }
    }

    if (active) {
        yield active;
    }
}

/**
 * Read translated string leaves from an installed binary localization table.
 *
 * @param {import('node:buffer').Buffer} blob - LSB member.
 * @param {Map} english - English content by handle.
 * @yields {Array} UUID and translated text.
 */
function* stringsFrom(blob, english) {
    let position = 40;
    /**
     * Read the next LSB word.
     *
     * @returns {number} Unsigned word.
     */
    const uint = () => {
        const value = blob.readUInt32LE(position);

        position += 4;

        return value;
    };

    /**
     * Read the next length-prefixed LSB string.
     *
     * @returns {string} Decoded text.
     */
    const string = () => {
        const length = uint();
        const start = position;

        position += length;

        return nulString(blob.subarray(start, position));
    };

    const keys = new Map();
    const count = uint();

    for (let index = 0; index < count; index += 1) {
        const key = string();

        keys.set(uint(), key);
    }

    if (!uint()) {
        return;
    }

    uint();
    position = uint();
    const rows = blob.readUInt32LE(position + 8);

    position += 12;

    for (let index = 0; index < rows; index += 1) {
        const size = blob.readUInt32LE(position + 4);
        const row = {};

        position += 12;

        for (let field = 0; field < size; field += 1) {
            const key = keys.get(uint());
            const kind = uint();

            switch (kind) {
                case 28: {
                    const fallback = string();

                    row[key] = english.get(string()) || fallback;
                    break;
                }

                case 22:
                case 23: {
                    row[key] = string();
                    break;
                }

                case 19: {
                    position += 1;
                    break;
                }

                default: {
                    throw new Error(`Unexpected localization attribute type ${kind}`);
                }
            }
        }

        if (row.UUID && row.Content) {
            yield [row.UUID, trimPipes(row.Content)];
        }
    }
}

const xmlEntities = { amp: '&', apos: '\'', gt: '>', lt: '<', quot: '"' };

/**
 * Read the English contentList member, with XML text and entity semantics.
 *
 * @param {import('node:buffer').Buffer} blob - English XML member.
 * @returns {Map} Localized text keyed by content handle.
 */
function englishStrings(blob) {
    const xml = decodeText(blob).replaceAll(/\r\n?/gu, '\n').replaceAll(/<!--[\s\S]*?-->/gu, '');

    if (!/<contentList(?:\s[^>]*)?>/u.test(xml) || !xml.trimEnd().endsWith('</contentList>')) {
        throw new Error('Invalid English localization content list');
    }

    const english = new Map();

    for (const [, attributes, inner] of xml.matchAll(/<content\b([^>]*?)(?:\/>|>([\s\S]*?)<\/content\s*>)/gu)) {
        const handle = /\bcontentuid\s*=\s*(?:"([^"]+)"|'([^']+)')/u.exec(attributes);

        if (handle) {
            const value = (inner ?? '').replaceAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<[^>]+>|&(#x[\da-f]+|#\d+|\w+);/gu,
                (_match, cdata, entity) => {
                    if (cdata !== undefined) {
                        return cdata;
                    }

                    if (!entity) {
                        return '';
                    }

                    if (entity.startsWith('#x')) {
                        return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
                    }

                    if (entity.startsWith('#')) {
                        return String.fromCodePoint(Number(entity.slice(1)));
                    }

                    if (!Object.hasOwn(xmlEntities, entity)) {
                        throw new Error(`Unknown localization XML entity &${entity};`);
                    }

                    return xmlEntities[entity];
                });

            english.set(handle[1] ?? handle[2], value);
        }
    }

    return english;
}

/**
 * Identify modules eligible for the campaign item catalog.
 *
 * @param {string} module - Archive module.
 * @returns {boolean} Whether the module is eligible.
 */
const campaignModule = (module) => ['Shared', 'Shared_DOS', 'ArmorSets'].includes(module)
    || startsWithAny(module, ['DivinityOrigins_', 'AS_', 'CMP_']);

/**
 * Select the resolver's case-insensitive archive members, retaining original spellings.
 *
 * @param {Array<Package>|ReturnType<typeof archives>} packages - Packages in discovery order.
 * @returns {Map} Paths and selected members.
 */
function nameMembers(packages) {
    const members = new Map();

    for (const pak of packages) {
        for (const member of pak.entries.keys()) {
            const path = member.toLowerCase();

            if ((path === englishPath || (path.includes('/roottemplates/') && path.endsWith('.lsf'))
                || statsPath.test(path) || endsWithAny(path, [...previewPaths, ...progressionPaths,
                '/localization/stats.lsb', '/localization/itemprogression.lsb']))
            && pak.priority >= (members.get(path)?.pak.priority ?? -1)) {
                members.set(path, { pak, member });
            }
        }
    }

    return members;
}

/**
 * Merge the display name, description and action data inherited through a template chain.
 *
 * @param {object} row - Starting template.
 * @param {Map} templates - Root templates by identifier.
 * @yields {object} Template ancestors, starting with the supplied row.
 */
function* templateChain(row, templates) {
    const seen = new Set();

    while (row && !seen.has(row.MapKey)) {
        seen.add(row.MapKey);
        yield row;
        row = templates.get(row.TemplateID);
    }
}

/**
 * Read progression names and their associated templates and icons.
 *
 * @param {import('node:buffer').Buffer} blob - Progression table.
 * @param {Map} groups - Item groups.
 * @param {Map} groupNames - Display key per name group.
 * @param {Map} groupIcons - Icon per item group.
 */
function progression(blob, groups, groupNames, groupIcons) {
    for (const block of decodeText(blob).split(/^new /mu).slice(1)) {
        const header = /^(namegroup|itemgroup) "([^"]+)"/u.exec(block);

        if (header?.[1] === 'namegroup') {
            const first = /^add name "([^"]+)"/mu.exec(block);

            if (first) {
                groupNames.set(header[2], trimPipes(first[1]));
            }
        } else if (header) {
            const root = /^add rootgroup "([^"]+)"/mu.exec(block);
            const name = /^add namegroup "([^"]+)"/mu.exec(block);
            const icon = /^add namegroup "[^"]+","[^"]*","([^"]+)"/mu.exec(block);

            groups.set(header[2], [root?.[1], name?.[1]]);

            if (icon) {
                groupIcons.set(header[2], icon[1]);
            }
        }
    }
}

/**
 * Resolve English names, templates, artwork keys and item aliases for one edition.
 *
 * @param {string} dataDir - Edition's data directory.
 * @param {Array<Package>|ReturnType<typeof archives>} [packages] - Already indexed packages for this directory.
 * @returns {Lookup} Callable lookup with related metadata.
 */
function resolver(dataDir, packages = archives(dataDir)) {
    const members = nameMembers(packages);
    const localization = members.get(englishPath);
    const english = localization ? englishStrings(localization.pak.read(localization.member)) : new Map();

    members.delete(englishPath);

    const templates = new Map();
    const stats = new Map();
    const previews = new Map();
    const translated = new Map();
    const statsModules = new Map();
    const groups = new Map();
    const groupNames = new Map();
    const groupText = new Map();
    const groupIcons = new Map();
    const paths = [...members.keys()].sort((left, right) => campaignOrder(left) - campaignOrder(right) || compare(left, right));

    for (const path of paths) {
        const { pak, member } = members.get(path);
        const blob = pak.read(member);
        const module = member.split('/')[1];

        if (path.includes('/roottemplates/')) {
            for (const row of templatesFrom(blob, english)) {
                row.Module = module;
                templates.set(row.MapKey, row);
            }
        } else if (path.endsWith('.lsb')) {
            const target = path.endsWith('/localization/itemprogression.lsb') ? groupText : translated;

            for (const [key, value] of stringsFrom(blob, english)) {
                target.set(key, value);
            }
        } else if (endsWithAny(path, progressionPaths)) {
            progression(blob, groups, groupNames, groupIcons);
        } else if (statsPath.test(path)) {
            for (const [key, fields, parent] of records(blob)) {
                stats.set(key, [fields.RootTemplate, fields.ItemGroup, parent]);
                statsModules.set(key, module);
            }
        } else {
            for (const [key, fields] of records(blob)) {
                previews.set(key, fields);
            }
        }
    }

    const names = new Map();
    const icons = new Map();
    const byStat = new Map();
    const descriptions = new Map();
    const useSkills = new Map();

    for (const [guid, row] of templates) {
        let name;
        let icon;

        for (const current of templateChain(row, templates)) {
            name ||= current.DisplayName;
            icon ||= current.Icon;

            if (name && icon) {
                break;
            }
        }

        for (const key of [guid, row.Name]) {
            if (key && name) {
                names.set(key, name);
            }

            if (key && icon) {
                icons.set(key, icon);
            }
        }

        if (row.Stats) {
            if (!byStat.has(row.Stats)) {
                byStat.set(row.Stats, []);
            }

            byStat.get(row.Stats).push(guid);
        }
    }

    /**
     * Fill missing stat descriptions and use skills from the nearest template.
     *
     * @param {string} key - Stat identifier.
     * @param {object} template - Starting template.
     */
    const fillDetails = (key, template) => {
        for (const row of templateChain(template, templates)) {
            if (row.Description && !descriptions.has(key)) {
                descriptions.set(key, row.Description);
            }

            if (row.UseSkills && !useSkills.has(key)) {
                useSkills.set(key, [...row.UseSkills].sort(compare));
            }
        }
    };

    for (const key of new Set([...stats.keys(), ...byStat.keys()])) {
        const [root, group] = stats.get(key) ?? [];
        const [groupRoot] = groups.get(group || key) ?? [];

        fillDetails(key, templates.get(root) ?? templates.get(groupRoot) ?? templates.get(byStat.get(key)?.[0]));

        const seen = new Set();
        let current = key;

        while (current && !seen.has(current)) {
            seen.add(current);

            const [baseRoot, baseGroup, parent] = stats.get(current) ?? [];
            const [progressionRoot, nameGroup] = groups.get(baseGroup || current) ?? [];
            const explicit = [baseRoot, progressionRoot].find((candidate) => templates.has(candidate));
            const candidates = byStat.get(current) ?? [];
            const label = groupNames.get(nameGroup);
            const display = translated.get(current) || groupText.get(label) || label || names.get(explicit ?? candidates[0]);
            const groupIcon = groupIcons.get(baseGroup || current);

            if (display) {
                names.set(key, display);
            }

            if (icons.has(explicit)) {
                icons.set(key, icons.get(explicit));
            } else if (groupIcon) {
                if (!icons.has(key)) {
                    icons.set(key, groupIcon);
                }
            } else if (!explicit && candidates.length) {
                const related = candidates.filter((candidate) => icons.has(candidate)
                    && !['GameMaster', 'DOS2_Arena'].includes(templates.get(candidate).Module));
                const matches = related.filter((candidate) => names.get(candidate) === display);
                const candidateIcons = new Set((matches.length ? matches : related).map((candidate) => icons.get(candidate)));

                if (candidateIcons.size === 1) {
                    icons.set(key, candidateIcons.values().next().value);
                }
            }

            if (display) {
                break;
            }

            current = parent;
        }
    }

    for (const [key, value] of translated) {
        names.set(key, value);
    }

    for (const [key, fields] of previews) {
        const name = fields.Tooltip || fields.PreviewTooltip || names.get(fields.StatsID);
        const icon = fields.Icon || fields.PreviewIcon || icons.get(fields.StatsID);

        if (name) {
            names.set(key, name);
        }

        if (icon) {
            icons.set(key, icon);
        }
    }

    const normalFeather = 'VUL_Feather_Normal';
    const cursedFeather = names.get('VUL_Feather_Cursed') ?? '';

    if (!stats.has(normalFeather) && !names.has(normalFeather) && cursedFeather.startsWith('Cursed ')) {
        names.set(normalFeather, cursedFeather.slice('Cursed '.length));
        descriptions.set(normalFeather, 'Compendium label for VUL_Feather_Normal. The installed crafting table references this intermediate. '
        + 'The installed files have no matching item definition or icon. Availability in play is unverified.');
    }

    if (cursedFeather && !stats.has('CAS01_Pearl') && !names.has('CAS01_Pearl')) {
        names.set('CAS01_Pearl', 'Pearl (crafting reference)');
    }

    if (statsModules.get('QUEST_Herbmix') === 'GameMaster' && !names.has('QUEST_Herbmix')) {
        names.set('QUEST_Herbmix', 'Herbmix (legacy reference)');
    }

    const aliases = new Map();

    for (const [key, [root, group]] of stats) {
        if (!campaignModule(statsModules.get(key))) {
            continue;
        }

        const candidates = (byStat.get(key) ?? []).filter((guid) => campaignModule(templates.get(guid).Module));
        let chosen = root;

        if (!candidates.includes(root) || !names.has(root)) {
            let matched = candidates.filter((guid) => templates.get(guid).Name === key);

            if (!matched.length && (group === key || group === 'EMPTY' || !groups.has(group || key))) {
                matched = candidates;
            }

            if (new Set(matched.map((guid) => names.get(guid))).size !== 1) {
                continue;
            }

            [chosen] = matched;

            const template = templates.get(chosen);
            const pickup = [...templateChain(template, templates)].find((row) => Object.hasOwn(row, 'CanBePickedUp'));

            if (!pickup?.CanBePickedUp || !template.DisplayName) {
                continue;
            }
        }

        const display = names.get(chosen);

        if (!display || names.get(key) === display) {
            continue;
        }

        const old = names.get(key);
        const values = candidates.filter((guid) => names.get(guid) === display).sort(compare);

        if (old && (!templates.has(root) || candidates.includes(root) || old !== names.get(root) || old === translated.get(key))) {
            values.unshift(old);
        }

        aliases.set(key, values);
        names.set(key, display);

        if (icons.has(chosen)) {
            icons.set(key, icons.get(chosen));
        }

        descriptions.delete(key);
        useSkills.delete(key);
        fillDetails(key, templates.get(chosen));
    }

    return Object.assign((identifier) => names.get(identifier) ?? identifier, {
        names,
        icons,
        descriptions,
        useSkills,
        english,
        templates,
        statsModules,
        aliases,
        /**
         * Read an icon key without falling back to the item ID.
         *
         * @param {string} identifier - Item identifier.
         * @returns {string|undefined} Associated icon key.
         */
        icon: (identifier) => icons.get(identifier),
    });
}

export {
    campaignModule,
    compare,
    decodeText,
    endsWithAny,
    humanize,
    lsf,
    nulString,
    priorityFiles,
    records,
    resolver,
    startsWithAny,
    stringsFrom,
    templatesFrom,
    translatedString,
    trimPipes,
};
