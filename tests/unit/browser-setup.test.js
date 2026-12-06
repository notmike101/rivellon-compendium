import { once } from 'node:events';
import { createServer } from 'node:net';

import { expect, test } from 'vitest';

import { startProductionPreview } from '../browser/setup.js';

test('rejects a stale preview server', async () => {
    const owner = createServer();
    const listening = once(owner, 'listening');

    owner.listen(0, '127.0.0.1');
    await listening;

    const attempt = startProductionPreview(owner.address().port);

    try {
        await expect(attempt).rejects.toThrow(/port|already in use/i);
    } finally {
        try {
            const unexpectedPreview = await attempt.catch(() => undefined);

            await unexpectedPreview?.close();
        } finally {
            await new Promise((resolve) => {
                owner.close(resolve);
            });
        }
    }
});
