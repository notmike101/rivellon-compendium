import { playwright } from '@vitest/browser-playwright';

import { runAppScenario } from './tests/browser/commands.js';

export default {
    test: {
        projects: [
            {
                test: {
                    name: 'unit',
                    environment: 'node',
                    include: ['tests/unit/**/*.test.js'],
                },
            },
            {
                test: {
                    name: 'native',
                    environment: 'node',
                    include: ['tests/native/**/*.test.js'],
                },
            },
            {
                test: {
                    name: 'browser',
                    globalSetup: ['tests/browser/setup.js'],
                    testTimeout: 120_000,
                    attachmentsDir: 'node_modules/.cache/vitest-browser/attachments',
                    include: ['tests/browser/**/*.test.js'],
                    browser: {
                        enabled: true,
                        headless: true,
                        screenshotDirectory: 'node_modules/.cache/vitest-browser/screenshots',
                        provider: playwright({ launchOptions: { channel: 'msedge', args: ['--disable-gpu'] } }),
                        instances: [{ browser: 'chromium' }],
                        commands: { runAppScenario },
                    },
                },
            },
        ],
    },
};
