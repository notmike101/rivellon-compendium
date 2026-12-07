import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

/**
 * Authenticate a build before mapping its x64 PE sections at their virtual addresses.
 *
 * @param {Buffer} buffer - Complete on-disk PE file.
 * @param {object} build - Supported executable fingerprint and image base.
 * @returns {object} Zero-filled mapped image, base, and declared image size.
 */
export function mapPeImage(buffer, build) {
    if (createHash('sha256').update(buffer).digest('hex') !== build.sha256) {
        throw new Error(`Unsupported DOS2 executable: ${build.path} (unexpected SHA-256)`);
    }

    const pe = buffer.length >= 0x40 && buffer.readUInt32LE(0x3C);

    if (!pe || pe < 0x40 || pe + 24 > buffer.length || buffer.toString('ascii', 0, 2) !== 'MZ'
        || buffer.readUInt32LE(pe) !== 0x45_50 || buffer.readUInt16LE(pe + 4) !== 0x86_64) {
        throw new Error(`Invalid AMD64 PE header: ${build.path}`);
    }

    const count = buffer.readUInt16LE(pe + 6);
    const optional = pe + 24;
    const optionalSize = buffer.readUInt16LE(pe + 20);
    const table = optional + optionalSize;
    const tableEnd = table + 40 * count;

    if (optionalSize < 64 || !count || tableEnd > buffer.length || buffer.readUInt16LE(optional) !== 0x2_0B) {
        throw new Error(`Invalid PE32+ optional header or section table: ${build.path}`);
    }

    const base = buffer.readBigUInt64LE(optional + 24);
    const sizeOfImage = buffer.readUInt32LE(optional + 56);
    const headers = buffer.readUInt32LE(optional + 60);

    if (base !== BigInt(build.base) || headers < tableEnd || headers > buffer.length
        || sizeOfImage < headers || sizeOfImage > 0x10_00_00_00 || sizeOfImage % 0x10_00 !== 0) {
        throw new Error(`Invalid PE image bounds or base: ${build.path}`);
    }

    const sections = [];

    for (let offset = table; offset < tableEnd; offset += 40) {
        const name = buffer.toString('ascii', offset, offset + 8).replace(/\0.*$/u, '');
        const virtualSize = buffer.readUInt32LE(offset + 8);
        const address = buffer.readUInt32LE(offset + 12);
        const size = buffer.readUInt32LE(offset + 16);
        const raw = buffer.readUInt32LE(offset + 20);

        if (size && (raw < headers || raw + size > buffer.length)) {
            throw new Error(`PE section ${name} has truncated or invalid raw data: ${build.path}`);
        }

        const end = address + Math.max(virtualSize, size);

        if (address < headers || end > sizeOfImage || sections.some((prior) => address < prior.end && prior.address < end)) {
            throw new Error(`PE section ${name} lies outside or overlaps the mapped image: ${build.path}`);
        }

        sections.push({ address, end, raw, size });
    }

    const bytes = Buffer.alloc(sizeOfImage);

    buffer.copy(bytes, 0, 0, headers);

    for (const { address, raw, size } of sections) {
        buffer.copy(bytes, address, raw, raw + size);
    }

    return { bytes, base: Number(base), sizeOfImage };
}
