import { execFile } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Vite exposes its Node API through conditional package exports.
// eslint-disable-next-line import/no-unresolved
import { preview } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Build and serve the production app on loopback.
 *
 * @param {number} [port] - Requested port. Zero lets Vite choose a free port.
 * @param {string} [outDir] - Build and preview directory.
 * @returns {Promise<{ url: string, close: () => Promise<void> }>} The preview URL and teardown.
 */
export async function startProductionPreview(port = 0, outDir = 'dist') {
    await promisify(execFile)(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', outDir], {
        cwd: root,
        env: { ...process.env, NODE_ENV: 'production' },
    });

    let pendingPreview;
    const server = await preview({
        root,
        build: { outDir },
        preview: { host: '127.0.0.1', port, strictPort: true },
        plugins: [{
            name: 'capture-browser-preview',
            /**
             * Capture the server so failed binds can remove Vite's signal handlers.
             *
             * @param {import('vite').PreviewServer} previewServer - Server before it starts listening.
             */
            configurePreviewServer(previewServer) {
                pendingPreview = previewServer;
            },
        }],
    }).catch(async (error) => {
        await pendingPreview?.close();

        throw error;
    });

    return {
        url: `http://127.0.0.1:${server.httpServer.address().port}/`,
        close: server.close,
    };
}

/**
 * Share the production URL with the browser project for this run.
 *
 * @param {import('vitest/node').TestProject} project - Browser project.
 * @returns {Promise<() => Promise<void>>} The preview teardown.
 */
export default async function setup(project) {
    const { url, close } = await startProductionPreview();

    project.provide('appUrl', url);

    return close;
}
