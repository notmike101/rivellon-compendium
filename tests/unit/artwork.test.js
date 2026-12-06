import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';

import sharp from 'sharp';
import { expect, test } from 'vitest';

import { decodeDds, iconRectangle, parseAtlasLayout } from '../../tools/mining/extract_artwork.js';
import { encodeJournalWebp, swfBitmaps } from '../../tools/mining/extract_book_art.js';

/**
 * Build a CWS containing one 1-by-1, format-5 bitmap with a long tag header.
 *
 * @param {number} tag - SWF tag code.
 * @param {number[]} pixels - Stored XRGB or premultiplied ARGB bytes.
 * @returns {Buffer} Compressed movie.
 */
function movieWithBitmap(tag, pixels) {
    const compressed = deflateSync(Buffer.from(pixels));
    const frameAndTag = Buffer.alloc(5 + 6 + 7);
    const header = Buffer.from([0x43, 0x57, 0x53, 8, 0, 0, 0, 0]);

    frameAndTag.writeUInt16LE((tag << 6) | 63, 5);
    frameAndTag.writeUInt32LE(7 + compressed.length, 7);
    frameAndTag.writeUInt16LE(7, 11);
    frameAndTag.writeUInt8(5, 13);
    frameAndTag.writeUInt16LE(1, 14);
    frameAndTag.writeUInt16LE(1, 16);
    header.writeUInt32LE(header.length + frameAndTag.length + compressed.length, 4);

    return Buffer.concat([header, deflateSync(Buffer.concat([frameAndTag, compressed]))]);
}

test.each([
    [20, [0, 17, 29, 43], [17, 29, 43, 255]],
    [36, [7, 1, 2, 3], [36, 72, 109, 7]],
    [36, [0, 17, 29, 43], [17, 29, 43, 0]],
])('decodes format-5 SWF tag %i from %j into straight RGBA', (tag, stored, rgba) => {
    const wanted = new Map([[7, ['test', 1, 1]]]);
    const images = [...swfBitmaps(movieWithBitmap(tag, stored), wanted)];

    expect(images).toEqual([['test', { width: 1, height: 1, pixels: Buffer.from(rgba) }]]);
});

test.each([[[1, 2, 3]], [[1, 2, 3, 4, 5]]])('rejects a malformed SWF bitmap with bytes %j', (stored) => {
    const wanted = new Map([[7, ['test', 1, 1]]]);

    expect(() => [...swfBitmaps(movieWithBitmap(36, stored), wanted)]).toThrow(/bitmap.*length/i);
});

test('preserves hidden RGB when encoding a transparent journal pixel', async () => {
    const pixels = Buffer.from([17, 29, 43, 0, 36, 72, 109, 7]);
    const encoded = await encodeJournalWebp({ width: 2, height: 1, pixels }).toBuffer();

    expect(await sharp(encoded).raw().toBuffer()).toEqual(pixels);
});

test('parses atlas attributes and rounds the fractional UV rectangle outwards', () => {
    const layout = parseAtlasLayout(`
        <save><region><node id="root"><children>
            <node id="TextureAtlasPath"><attribute id="Path" value="Assets/A&amp;B.dds" /></node>
            <node id="IconUV">
                <attribute id="MapKey" value="Example&amp;Icon" />
                <attribute id="U1" value="0.26" /><attribute id="V1" value="0.19" />
                <attribute id="U2" value="0.51" /><attribute id="V2" value="1" />
            </node>
        </children></node></region></save>`);

    expect(layout.texture).toBe('Assets/A&B.dds');
    expect(layout.icons[0].MapKey).toBe('Example&Icon');
    expect(iconRectangle(layout.icons[0], 10, 8)).toEqual([2, 1, 4, 7]);
    expect(() => iconRectangle({ ...layout.icons[0], V2: '1.01' }, 10, 8)).toThrow(/bounds/i);
});

test('decodes an odd-sized BC1 surface and rejects a truncated top mip', () => {
    const dds = Buffer.alloc(128 + 8 + 8);

    dds.write('DDS ');
    dds.writeUInt32LE(124, 4);
    dds.writeUInt32LE(2, 12);
    dds.writeUInt32LE(3, 16);
    dds.writeUInt32LE(32, 76);
    dds.writeUInt32LE(4, 80);
    dds.write('DXT1', 84);
    dds.writeUInt16LE(0xF8_00, 128);
    dds.fill(0xFF, 136);

    const first = decodeDds(dds);

    dds.writeUInt16LE(0x07_E0, 128);
    expect(decodeDds(dds).pixels).toEqual(Buffer.from(Array.from({ length: 6 }, () => [0, 255, 0, 255]).flat()));
    expect(first).toEqual({
        width: 3,
        height: 2,
        pixels: Buffer.from(Array.from({ length: 6 }, () => [255, 0, 0, 255]).flat()),
    });
    expect(() => decodeDds(dds.subarray(0, 135))).toThrow(/top mip/i);
});
