import {
    copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync,
    unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import sharp from 'sharp';

import { extractArtwork } from './extract_artwork.js';
import { extractBookArt } from './extract_book_art.js';
import { mine } from './mine.js';

const editions = ['Classic', 'Definitive Edition'];
const dataFiles = ['recipes', 'items', 'damage', 'attacks', 'catalog', 'acquisition', 'sources'];
const artFiles = [
    'banner.jpg', 'book-leather-container.webp', 'book-open.webp', 'book-page.webp', 'book-quadraat.ttf',
    'item-tooltip-frame.webp', 'journal-scroll-dots.webp', 'journal-scroll-down.webp',
    'journal-scroll-thumb-hover.webp', 'journal-scroll-thumb.webp', 'journal-scroll-up.webp',
];
const assetDir = 'public/assets';
const dataDir = 'public/data';
const iconPath = 'tools/mining/icon-map.json';
const directories = ['public', assetDir, dataDir, 'tools', 'tools/mining'];

/**
 * Check an edition-keyed object before using its sections.
 *
 * @param {object} value - Parsed JSON value.
 * @param {string} label - Dataset label for diagnostics.
 */
function checkEditions(value, label) {
    for (const edition of editions) {
        const section = value?.[edition];

        if (!section || typeof section !== 'object' || Array.isArray(section)) {
            throw new Error(`${label} is missing an object for ${edition}`);
        }
    }
}

/**
 * Check a crop against the dimensions of a staged atlas.
 *
 * @param {Array} sprite - Atlas filename and crop coordinates.
 * @param {Map} images - Staged image metadata keyed by name.
 * @param {string} label - Reference location for diagnostics.
 */
function checkSprite(sprite, images, label) {
    if (!Array.isArray(sprite) || sprite.length !== 5) {
        throw new Error(`Invalid sprite at ${label}`);
    }

    const [file, x, y, width, height] = sprite;
    const image = images.get(file);

    if (!image) {
        throw new Error(`Missing staged atlas ${file} at ${label}`);
    }

    if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width <= 0 || height <= 0
        || x + width > image.width || y + height > image.height) {
        throw new Error(`Sprite out of bounds in ${file} at ${label}`);
    }
}

/**
 * Check sprite properties, including those nested in skill and recipe records.
 *
 * @param {unknown} value - Parsed JSON subtree.
 * @param {Map} images - Staged atlas metadata.
 * @param {string} label - Dataset and property path.
 */
function checkDatasetSprites(value, images, label) {
    if (!value || typeof value !== 'object') {
        return;
    }

    for (const [key, child] of Object.entries(value)) {
        if (key === 'sprite') {
            if (child !== null) {
                checkSprite(child, images, label);
            }
        } else if (child && typeof child === 'object') {
            checkDatasetSprites(child, images, `${label}/${key}`);
        }
    }
}

/**
 * Validate the fixed UI art and every atlas named by the staged icon map.
 *
 * @param {string} assets - Staged asset directory.
 * @param {object} icons - Parsed icon map.
 * @param {object} datasets - Parsed staged datasets.
 * @returns {Promise<string[]>} Managed asset filenames to publish.
 */
async function validateArt(assets, icons, datasets) {
    checkEditions(icons, 'Icon map');
    const sprites = editions.flatMap((edition) => Object.entries(icons[edition])
        .map(([key, sprite]) => [`${edition}/${key}`, sprite]));
    const sheets = new Set();

    for (const [label, sprite] of sprites) {
        const file = sprite?.[0];

        if (typeof file !== 'string' || !/^[A-Za-z0-9_-]+\.webp$/u.test(file)) {
            throw new Error(`Invalid atlas filename ${file} at ${label}`);
        }

        sheets.add(file);
    }

    const filenames = [...new Set([...sheets, ...artFiles])];
    const images = new Map();
    const staged = new Set(readdirSync(assets, { withFileTypes: true })
        .filter((entry) => entry.isFile()).map((entry) => entry.name));

    for (const file of filenames) {
        const path = join(assets, file);

        if (!staged.has(file)) {
            throw new Error(`Missing or invalid staged asset ${file}`);
        }

        // Buffer input also releases the staged file before Windows rename or cleanup.
        const bytes = readFileSync(path);

        if (file.endsWith('.ttf')) {
            if (bytes.length < 12 || bytes.readUInt32BE() !== 65_536) {
                throw new Error(`Invalid staged TrueType font ${file}`);
            }
        } else {
            // eslint-disable-next-line no-await-in-loop
            const metadata = await sharp(bytes).metadata().catch((cause) => {
                throw new Error(`Invalid staged image ${file}`, { cause });
            });

            if (metadata.format !== (file.endsWith('.jpg') ? 'jpeg' : 'webp') || !metadata.width || !metadata.height) {
                throw new Error(`Invalid staged image ${file}`);
            }

            if (sheets.has(file)) {
                images.set(file, metadata);
            }
        }
    }

    for (const [label, sprite] of sprites) {
        checkSprite(sprite, images, label);
    }

    for (const [name, data] of Object.entries(datasets)) {
        checkDatasetSprites(data, images, name);
    }

    return filenames;
}

/**
 * Validate edition sections, recipe references and acquisition string indices.
 *
 * @param {object} datasets - Parsed staged datasets.
 */
function validateData(datasets) {
    const { recipes, items, damage, attacks, catalog, acquisition, sources } = datasets;

    for (const [name, data] of Object.entries({ items, damage, attacks, catalog, 'acquisition owners': acquisition?.owners })) {
        checkEditions(data, name);
    }

    const { strings, owners } = acquisition;

    if (!Array.isArray(recipes) || !Array.isArray(sources) || !Array.isArray(strings) || strings[0] !== null
        || !strings.slice(1).every((value) => typeof value === 'string')) {
        throw new Error('Invalid staged recipes, sources or acquisition strings');
    }

    const provenance = new Map();

    for (const { edition, archive, member, sha256, records } of sources) {
        const key = `${edition}: ${archive} / ${member}`;

        if (!editions.includes(edition) || !archive || !member || !/^[a-f0-9]{64}$/u.test(sha256)
            || !Number.isSafeInteger(records) || records < 0 || provenance.has(key)) {
            throw new Error(`Invalid recipe source record ${key}`);
        }

        provenance.set(key, records);
    }

    for (const { id, name, edition, ingredients, results, source } of recipes) {
        if (typeof id !== 'string' || !id.trim() || !name || !editions.includes(edition) || !Array.isArray(ingredients)
            || !ingredients.length || !ingredients.every((ingredient) => typeof ingredient?.id === 'string' && ingredient.id)
            || !Array.isArray(results)) {
            throw new Error(`Invalid recipe ${id} in ${edition}`);
        }

        const key = `${edition}: ${source}`;

        if (!(provenance.get(key) > 0)) {
            throw new Error(`Unresolved recipe source ${key} for ${id}`);
        }

        provenance.set(key, provenance.get(key) - 1);

        for (const output of results) {
            const result = output?.id;

            if (typeof result !== 'string' || !Object.hasOwn(items[edition], result) || !Object.hasOwn(catalog[edition], result)) {
                throw new Error(`Unresolved recipe result ${result} for ${id} in ${edition}`);
            }
        }
    }

    for (const [key, remaining] of provenance) {
        if (remaining !== 0) {
            throw new Error(`Recipe source count does not match ${key}`);
        }
    }

    for (const edition of editions) {
        const groups = [
            ...Object.values(catalog[edition]).filter((item) => item.sources !== undefined).map((item) => [item.id, item.sources]),
            ...Object.entries(owners[edition]),
        ];

        for (const [id, rows] of groups) {
            if (!Array.isArray(rows) || !rows.every((row) => Array.isArray(row) && row.length === 6
                && row.every((index) => Number.isInteger(index) && index >= 0 && index < strings.length))) {
                throw new Error(`Invalid acquisition source index in ${edition} for ${id}`);
            }
        }
    }
}

/**
 * Check all managed parent paths, optionally preparing missing directories for publication.
 *
 * @param {string} root - Canonical, existing checkout directory.
 * @param {Array<() => void>} [undo] - Rollback actions for directories created during publication.
 */
function checkDirectories(root, undo) {
    const rootInfo = lstatSync(root);

    if (!rootInfo.isDirectory() || realpathSync(root) !== root) {
        throw new Error(`Invalid output root ${root}`);
    }

    for (const directory of directories) {
        const path = join(root, directory);
        const info = lstatSync(path, { throwIfNoEntry: false });

        if (info && (!info.isDirectory() || info.dev !== rootInfo.dev || realpathSync(path) !== path)) {
            throw new Error(`Invalid output directory ${path}`);
        }

        if (!info && undo) {
            mkdirSync(path);
            undo.push(() => rmdirSync(path));
        }
    }
}

/**
 * Replace managed files with same-filesystem renames and undo changes on a failed publish.
 *
 * @param {string} stage - Private staging directory inside the checkout.
 * @param {string} root - Canonical checkout directory.
 * @param {string[]} files - Safe relative paths of validated staged files.
 */
function publish(stage, root, files) {
    checkDirectories(root);
    const backup = join(root, '.regenerate-publish');

    mkdirSync(backup);
    const undo = [];
    const rollbackErrors = [];

    try {
        checkDirectories(root, undo);

        for (const directory of directories) {
            mkdirSync(join(backup, directory));
        }

        const replacements = files.map((file) => {
            const destination = join(root, file);
            const original = lstatSync(destination, { throwIfNoEntry: false });
            const saved = join(backup, file);

            if (original) {
                if (!original.isFile()) {
                    throw new Error(`Invalid output file ${destination}`);
                }

                copyFileSync(destination, saved);
            }

            return { file, destination, original, saved };
        });

        // shortcut: atomic per file, add a transaction journal if crash recovery is required.
        for (const { file, destination, original, saved } of replacements) {
            renameSync(join(stage, file), destination);
            undo.push(original ? () => renameSync(saved, destination) : () => unlinkSync(destination));
        }
    } catch (error) {
        for (const restore of undo.reverse()) {
            try {
                restore();
            } catch (rollbackError) {
                rollbackErrors.push(rollbackError);
            }
        }

        if (rollbackErrors.length) {
            throw new AggregateError([error, ...rollbackErrors], `Publication rollback failed. Backups retained at ${backup}`);
        }

        throw error;
    } finally {
        if (!rollbackErrors.length) {
            rmSync(backup, { recursive: true });
        }
    }
}

/**
 * Determine whether a path is equal to or contained by another path.
 *
 * @param {string} root - Proposed ancestor directory.
 * @param {string} path - Canonical path to check.
 * @returns {boolean} Whether the path is within the proposed ancestor.
 */
function contains(root, path) {
    const difference = relative(root, path);

    return !isAbsolute(difference) && difference !== '..' && !difference.startsWith(`..${sep}`);
}

/**
 * Generate, validate, and publish the managed catalog and artwork files.
 *
 * @param {string} install - Read-only DOS2 installation directory.
 * @param {string} outputRoot - Existing checkout directory.
 * @returns {Promise<void>} Fulfilled after publication and cleanup.
 */
async function regenerate(install, outputRoot) {
    const root = realpathSync(outputRoot);
    const game = realpathSync(install);

    if (dirname(root) === root || !lstatSync(game).isDirectory() || contains(game, root) || contains(root, game)) {
        throw new Error('The output root must be separate from the game installation');
    }

    checkDirectories(root);
    const stage = mkdtempSync(join(root, '.regenerate-'));

    try {
        const assets = join(stage, assetDir);

        mkdirSync(assets, { recursive: true });
        const iconMap = await extractArtwork(game, assets);

        await extractBookArt(game, assets);
        mkdirSync(join(stage, 'tools/mining'), { recursive: true });
        writeFileSync(join(stage, iconPath), `${JSON.stringify(iconMap)}\n`);
        const mined = mine(game, iconMap);

        mkdirSync(join(stage, dataDir));
        const datasets = Object.fromEntries(dataFiles.map((name) => {
            const path = join(stage, dataDir, `${name}.json`);
            const json = JSON.stringify(mined[name]);

            if (json === undefined) {
                throw new Error(`Missing generated dataset ${name}`);
            }

            writeFileSync(path, `${json}\n`);

            return [name, JSON.parse(readFileSync(path, 'utf8'))];
        }));

        validateData(datasets);
        const files = await validateArt(assets, JSON.parse(readFileSync(join(stage, iconPath), 'utf8')), datasets);

        publish(stage, root, [
            ...files.map((name) => join(assetDir, name)),
            ...dataFiles.map((name) => join(dataDir, `${name}.json`)),
            iconPath,
        ]);
    } finally {
        rmSync(stage, { recursive: true });
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [, , install, ...extra] = process.argv;

    if (!install?.trim() || extra.length) {
        console.error('Usage: npm run regenerate -- "<DOS2 install>"');
        process.exitCode = 1;
    } else {
        await regenerate(install, fileURLToPath(new URL('../../', import.meta.url))).catch((error) => {
            console.error(error);
            process.exitCode = 1;
        });
    }
}

export { regenerate };
