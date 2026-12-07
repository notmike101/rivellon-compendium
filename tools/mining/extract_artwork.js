import { Buffer } from 'node:buffer';
import { mkdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { TextDecoder } from 'node:util';

import { DOMParser } from '@xmldom/xmldom';
import dxt from 'dxt-js';
import sharp from 'sharp';

import { archives, openPak } from './pak.js';

const banner = 'Public/Game/Assets/Textures/UI/DOS2_Loadscreen_DE.dds';
const sheets = new Set([
    'Icons_DOS2_Items', 'Items_Icons', 'Icons_DOS2_Books', 'Icons_DOS2_Runes',
    'Items_Books', 'Icons_DOS2_LarianMods', 'Ability_Skill_Status_Icons',
    'Portraits_DOS2_Animals_Exceptions_Icons', 'Portraits_Animals_Exceptions_Icons',
    'Portraits_DOS2_Enemies_Icons', 'Generated_3da57b9d-8b41-46c7-a33c-afb31eea38a3_Icons',
]);
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Decode the top mip of a BC1 or BC3 DDS into straight RGBA.
 *
 * @param {Buffer} bytes - Complete DDS member.
 * @returns {{width: number, height: number, pixels: Buffer}} Decoded image.
 */
export function decodeDds(bytes) {
    if (bytes.length < 128 || bytes.toString('latin1', 0, 4) !== 'DDS '
        || bytes.readUInt32LE(4) !== 124 || bytes.readUInt32LE(76) !== 32 || !(bytes.readUInt32LE(80) & 4)) {
        throw new Error('Invalid DDS header');
    }

    const height = bytes.readUInt32LE(12);
    const width = bytes.readUInt32LE(16);
    let format = bytes.toString('latin1', 84, 88);
    let start = 128;

    if (format === 'DX10') {
        start = 148;

        if (bytes.length < start || bytes.readUInt32LE(128) !== 77 || bytes.readUInt32LE(132) !== 3
            || (bytes.readUInt32LE(136) & 4) || bytes.readUInt32LE(140) !== 1) {
            throw new Error('Expected a single BC3 2D surface in the DDS DX10 header');
        }

        format = 'DXT5';
    }

    if (format !== 'DXT1' && format !== 'DXT5') {
        throw new Error(`Unsupported DDS compression ${format}`);
    }

    const length = Math.ceil(width / 4) * Math.ceil(height / 4) * (format === 'DXT1' ? 8 : 16);

    if (!width || !height || length > bytes.length - start) {
        throw new Error('Invalid DDS top mip dimensions or data length');
    }

    // The decoder uses 32-bit heap addresses and allocates four bytes per input and output pixel element.
    if (4 * (length + width * height) >= 2 ** 31) {
        throw new Error('DDS top mip exceeds the decoder heap address range');
    }

    // dxt-js returns a view into freed heap memory. Copy it before another decode.
    const pixels = Buffer.from(dxt.decompress(bytes.subarray(start, start + length), width, height, dxt.flags[format]));

    return { width, height, pixels };
}

/**
 * Read the texture path and ordered IconUV records from an LSX atlas.
 *
 * @param {string} xml - Atlas layout XML.
 * @returns {{texture: string, icons: object[]}} Texture path and sprite attributes.
 */
export function parseAtlasLayout(xml) {
    const parser = new DOMParser({
        /**
         * Stop on malformed XML with the parser's diagnostic.
         *
         * @param {string} _level - Diagnostic severity.
         * @param {string} message - Parser diagnostic.
         */
        onError(_level, message) {
            throw new Error(message);
        },
    });
    const document = parser.parseFromString(xml, 'application/xml');
    let texture;
    const icons = [];

    for (const node of Array.from(document.getElementsByTagName('node'))) {
        const kind = node.getAttribute('id');

        if (kind === 'TextureAtlasPath' || kind === 'IconUV') {
            const attributes = Object.fromEntries(Array.from(node.childNodes)
                .filter((child) => child.nodeName === 'attribute')
                .map((child) => [child.getAttribute('id'), child.getAttribute('value')]));

            if (kind === 'TextureAtlasPath') {
                texture ??= attributes.Path;
            } else {
                if (!attributes.MapKey) {
                    throw new Error('Missing MapKey in atlas IconUV');
                }

                icons.push(attributes);
            }
        }
    }

    if (!texture) {
        throw new Error('Missing texture path in atlas layout');
    }

    return { texture, icons };
}

/**
 * Convert a texel-center UV range to its enclosing pixel rectangle.
 *
 * @param {object} attributes - IconUV attribute values.
 * @param {number} width - Atlas width.
 * @param {number} height - Atlas height.
 * @returns {number[]} Pixel offset and size.
 */
export function iconRectangle(attributes, width, height) {
    const x = Math.floor(Number(attributes.U1?.trim() || Number.NaN) * width);
    const y = Math.floor(Number(attributes.V1?.trim() || Number.NaN) * height);
    const right = Math.ceil(Number(attributes.U2?.trim() || Number.NaN) * width);
    const bottom = Math.ceil(Number(attributes.V2?.trim() || Number.NaN) * height);

    if (!(x >= 0 && x < right && right <= width && y >= 0 && y < bottom && bottom <= height)) {
        throw new Error(`Atlas sprite ${attributes.MapKey} is out of bounds`);
    }

    return [x || 0, y || 0, right - x, bottom - y];
}

/**
 * Read the unencoded RGB banner crop.
 *
 * @param {string} install - DOS2 installation directory.
 * @returns {Promise<Buffer>} Row-major 1920-by-528 RGB pixels.
 */
export function readBannerCrop(install) {
    const { width, height, pixels } = decodeDds(openPak(join(install, 'DefEd', 'Data', 'Game.pak')).read(banner));

    if (width !== 1_920 || height !== 1_080) {
        throw new Error(`Unexpected banner dimensions: ${width}x${height}`);
    }

    return sharp(pixels, { raw: { width, height, channels: 4 } })
        .extract({ left: 0, top: 144, width: 1_920, height: 528 }).removeAlpha().raw().toBuffer();
}

/**
 * Extract the banner and both editions' icon atlases.
 *
 * @param {string} install - DOS2 installation directory.
 * @param {string} assetsDir - Destination for the generated images.
 * @returns {Promise<Record<string, Record<string, [string, number, number, number, number]>>>} Sprites by edition and lowercase icon key.
 */
export async function extractArtwork(install, assetsDir) {
    const data = join(install, 'DefEd', 'Data');
    const crop = await readBannerCrop(install);

    await mkdir(assetsDir, { recursive: true });
    await sharp(crop, { raw: { width: 1_920, height: 528, channels: 3 } })
        .jpeg({ quality: 92 }).toFile(join(assetsDir, 'banner.jpg'));

    const editions = {};

    for (const [edition, folder, prefix] of [['Definitive Edition', data, ''], ['Classic', join(install, 'Data'), 'classic-']]) {
        const files = new Map();
        const sprites = new Map();

        for (const pak of [...archives(folder)].sort((left, right) => left.priority - right.priority)) {
            for (const member of pak.entries.keys()) {
                files.set(member, pak);
            }
        }

        for (const member of [...files.keys()].sort()) {
            const { dir, ext, name } = posix.parse(member);

            if (ext !== '.lsx' || !sheets.has(name) || posix.basename(dir) !== 'GUI') {
                continue;
            }

            const { texture, icons } = parseAtlasLayout(utf8.decode(files.get(member).read(member)));
            const path = texture.startsWith('Public/') ? texture : posix.join(posix.dirname(dir), texture.replaceAll('\\', '/'));
            const pak = files.get(path);

            if (!pak) {
                throw new Error(`Atlas layout ${member} references missing texture ${path}`);
            }

            const { width, height, pixels } = decodeDds(pak.read(path));
            const filename = `${prefix}${name}.webp`;

            for (const icon of icons) {
                sprites.set(icon.MapKey.toLowerCase(), [filename, ...iconRectangle(icon, width, height)]);
            }

            // Preserve archive overlay order and release each atlas before decoding another.
            // eslint-disable-next-line no-await-in-loop
            await sharp(pixels, { raw: { width, height, channels: 4 } })
                .webp({ lossless: true, effort: 3 }).toFile(join(assetsDir, filename));
        }

        editions[edition] = Object.fromEntries(sprites);
    }

    return editions;
}
