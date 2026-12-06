import { expect, inject, test } from 'vitest';
// Vitest resolves this entry in its browser project.
// eslint-disable-next-line import/no-unresolved
import { commands } from 'vitest/browser';

test('checks the offline index, item routes, add-ons, and combat in both editions', async () => {
    const { observations, pageErrors, consoleErrors } = await commands.runAppScenario('full', inject('appUrl'));
    const { aliasCounts, attarRoutes, entries, indexStatus, widthsByEdition } = observations;
    const widths = [320, 480, 650, 800, 1_000, 1_280, 1_920];

    expect.soft(pageErrors).toEqual([]);
    expect.soft(consoleErrors).toEqual([]);
    expect(Object.keys(aliasCounts).sort()).toEqual(['Classic', 'Definitive Edition']);
    expect(aliasCounts.Classic).toBeGreaterThan(0);
    expect(aliasCounts['Definitive Edition']).toBeGreaterThan(0);
    expect(attarRoutes).toBe(6);
    expect(indexStatus).toBe(`${entries.toLocaleString('en-US')} entries · 1,005 recipes`);
    expect(widthsByEdition).toEqual({
        Classic: [widths, widths],
        'Definitive Edition': [widths, widths],
    });
});

test('captures uncaught page errors and console errors separately in the Edge app page', async () => {
    const url = inject('appUrl');
    const { observations, pageErrors, consoleErrors } = await commands.runAppScenario('diagnostics', url);

    expect.soft(pageErrors).toEqual(['DOS2 browser check uncaught page error']);
    expect.soft(consoleErrors).toEqual(['DOS2 browser check console error']);
    expect(observations.userAgent).toMatch(/\bEdg\//u);
    expect(observations.appOrigin).toBe(new URL(url).origin);
    expect(observations.runnerOrigin).toBe(globalThis.location.origin);
    expect(observations.runnerOrigin).not.toBe(observations.appOrigin);
});

test('rejects two matching headings when only one is focused', async () => {
    await expect(commands.runAppScenario('duplicateFocus', inject('appUrl'))).rejects.toThrow(/strict mode violation:.*resolved to 2 elements/u);
});
