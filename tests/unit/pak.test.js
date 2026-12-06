import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platform } from 'node:process';
import { deflateSync } from 'node:zlib';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { archives, openPak } from '../../tools/mining/pak.js';

let root;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dos2-pak-'));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

/**
 * Encode an LZ4 block containing one literal run.
 *
 * @param {Buffer} data - Literal bytes.
 * @returns {Buffer} Raw LZ4 block.
 */
function literalBlock(data) {
    const lengths = [Math.min(data.length, 15) << 4];

    if (data.length >= 15) {
        const remaining = data.length - 15;

        lengths.push(...Array.from({ length: Math.floor(remaining / 255) }, () => 255), remaining % 255);
    }

    return Buffer.concat([Buffer.from(lengths), data]);
}

/**
 * Write a v13 fixture with an optional physical part.
 *
 * @param {string} name - Archive filename relative to the fixture directory.
 * @param {number} priority - Archive priority.
 * @param {Array} members - Tuples of member path, stored bytes, original size, flags, and part.
 * @returns {string} Archive path.
 */
function fixture(name, priority, members) {
    const path = join(root, name);
    const contents = [[], []];
    const offsets = [0, 0];
    const directory = Buffer.alloc(members.length * 280);
    const count = Buffer.alloc(4);

    for (const [index, [member, stored, original, flags, part = 0]] of members.entries()) {
        const start = index * 280;

        directory.write(member, start, 256);
        directory.writeUInt32LE(offsets[part], start + 256);
        directory.writeUInt32LE(stored.length, start + 260);
        directory.writeUInt32LE(original, start + 264);
        directory.writeUInt32LE(part, start + 268);
        directory.writeUInt32LE(flags, start + 272);
        offsets[part] += stored.length;
        contents[part].push(stored);
    }

    count.writeUInt32LE(members.length);

    const block = literalBlock(directory);
    const footer = Buffer.alloc(40);

    footer.writeUInt32LE(13);
    footer.writeUInt32LE(offsets[0], 4);
    footer.writeUInt32LE(count.length + block.length, 8);
    footer.writeUInt16LE(contents[1].length ? 2 : 1, 12);
    footer.writeUInt8(priority, 15);
    footer.writeUInt32LE(40, 32);
    footer.write('LSPK', 36);
    writeFileSync(path, Buffer.concat([...contents[0], count, block, footer]));

    if (contents[1].length) {
        writeFileSync(path.replace(/\.pak$/, '_1.pak'), Buffer.concat(contents[1]));
    }

    return path;
}

test('opens a v13 directory in entry order and returns exact member bytes for all codecs', () => {
    const raw = Buffer.from([0x00, 0xFF, 0x0D, 0x7F]);
    const zlib = Buffer.from('zlib payload\0');
    const lz4 = Buffer.from('abcdabcdabcdabcdtail!');
    const lz4Block = Buffer.from('48616263640400507461696c21', 'hex');
    const path = fixture('Game.pak', 13, [
        ['Public/z.txt', raw, 0, 0],
        ['Public/a.txt', deflateSync(zlib), zlib.length, 0x21],
        ['Public/m.txt', lz4Block, lz4.length, 0x42],
    ]);
    const pak = openPak(path);

    expect(pak.path).toBe(path);
    expect(pak.priority).toBe(13);
    expect(pak.entries).toBeInstanceOf(Map);
    expect([...pak.entries.keys()]).toEqual(['Public/z.txt', 'Public/a.txt', 'Public/m.txt']);
    expect(pak.read('Public/z.txt')).toEqual(raw);
    expect(pak.read('Public/a.txt')).toEqual(zlib);
    expect(pak.read('Public/m.txt')).toEqual(lz4);
});

test('reads the physical part and identifies the part and member when it is truncated', () => {
    const raw = Buffer.from('multipart payload');
    const path = fixture('Game.pak', 0, [
        ['Public/prefix.txt', Buffer.from('prefix'), 0, 0, 1],
        ['Public/test.txt', raw, 0, 0, 1],
    ]);
    const pak = openPak(path);

    expect(pak.read('Public/test.txt')).toEqual(raw);

    truncateSync(join(root, 'Game_1.pak'), raw.length);

    expect(() => pak.read('Public/test.txt')).toThrow(/_1\.pak.*public\/test\.txt.*(size|truncat)/i);
});

test.each([
    [36, 0, /pak.*(magic|unsupported)/i],
    [0, 12, /pak.*(version|unsupported)/i],
    [32, 39, /pak.*(footer|unsupported)/i],
    [4, 10_000, /pak.*directory/i],
    [8, 3, /pak.*directory/i],
    [8, 6, /pak.*directory/i],
])('rejects an invalid footer field at offset %i', (offset, value, message) => {
    const path = fixture('Game.pak', 0, []);
    const data = readFileSync(path);

    data.writeUInt32LE(value, data.length - 40 + offset);
    writeFileSync(path, data);

    expect(() => openPak(path)).toThrow(message);
});

test('rejects a directory count that exceeds the decoded directory', () => {
    const path = fixture('Game.pak', 0, [['raw.txt', Buffer.from('abc'), 0, 0]]);
    const data = readFileSync(path);

    data.writeUInt32LE(2, 3);
    writeFileSync(path, data);

    expect(() => openPak(path)).toThrow(/game\.pak.*directory.*size/i);
});

test('rejects codecs outside the supported low-nibble values', () => {
    const path = fixture('Game.pak', 0, [['bad.txt', Buffer.from('bytes'), 5, 0x33]]);

    expect(() => openPak(path).read('bad.txt')).toThrow(/game\.pak.*bad\.txt.*codec/i);
});

test.each([
    [1, 4, deflateSync(Buffer.from('abc'))],
    [1, 2, deflateSync(Buffer.from('abc'))],
    [2, 4, literalBlock(Buffer.from('abc'))],
    [2, 2, literalBlock(Buffer.from('abc'))],
    [2, 1, literalBlock(Buffer.from('abc'))],
])('rejects codec %i output with declared size %i', (codec, original, stored) => {
    const path = fixture('Game.pak', 0, [['bad.txt', stored, original, codec]]);

    expect(() => openPak(path).read('bad.txt')).toThrow(/game\.pak.*bad\.txt.*size/i);
});

test('rejects an invalid LZ4 match offset', () => {
    const stored = Buffer.from('48616263640000507461696c21', 'hex');
    const path = fixture('Game.pak', 0, [['bad.txt', stored, 21, 2]]);

    expect(() => openPak(path).read('bad.txt')).toThrow(/game\.pak.*bad\.txt.*lz4/i);
});

test.each([
    ['ends immediately after a match', '48616263640400', 16],
    ['ends with fewer than five literals', '48616263640400407461696c', 20],
    ['starts its last match fewer than twelve bytes from the end', '40616263640400507461696c21', 13],
])('rejects a raw LZ4 member that %s', (_description, hex, size) => {
    const path = fixture('Game.pak', 0, [['bad.txt', Buffer.from(hex, 'hex'), size, 2]]);

    expect(() => openPak(path).read('bad.txt')).toThrow(/game\.pak.*bad\.txt.*lz4.*(final|last)/i);
});

test('rejects an LZ4 directory that ends immediately after a match', () => {
    const path = fixture('Game.pak', 0, [['x', Buffer.alloc(0), 0, 0]]);
    const footer = readFileSync(path).subarray(-40);
    // One 280-byte directory entry, encoded as two literals and a 278-byte match.
    const directory = Buffer.from('010000002f78000100ff04', 'hex');

    footer.writeUInt32LE(directory.length, 8);
    writeFileSync(path, Buffer.concat([directory, footer]));

    expect(() => openPak(path)).toThrow(/game\.pak.*directory.*lz4.*final/i);
});

test('discovers roots lexically and appends English while preserving equal priorities', () => {
    mkdirSync(join(root, 'Localization'));

    for (const [name, priority] of [['z.pak', 5], ['a.pak', 5], ['Patch.pak', 9], ['z_1.pak', 50], ['Localization/English.pak', 5]]) {
        fixture(name, priority, []);
    }

    const firstRoots = platform === 'win32' ? [['a.pak', 5], ['Patch.pak', 9]] : [['Patch.pak', 9], ['a.pak', 5]];
    const expected = [...firstRoots, ['z.pak', 5], ['Localization/English.pak', 5]];

    expect([...archives(root)].map(({ path, priority }) => [path, priority])).toEqual(
        expected.map(([name, priority]) => [join(root, name), priority]),
    );
});
