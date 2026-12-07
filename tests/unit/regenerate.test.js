import { Buffer } from 'node:buffer';
import { readFileSync, renameSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import sharp from 'sharp';
import { expect, test, vi } from 'vitest';

import { extractArtwork } from '../../tools/mining/extract_artwork.js';
import { extractBookArt } from '../../tools/mining/extract_book_art.js';
import { mine } from '../../tools/mining/mine.js';
import { regenerate } from '../../tools/mining/regenerate.js';

vi.mock('node:fs', async (importOriginal) => {
    const fs = await importOriginal();

    return { ...fs, renameSync: vi.fn(fs.renameSync) };
});
vi.mock('../../tools/mining/extract_artwork.js', () => ({ extractArtwork: vi.fn() }));
vi.mock('../../tools/mining/extract_book_art.js', () => ({ extractBookArt: vi.fn() }));
vi.mock('../../tools/mining/mine.js', () => ({ mine: vi.fn() }));

const edition = 'Definitive Edition';
const atlas = 'Items_Icons.webp';
const atlasPath = 'public/assets/Items_Icons.webp';
const iconPath = 'tools/mining/icon-map.json';
const recipesPath = 'public/data/recipes.json';
const bookImages = [
    'book-leather-container.webp', 'book-open.webp', 'book-page.webp', 'item-tooltip-frame.webp',
    'journal-scroll-dots.webp', 'journal-scroll-down.webp', 'journal-scroll-thumb-hover.webp',
    'journal-scroll-thumb.webp', 'journal-scroll-up.webp',
];
const sentinels = {
    [atlasPath]: Buffer.from('original atlas'),
    [iconPath]: Buffer.from('original icon map'),
    [recipesPath]: Buffer.from('original recipes'),
    'public/assets/manual.txt': Buffer.from('unmanaged asset'),
    'public/data/manual.json': Buffer.from('unmanaged dataset'),
    'tools/mining/manual.txt': Buffer.from('unmanaged tool'),
};

/**
 * Prepare a checkout with prior outputs and game-independent extraction mocks.
 *
 * @param {(cleanup: () => Promise<void>) => void} onTestFinished - Registers temporary directory cleanup.
 * @returns {Promise<object>} Paths, extractor result and expected outputs.
 */
async function fixture(onTestFinished) {
    vi.resetAllMocks();
    const scratch = await mkdtemp(join(tmpdir(), 'dos2-regenerate-'));
    const root = join(scratch, 'checkout');
    const install = join(scratch, 'game');

    onTestFinished(() => rm(scratch, { recursive: true, force: true }));
    await mkdir(install);
    await Promise.all(Object.entries(sentinels).map(async ([file, bytes]) => {
        const path = join(root, file);

        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes);
    }));

    const image = sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } });
    const [webp, jpeg] = await Promise.all([image.clone().webp().toBuffer(), image.jpeg().toBuffer()]);
    const sprite = [atlas, 0, 0, 2, 2];
    const icons = { Classic: {}, [edition]: { widget: sprite } };
    const owner = [0, 1, 0, 0, 0, 0];
    const source = 'Game.pak / ItemCombos.txt';
    const datasets = {
        recipes: [{
            id: 'MakeWidget', name: 'Make Widget', edition, source, ingredients: [{ id: 'Metal' }],
            results: [{ id: 'Widget', sprite }],
        }],
        items: { Classic: {}, [edition]: { Widget: {} } },
        damage: { Classic: {}, [edition]: {} },
        attacks: { Classic: {}, [edition]: {} },
        catalog: { Classic: {}, [edition]: { Widget: { id: 'Widget', sprite, sources: [owner] } } },
        acquisition: { strings: [null, 'Merchant'], owners: { Classic: {}, [edition]: { Shop: [owner] } } },
        sources: [{ edition, archive: 'Game.pak', member: 'ItemCombos.txt', records: 1, sha256: 'f'.repeat(64) }],
    };

    extractArtwork.mockImplementation(async (_install, assets) => {
        await mkdir(assets, { recursive: true });
        await Promise.all([
            writeFile(join(assets, atlas), webp),
            writeFile(join(assets, 'banner.jpg'), jpeg),
            writeFile(join(assets, 'unmanaged.webp'), webp),
        ]);

        return icons;
    });
    extractBookArt.mockImplementation(async (_install, assets) => {
        await Promise.all([
            ...bookImages.map((name) => writeFile(join(assets, name), webp)),
            writeFile(join(assets, 'book-quadraat.ttf'), Buffer.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
        ]);
    });
    mine.mockReturnValue(datasets);

    return { root, install, icons, datasets, webp };
}

/**
 * Verify that all existing bytes survived and the stage was removed.
 *
 * @param {string} root - Checkout directory to inspect.
 * @returns {Promise<void>} Checks for preserved files and absent temporary paths.
 */
async function expectPreserved(root) {
    await Promise.all(Object.entries(sentinels).map(async ([file, bytes]) => {
        expect(await readFile(join(root, file)), file).toEqual(bytes);
    }));
    expect((await readdir(root)).sort()).toEqual(['public', 'tools']);
    expect((await readdir(join(root, 'public/assets'))).sort()).toEqual([atlas, 'manual.txt']);
}

test('preserves prior outputs when generation fails after artwork staging', async ({ onTestFinished }) => {
    const { root, install } = await fixture(onTestFinished);

    mine.mockImplementation(() => {
        throw new Error('mining failed');
    });

    await expect(regenerate(install, root)).rejects.toThrow('mining failed');
    await expectPreserved(root);
});

test('blocks publication when an icon references a missing staged atlas', async ({ onTestFinished }) => {
    const { root, install, icons } = await fixture(onTestFinished);

    icons[edition].missing = ['missing.webp', 0, 0, 1, 1];

    await expect(regenerate(install, root)).rejects.toThrow('missing.webp');
    await expectPreserved(root);
});

test('blocks publication when an icon references a path outside the asset directory', async ({ onTestFinished }) => {
    const { root, install, icons } = await fixture(onTestFinished);

    icons[edition].outside = ['../external.webp', 0, 0, 1, 1];

    await expect(regenerate(install, root)).rejects.toThrow('../external.webp');
    await expectPreserved(root);
});

test('names the corrupt staged image without publishing any outputs', async ({ onTestFinished }) => {
    const { root, install } = await fixture(onTestFinished);
    const extract = extractArtwork.getMockImplementation();

    extractArtwork.mockImplementation(async (game, assets) => {
        const icons = await extract(game, assets);

        await writeFile(join(assets, atlas), 'Invalid WebP bytes');

        return icons;
    });

    await expect(regenerate(install, root)).rejects.toThrow(atlas);
    await expectPreserved(root);
});

test('blocks publication when a dataset sprite exceeds the staged atlas bounds', async ({ onTestFinished }) => {
    const { root, install, datasets } = await fixture(onTestFinished);

    datasets.items[edition].Widget.skills = [{ name: 'Example', sprite: [atlas, 1, 0, 2, 2] }];

    await expect(regenerate(install, root)).rejects.toThrow(/out of bounds/);
    await expectPreserved(root);
});

test('blocks publication when a recipe result does not resolve', async ({ onTestFinished }) => {
    const { root, install, datasets } = await fixture(onTestFinished);

    datasets.recipes[0].results[0].id = 'UnknownWidget';

    await expect(regenerate(install, root)).rejects.toThrow('UnknownWidget');
    await expectPreserved(root);
});

test('blocks publication when an acquisition owner has a dangling string index', async ({ onTestFinished }) => {
    const { root, install, datasets } = await fixture(onTestFinished);

    datasets.acquisition.owners[edition].Shop = [[0, 99, 0, 0, 0, 0]];

    await expect(regenerate(install, root)).rejects.toThrow(/source index/);
    await expectPreserved(root);
});

test('blocks publication when a recipe references a missing provenance record', async ({ onTestFinished }) => {
    const { root, install, datasets } = await fixture(onTestFinished);

    datasets.recipes[0].source = 'Patch.pak / Missing.txt';

    await expect(regenerate(install, root)).rejects.toThrow('Patch.pak / Missing.txt');
    await expectPreserved(root);
});

test('rejects an asset directory that redirects outside the output root', async ({ onTestFinished }) => {
    const { root, install } = await fixture(onTestFinished);
    const assets = join(root, 'public/assets');

    await rm(assets, { recursive: true });
    await writeFile(join(install, atlas), sentinels[atlasPath]);
    await symlink(install, assets, 'junction');

    await expect(regenerate(install, root)).rejects.toThrow(/public[/\\]assets/);
    expect(await readFile(join(install, atlas))).toEqual(sentinels[atlasPath]);
    expect(await readdir(install)).toEqual([atlas]);
});

test('rejects an output root inside the installation', async ({ onTestFinished }) => {
    const { install } = await fixture(onTestFinished);
    const root = join(install, 'checkout');

    await mkdir(root);
    await expect(regenerate(install, root)).rejects.toThrow(/installation/);
    expect(await readdir(root)).toEqual([]);
});

test('restores replacements and removes newly published files when a rename fails', async ({ onTestFinished }) => {
    const { root, install, webp } = await fixture(onTestFinished);
    const rename = renameSync.getMockImplementation();

    renameSync.mockImplementation((from, to) => {
        if (join(root, iconPath) === to) {
            expect(readFileSync(join(root, atlasPath))).toEqual(webp);
            expect(JSON.parse(readFileSync(join(root, recipesPath), 'utf8'))[0].id).toBe('MakeWidget');
            throw new Error('locked destination');
        }

        rename(from, to);
    });

    await expect(regenerate(install, root)).rejects.toThrow('locked destination');
    await expectPreserved(root);
});

test('publishes all managed outputs and preserves unrelated files', async ({ onTestFinished }) => {
    const { root, install, datasets, icons, webp } = await fixture(onTestFinished);

    await regenerate(install, root);

    for (const [name, dataset] of Object.entries(datasets)) {
        // eslint-disable-next-line no-await-in-loop
        expect(JSON.parse(await readFile(join(root, 'public/data', `${name}.json`), 'utf8'))).toEqual(dataset);
    }

    expect(JSON.parse(await readFile(join(root, iconPath), 'utf8'))).toEqual(icons);
    expect(await readFile(join(root, atlasPath))).toEqual(webp);
    expect((await readdir(join(root, 'public/assets'))).sort()).toEqual([
        atlas, 'banner.jpg', 'book-quadraat.ttf', 'manual.txt', ...bookImages,
    ].sort());
    expect(await readFile(join(root, 'public/assets/manual.txt'))).toEqual(sentinels['public/assets/manual.txt']);
    expect(await readFile(join(root, 'public/data/manual.json'))).toEqual(sentinels['public/data/manual.json']);
    expect(await readFile(join(root, 'tools/mining/manual.txt'))).toEqual(sentinels['tools/mining/manual.txt']);
    expect((await readdir(root)).sort()).toEqual(['public', 'tools']);
});
