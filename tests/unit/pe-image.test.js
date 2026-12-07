import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

import { expect, test } from 'vitest';

import { mapPeImage } from '../native/pe-image.js';

const base = 0x1_40_00_00_00;
const optional = 0x98;
const section = optional + 0xF0;

/**
 * Build an AMD64 PE32+ with one section and an independently calculated fingerprint.
 *
 * @param {number} [length] - File length in bytes.
 * @returns {object} Fixture and accepted build.
 */
function fixture(length = 0x4_00) {
    const file = Buffer.alloc(length);

    file.write('MZ');
    file.writeUInt32LE(0x80, 0x3C);
    file.write('PE\0\0', 0x80);
    file.writeUInt16LE(0x86_64, 0x84);
    file.writeUInt16LE(1, 0x86);
    file.writeUInt16LE(0xF0, 0x94);
    file.writeUInt16LE(0x2_0B, optional);
    file.writeBigUInt64LE(BigInt(base), optional + 24);
    file.writeUInt32LE(0x10_00, optional + 32);
    file.writeUInt32LE(0x2_00, optional + 36);
    file.writeUInt32LE(0x30_00, optional + 56);
    file.writeUInt32LE(0x2_00, optional + 60);
    file.write('.text', section);
    file.writeUInt32LE(0x3_00, section + 8);
    file.writeUInt32LE(0x10_00, section + 12);
    file.writeUInt32LE(0x2_00, section + 16);
    file.writeUInt32LE(0x2_00, section + 20);
    file[0x2_00] = 0xC3;

    return { file, build: { path: 'fixture.exe', base, sha256: createHash('sha256').update(file).digest('hex') } };
}

test('rejects an unknown executable before emulation', () => {
    const { file, build } = fixture();

    file[0x2_01] = 0xFF;
    expect(() => mapPeImage(file, build)).toThrow(/unsupported.*executable/i);
});

test('rejects a truncated raw section even with an accepted fingerprint', () => {
    const { file, build } = fixture(0x3_00);

    expect(() => mapPeImage(file, build)).toThrow(/\.text.*truncated/i);
});

test('maps headers and section data to their virtual addresses with zero-filled gaps', () => {
    const { file, build } = fixture();
    const image = mapPeImage(file, build);

    expect(image).toMatchObject({ base, sizeOfImage: 0x30_00 });
    expect(image.bytes.length).toBe(image.sizeOfImage);
    expect(image.bytes.subarray(0, 0x2_00)).toEqual(file.subarray(0, 0x2_00));
    expect(image.bytes.subarray(0x2_00, 0x10_00)).toEqual(Buffer.alloc(0xE_00));
    expect(image.bytes.subarray(0x10_00, 0x12_00)).toEqual(file.subarray(0x2_00));
    expect(image.bytes.subarray(0x12_00)).toEqual(Buffer.alloc(0x1E_00));
});
