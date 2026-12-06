import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import { expect, test } from 'vitest';

import { startProductionPreview } from '../browser/setup.js';

test('rejects a stale preview server and cleans up the failed bind', async ({ onTestFinished }) => {
    const outDir = await mkdtemp(join(tmpdir(), 'dos2-preview-'));

    onTestFinished(() => rm(outDir, { recursive: true, force: true }));

    const owner = createServer();
    const listening = once(owner, 'listening');

    owner.listen(0, '127.0.0.1');
    await listening;
    onTestFinished(() => new Promise((resolve) => {
        owner.close(resolve);
    }));

    const { port } = owner.address();
    const signalListeners = process.listeners('SIGTERM');
    const attempt = startProductionPreview(port, outDir);

    try {
        await expect.soft(attempt).rejects.toHaveProperty('message', `Port ${port} is already in use`);
        expect.soft(await readdir(outDir)).toContain('index.html');
        expect(process.listeners('SIGTERM')).toEqual(signalListeners);
    } finally {
        const unexpectedPreview = await attempt.catch(() => undefined);

        await unexpectedPreview?.close();
    }
});
