import { Buffer } from 'node:buffer';
import { closeSync, existsSync, fstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { join, parse } from 'node:path';
import { platform } from 'node:process';
import { TextDecoder } from 'node:util';
import { inflateSync } from 'node:zlib';

import { decompressBlock } from 'lz4-lite';

const footerSize = 40;
const entrySize = 280;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Read exactly one range within the given file boundary.
 *
 * @param {number} file - Open file descriptor.
 * @param {number} offset - Byte offset.
 * @param {number} size - Number of bytes to read.
 * @param {number} end - Exclusive boundary for the range.
 * @returns {Buffer} Bytes in the range.
 */
function readRange(file, offset, size, end) {
    if (offset < 0 || offset + size > end) {
        throw new Error('Range exceeds available size');
    }

    const bytes = Buffer.allocUnsafe(size);
    let filled = 0;

    while (filled < size) {
        const count = readSync(file, bytes, filled, size - filled, offset + filled);

        if (count === 0) {
            throw new Error('File was truncated during read');
        }

        filled += count;
    }

    return bytes;
}

/**
 * Walk the block without copying bytes to validate its termination and output size.
 *
 * @param {Buffer} block - Compressed LZ4 block.
 * @returns {number} Uncompressed size.
 */
function lz4OutputSize(block) {
    let cursor = 0;
    let size = 0;
    let lastMatchStart = -1;

    /**
     * Read the full length represented by one token nibble and its extensions.
     *
     * @param {number} length - Length from the token.
     * @returns {number} Length including any extension bytes.
     */
    function readLength(length) {
        if (length === 15) {
            let extra;

            do {
                extra = block.readUInt8(cursor++);
                length += extra;
            } while (extra === 255);
        }

        return length;
    }

    while (cursor < block.length) {
        const token = block[cursor++];
        const literals = readLength(token >>> 4);

        cursor += literals;
        size += literals;

        if (cursor === block.length) {
            if (lastMatchStart !== -1 && (literals < 5 || size - lastMatchStart < 12)) {
                throw new Error('Invalid final literals or last match position');
            }

            return size;
        }

        if (cursor + 2 > block.length) {
            throw new Error('Truncated literal run or match offset');
        }

        cursor += 2;
        lastMatchStart = size;
        size += 4 + readLength(token & 15);
    }

    throw new Error('Missing final literal sequence');
}

/**
 * Decode a compressed range with an exact output size.
 *
 * @param {Buffer} stored - Compressed bytes.
 * @param {number} size - Declared output size.
 * @param {number} codec - Compression method.
 * @returns {Buffer} Decoded bytes.
 */
function decode(stored, size, codec) {
    const name = codec === 1 ? 'zlib' : 'LZ4';
    let bytes;

    try {
        if (codec === 1) {
            bytes = inflateSync(stored, { maxOutputLength: Math.max(1, size) });
        } else {
            const blockSize = lz4OutputSize(stored);

            if (blockSize !== size) {
                throw new Error(`Block size is ${blockSize}, expected ${size}`);
            }

            const output = decompressBlock(stored, size);

            bytes = Buffer.from(output.buffer, output.byteOffset, output.byteLength);
        }
    } catch (error) {
        throw new Error(`${name} decode failed for declared size ${size}: ${error.message}`, { cause: error });
    }

    if (bytes.length !== size) {
        throw new Error(`${name} output size is ${bytes.length}, expected ${size}`);
    }

    return bytes;
}

/**
 * Open a Larian v13 archive and index members in directory order.
 *
 * @param {string} path - Path to the primary package.
 * @returns {{path: string, priority: number, entries: Map, read: function(string): Buffer}} Open archive.
 */
export function openPak(path) {
    const file = openSync(path, 'r');
    const entries = new Map();
    let directoryOffset;
    let priority;

    try {
        const end = fstatSync(file).size;
        const footerOffset = end - footerSize;
        const footer = readRange(file, footerOffset, footerSize, end);

        if (footer.toString('latin1', 36) !== 'LSPK' || footer.readUInt32LE() !== 13 || footer.readUInt32LE(32) !== footerSize) {
            throw new Error('Unsupported version, footer size, or magic');
        }

        directoryOffset = footer.readUInt32LE(4);
        const directorySize = footer.readUInt32LE(8);

        if (directorySize <= 4 || directoryOffset + directorySize > footerOffset) {
            throw new Error('Directory range exceeds available size or lacks an LZ4 block');
        }

        priority = footer.readUInt8(15);
        const stored = readRange(file, directoryOffset, directorySize, footerOffset);
        const directory = decode(stored.subarray(4), stored.readUInt32LE() * entrySize, 2);

        for (let index = 0; index < directory.length; index += entrySize) {
            const name = directory.subarray(index, index + 256);
            const nul = name.indexOf(0);
            const member = utf8.decode(nul === -1 ? name : name.subarray(0, nul));

            entries.set(member, {
                offset: directory.readUInt32LE(index + 256),
                size: directory.readUInt32LE(index + 260),
                original: directory.readUInt32LE(index + 264),
                part: directory.readUInt32LE(index + 268),
                flags: directory.readUInt32LE(index + 272),
                crc: directory.readUInt32LE(index + 276),
            });
        }
    } catch (error) {
        throw new Error(`${path}: archive footer or directory: ${error.message}`, { cause: error });
    } finally {
        closeSync(file);
    }

    const { dir, name, ext } = parse(path);

    return {
        path,
        priority,
        entries,
        /**
         * Read a member from its physical package file.
         *
         * @param {string} member - Exact path in the archive directory.
         * @returns {Buffer} Uncompressed member bytes.
         */
        read(member) {
            const entry = entries.get(member);

            if (!entry) {
                throw new Error(`${path}: ${member}: member not found`);
            }

            const { offset, size, original, part, flags } = entry;
            const physicalPath = part === 0 ? path : join(dir, `${name}_${part}${ext}`);
            const codec = flags & 15;

            try {
                if (codec > 2) {
                    throw new Error(`Unsupported codec ${codec}`);
                }

                const source = openSync(physicalPath, 'r');

                try {
                    const end = fstatSync(source).size;
                    const limit = part === 0 ? Math.min(end, directoryOffset) : end;
                    const stored = readRange(source, offset, size, limit);

                    return codec === 0 ? stored : decode(stored, original, codec);
                } finally {
                    closeSync(source);
                }
            } catch (error) {
                throw new Error(`${physicalPath}: ${member}: ${error.message}`, { cause: error });
            }
        },
    };
}

/**
 * Discover primary archives lexically, then the English localization package.
 *
 * @param {string} dataDir - Directory containing the game's packages.
 * @yields {ReturnType<typeof openPak>} Package in discovery order.
 */
export function* archives(dataDir) {
    if (!existsSync(dataDir)) {
        return;
    }

    const paths = readdirSync(dataDir)
        .map((name) => [platform === 'win32' ? name.toLowerCase() : name, name])
        .filter(([key]) => key.endsWith('.pak') && !/_\p{Decimal_Number}+\.pak$/u.test(key))
        .sort(([left], [right]) => Number(left > right) - Number(left < right))
        .map(([, name]) => join(dataDir, name));

    paths.push(join(dataDir, 'Localization', 'English.pak'));

    for (const path of paths) {
        if (existsSync(path)) {
            yield openPak(path);
        }
    }
}
