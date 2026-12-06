import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const [, , install, ...extra] = process.argv;

if (!install?.trim() || extra.length > 0) {
    console.error('Usage: npm run test:native -- "<DOS2 install path>"');
    process.exitCode = 1;
} else {
    const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
    const cwd = fileURLToPath(new URL('../', import.meta.url));
    const result = spawnSync(process.execPath, [vitest, 'run', '--project', 'native'], {
        cwd,
        env: { ...process.env, DOS2_INSTALL: resolve(install) },
        stdio: 'inherit',
    });

    if (result.error || result.signal) {
        console.error(result.error?.message ?? `Native Vitest run stopped by ${result.signal}`);
    }

    process.exitCode = result.status ?? 1;
}
