import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

import sharp from 'sharp';

import { decodeDds } from './extract_artwork.js';
import { openPak } from './pak.js';

const journalBitmaps = new Map([
    [251, ['book-page', 480, 782]], [286, ['book-open', 1_360, 944]],
    [6, ['journal-scroll-up', 24, 32]], [8, ['journal-scroll-dots', 16, 8]],
    [23, ['journal-scroll-thumb', 24, 40]], [25, ['journal-scroll-thumb-hover', 24, 40]],
    [38, ['journal-scroll-down', 24, 32]],
]);
const tooltipTiles = new Map([
    [31, [0, 0, 20, 20]], [34, [20, 0, 4, 20]], [37, [24, 0, 20, 20]],
    [40, [0, 20, 20, 4]], [43, [20, 20, 4, 4]], [46, [24, 20, 20, 4]],
    [49, [0, 24, 20, 20]], [52, [20, 24, 4, 20]], [55, [24, 24, 20, 20]],
]);

/**
 * Inflate one format-5 bitmap and convert XRGB or premultiplied ARGB to straight RGBA.
 *
 * @param {Buffer} compressed - Zlib-compressed bitmap bytes.
 * @param {number} length - Exact decompressed byte length.
 * @param {boolean} hasAlpha - Whether the first channel stores alpha.
 * @param {number} id - SWF character ID.
 * @returns {Buffer} Row-major RGBA pixels.
 */
function bitmapPixels(compressed, length, hasAlpha, id) {
    let source;

    try {
        source = inflateSync(compressed, { maxOutputLength: length });
    } catch (error) {
        throw new Error(`Invalid SWF bitmap ${id} compressed data or pixel length`, { cause: error });
    }

    if (source.length !== length) {
        throw new Error(`Invalid SWF bitmap ${id} pixel length`);
    }

    const pixels = Buffer.allocUnsafe(length);

    for (let offset = 0; offset < length; offset += 4) {
        const alpha = hasAlpha ? source[offset] : 255;

        // Pillow preserves the stored RGB at alpha zero and floors partial-alpha channels.
        for (let channel = 0; channel < 3; channel++) {
            pixels[offset + channel] = Math.min(255, Math.floor(source[offset + channel + 1] * 255 / (alpha || 255)));
        }

        pixels[offset + 3] = alpha;
    }

    return pixels;
}

/**
 * Extract the selected lossless bitmaps from a zlib-compressed SWF.
 *
 * @param {Buffer} movie - CWS bytes.
 * @param {Map} wanted - Character IDs mapped to output name and expected dimensions.
 * @yields {Array} Output name and decoded RGBA image.
 */
function* swfBitmaps(movie, wanted) {
    if (movie.length < 8 || movie.toString('latin1', 0, 3) !== 'CWS') {
        throw new Error('Expected a zlib-compressed SWF');
    }

    const length = movie.readUInt32LE(4) - 8;

    if (length < 5) {
        throw new Error('Invalid SWF body length');
    }

    const body = inflateSync(movie.subarray(8), { maxOutputLength: length });

    if (body.length !== length) {
        throw new Error('Invalid SWF body length');
    }

    // Skip the variable-length stage RECT and the two 16-bit frame fields.
    let offset = Math.ceil((5 + 4 * (body[0] >>> 3)) / 8) + 4;
    const pending = new Map(wanted);

    while (offset < body.length && pending.size) {
        const header = body.readUInt16LE(offset);
        const tag = header >>> 6;
        let size = header & 63;

        offset += 2;

        if (size === 63) {
            size = body.readUInt32LE(offset);
            offset += 4;
        }

        const start = offset;

        offset += size;

        if (offset > body.length) {
            throw new Error(`SWF tag ${tag} length exceeds the movie body`);
        }

        if (tag !== 20 && tag !== 36) {
            continue;
        }

        if (size < 7) {
            throw new Error('Invalid SWF bitmap tag length');
        }

        const id = body.readUInt16LE(start);

        if (!pending.has(id)) {
            continue;
        }

        const [name, width, height] = pending.get(id);

        if (body[start + 2] !== 5 || body.readUInt16LE(start + 3) !== width || body.readUInt16LE(start + 5) !== height) {
            throw new Error(`Unexpected SWF bitmap ${id} format or dimensions`);
        }

        const pixels = bitmapPixels(body.subarray(start + 7, offset), width * height * 4, tag === 36, id);

        pending.delete(id);
        yield [name, { width, height, pixels }];
    }

    if (pending.size) {
        throw new Error(`Missing SWF bitmaps: ${[...pending.keys()].join(', ')}`);
    }
}

/**
 * Pack the nine tooltip tiles into the CSS border-image layout.
 *
 * @param {Buffer} movie - CWS containing the tooltip tiles.
 * @returns {{width: number, height: number, pixels: Buffer}} Assembled tooltip frame.
 */
function tooltipFrame(movie) {
    const width = 44;
    const height = 44;
    const pixels = Buffer.alloc(width * height * 4);
    const wanted = new Map([...tooltipTiles].map(([id, [, , w, h]]) => [id, [id, w, h]]));

    for (const [id, tile] of swfBitmaps(movie, wanted)) {
        const [left, top, w, h] = tooltipTiles.get(id);

        for (let row = 0; row < h; row++) {
            tile.pixels.copy(pixels, ((top + row) * width + left) * 4, row * w * 4, (row + 1) * w * 4);
        }
    }

    return { width, height, pixels };
}

/**
 * Encode straight RGBA with hidden RGB preserved.
 *
 * @param {{width: number, height: number, pixels: Buffer}} image - Source image.
 * @returns {import('sharp').Sharp} Lossless WebP pipeline.
 */
export function encodeJournalWebp({ width, height, pixels }) {
    return sharp(pixels, { raw: { width, height, channels: 4 } }).webp({ lossless: true, exact: true });
}

/**
 * Extract the journal images, tooltip frame, and Quadraat font.
 *
 * @param {string} install - DOS2 installation directory.
 * @param {string} assetsDir - Destination for the generated assets.
 */
export async function extractBookArt(install, assetsDir) {
    const data = join(install, 'DefEd', 'Data');
    const patch = openPak(join(data, 'Patch8.pak'));
    const base = openPak(join(data, 'Game.pak'));
    const images = new Map(swfBitmaps(patch.read('Public/Game/GUI/journal.swf'), journalBitmaps));

    images.set('item-tooltip-frame', tooltipFrame(patch.read('Public/Game/GUI/tooltip.swf')));
    images.set('book-leather-container', decodeDds(base.read('Public/Game/Assets/Textures/UI/ContainerBGs/DOSII_book.dds')));

    await mkdir(assetsDir, { recursive: true });

    for (const [name, image] of images) {
        // Finish each write before starting the next so extraction settles with no pending writes.
        // eslint-disable-next-line no-await-in-loop
        await encodeJournalWebp(image).toFile(join(assetsDir, `${name}.webp`));
    }

    await writeFile(join(assetsDir, 'book-quadraat.ttf'), base.read('Public/Game/GUI/fonts/QuadraatOffcPro.ttf'));
}

export { swfBitmaps };
