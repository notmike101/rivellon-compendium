import { scenarios } from './scenarios.js';

/**
 * Run a scenario in a top-level Edge page with fresh app storage.
 *
 * @param {object} command - Playwright command context from Vitest.
 * @param {import('playwright').BrowserContext} command.context - Provider browser context.
 * @param {import('playwright').Page} command.page - Vitest runner page.
 * @param {string} scenario - Scenario name.
 * @param {string} url - Production preview URL.
 * @returns {Promise<{ observations: object, pageErrors: string[], consoleErrors: string[] }>} Browser results.
 */
export async function runAppScenario({ context, page: runner }, scenario, url) {
    const app = await context.browser().newContext({ viewport: { width: 1_280, height: 850 } });
    const pageErrors = [];
    const consoleErrors = [];

    try {
        const page = await app.newPage();

        page.setDefaultTimeout(6_000);
        page.on('pageerror', (error) => pageErrors.push(error.message));
        page.on('console', (message) => {
            if (message.type() === 'error') {
                consoleErrors.push(message.text());
            }
        });

        try {
            const observations = await scenarios[scenario](page, url);

            return {
                observations: { ...observations, appOrigin: new URL(page.url()).origin, runnerOrigin: new URL(runner.url()).origin },
                pageErrors,
                consoleErrors,
            };
        } catch (error) {
            if (pageErrors.length || consoleErrors.length) {
                throw new Error(`${error.message}\nPage errors: ${JSON.stringify(pageErrors)}\nConsole errors: ${JSON.stringify(consoleErrors)}`, { cause: error });
            }

            throw error;
        } finally {
            await page.close();
        }
    } finally {
        await app.close();
    }
}
