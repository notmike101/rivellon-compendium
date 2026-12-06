/* eslint-disable no-await-in-loop -- Each iteration uses the same app page and changes its state. */

import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import { expect } from 'vitest';

const catalog = JSON.parse(readFileSync(new URL('../../public/data/catalog.json', import.meta.url), 'utf8'));
const recipes = JSON.parse(readFileSync(new URL('../../public/data/recipes.json', import.meta.url), 'utf8'));
const metadata = JSON.parse(readFileSync(new URL('../../public/data/items.json', import.meta.url), 'utf8'));
const definitive = 'Definitive Edition';
const definitiveItems = catalog[definitive];
const definitiveRecipes = recipes.filter(({ edition }) => edition === definitive);
const responsiveWidths = [320, 480, 650, 800, 1_000, 1_280, 1_920];
const formatCount = new Intl.NumberFormat('en-US').format;

/**
 * Construct a direct item route in the built app.
 *
 * @param {string} url - App URL.
 * @param {string} item - Item name or alias.
 * @param {string} [edition] - Game edition.
 * @returns {string} App item route.
 */
function itemUrl(url, item, edition = definitive) {
    const route = new URL(url);

    route.search = new URLSearchParams({ item, edition }).toString();

    return route.href;
}

/**
 * Retry a locator observation within the baseline's six-second timeout.
 *
 * @param {() => Promise<void>} assertion - Read and assert current locator state.
 * @returns {Promise<void>} Resolves when the assertion passes.
 */
async function waitForObservation(assertion) {
    const deadline = Date.now() + 6_000;

    while (true) {
        try {
            await assertion();

            return;
        } catch (error) {
            if (error.name !== 'AssertionError' || Date.now() >= deadline) {
                throw error;
            }

            await delay(50);
        }
    }
}

/**
 * Normalize locator text the way Playwright's text assertions do.
 *
 * @param {string} text - DOM text.
 * @returns {string} Text with collapsed whitespace.
 */
function normalize(text) {
    return text.trim().replaceAll(/\s+/gu, ' ');
}

/**
 * Make web-first checks of Playwright locators with Vitest assertions.
 *
 * @param {import('playwright').Page} page - App page.
 * @returns {(locator: import('playwright').Locator) => object} Locator checks for this page.
 */
function locatorChecks(page) {
    /* eslint-disable jsdoc/require-jsdoc -- The closures below implement this test's locator checks. */
    return (locator) => {
        const label = locator.toString();
        const checkText = (assertion) => waitForObservation(async () => {
            assertion(normalize(await locator.textContent()));
        });

        return {
            toBeVisible: () => locator.waitFor({ state: 'visible' }),
            toBeHidden: () => locator.waitFor({ state: 'hidden' }),
            toBeFocused: () => waitForObservation(async () => {
                expect(await locator.evaluate((element) => element === element.getRootNode().activeElement), label).toBe(true);
            }),
            toHaveAccessibleName: (name) => locator.and(page.getByRole('button', { name, exact: true })).waitFor(),
            toHaveAttribute: (name, value) => waitForObservation(async () => {
                expect(await locator.getAttribute(name), label).toBe(value);
            }),
            toHaveCount: (count) => waitForObservation(async () => {
                expect(await locator.count(), label).toBe(count);
            }),
            toHaveValue: (value) => waitForObservation(async () => {
                expect(await locator.inputValue(), label).toBe(value);
            }),
            toHaveText: (text) => {
                if (Array.isArray(text)) {
                    return waitForObservation(async () => {
                        expect((await locator.allTextContents()).map(normalize), label).toEqual(text);
                    });
                }

                return checkText((actual) => {
                    if (text instanceof RegExp) {
                        expect(actual, label).toMatch(text);
                    } else {
                        expect(actual, label).toBe(text);
                    }
                });
            },
            toContainText: (text) => checkText((actual) => {
                if (text instanceof RegExp) {
                    expect(actual, label).toMatch(text);
                } else {
                    expect(actual, label).toContain(text);
                }
            }),
            notToContainText: (text) => checkText((actual) => {
                expect(actual, label).not.toContain(text);
            }),
        };
    };
    /* eslint-enable jsdoc/require-jsdoc */
}

/**
 * Exercise each mined alias and the Attar direct routes in both editions.
 *
 * @param {import('playwright').Page} page - App page.
 * @param {string} url - App URL.
 * @returns {Promise<object>} Number of routes checked by edition.
 */
async function aliases(page, url) {
    const check = locatorChecks(page);

    await page.goto(itemUrl(url, 'VUL_Feather_Normal'));
    await check(page.locator('#item-page-title')).toHaveText('Vulture Feather');
    await check(page.locator('.item-properties')).toContainText('Availability in play is unverified.');
    await check(page.locator('.dossier-heading .tile')).toHaveCount(0);

    const aliasCounts = {};

    // Exercise every mined alias through the same history navigation as item-page links.
    for (const [edition, variants] of Object.entries(catalog)) {
        const routes = new Map();
        const direct = new Set(Object.values(variants).map(({ name }) => name));

        for (const [catalogId, item] of Object.entries(variants)) {
            const { name, templateIds = [], aliases: itemAliases = [] } = item;

            for (const id of templateIds) {
                expect(variants).not.toHaveProperty(id);
            }

            const keys = [...templateIds, ...itemAliases];

            if (templateIds.length) {
                keys.push(catalogId);
            }

            for (const key of keys) {
                if (!routes.has(key)) {
                    routes.set(key, new Set());
                }

                routes.get(key).add(name);
            }
        }

        const cases = [...routes].map(([name, expected]) => [name, direct.has(name) ? [name] : [...expected].sort()]);
        const problems = await page.evaluate(([edition, cases]) => {
            const failures = [];

            for (const [name, expected] of cases) {
                history.replaceState(null, '', `?${new URLSearchParams({ edition, item: name })}`);
                globalThis.dispatchEvent(new PopStateEvent('popstate'));
                const title = document.querySelector('#item-page-title')?.textContent;
                const links = [...document.querySelectorAll('#item-page-scroll a')].map((link) => link.textContent);

                if (expected.length === 1 ? title !== expected[0] : !expected.every((label) => links.includes(label))) {
                    failures.push([name, expected, title]);
                }
            }

            return failures;
        }, [edition, cases]);

        expect(problems, edition).toEqual([]);
        aliasCounts[edition] = cases.length;
    }

    let attarRoutes = 0;

    for (const edition of [definitive, 'Classic']) {
        for (const name of ['Attar of the Blood Rose', 'Blood Rose Elixir', '8c89072f-820b-46cb-83af-757b3d469c93']) {
            await page.goto(itemUrl(url, name, edition));
            await check(page.locator('#item-page-title')).toHaveText('Attar of the Blood Rose');
            const attar = page.locator('#item-page');

            await check(attar.getByRole('heading', { name: 'Crafting methods' })).toBeVisible();
            await check(attar.getByRole('link', { name: 'Empty Potion Bottle' })).toBeVisible();
            await check(attar.getByRole('link', { name: 'Blood Rose', exact: true })).toBeVisible();

            for (const attribute of ['Strength', 'Finesse', 'Intelligence', 'Constitution', 'Memory', 'Wits']) {
                await check(attar.getByText(`+1 ${attribute}`, { exact: true })).toBeVisible();
            }

            await check(attar.getByText('Duration: No turn limit', { exact: true })).toBeVisible();
            attarRoutes++;
        }
    }

    return { aliasCounts, attarRoutes };
}

/**
 * Exercise the index, item dossiers, filters, and add-on state.
 *
 * @param {import('playwright').Page} page - App page.
 * @param {string} url - App URL.
 * @returns {Promise<object>} Definitive Edition index totals.
 */
async function indexAndItems(page, url) {
    const check = locatorChecks(page);
    const recipeNames = new Map();

    for (const recipe of definitiveRecipes) {
        const names = recipe.results.length ? recipe.results.map(({ name }) => name) : [recipe.name];

        for (const name of new Set(names)) {
            recipeNames.set(name, (recipeNames.get(name) ?? 0) + 1);
        }
    }

    /**
     * Count unique entries for one gear subtype.
     *
     * @param {string} type - Gear subtype.
     * @returns {number} Number of names.
     */
    const gearCount = (type) => new Set(Object.values(definitiveItems).filter(({ gear }) => gear === type).map(({ name }) => name)).size;

    await page.goto(url);
    await check(page.locator('.binding').getByRole('heading', { name: 'The Rivellon Compendium', exact: true })).toBeVisible();
    expect(await page.title()).toBe('The Rivellon Compendium · Divinity: Original Sin II');
    const search = page.locator('#search');
    const headerSearch = page.locator('.binding #search');

    await check(headerSearch).toBeVisible();
    const entries = page.locator('#entries article');
    const status = page.locator('#status');
    const expectedNames = new Set([...recipeNames.keys(), ...Object.values(definitiveItems).map(({ name }) => name)]);

    await check(status).toHaveText(`${formatCount(expectedNames.size)} entries · ${formatCount(definitiveRecipes.length)} recipes`);
    await check(entries).toHaveCount(expectedNames.size);
    const initialIndex = { entries: await entries.count(), indexStatus: await status.textContent() };

    await check(page.getByRole('heading', { name: 'Acid Infusion Skillbook', exact: true })).toHaveCount(1);
    await search.fill('Blood Rose Elixir');
    await check(entries.first().locator('h3')).toHaveText('Attar of the Blood Rose');
    await search.fill('Pincers');
    await check(entries.first().locator('h3')).toHaveText('Tongs');
    await search.fill('Toy');
    await check(entries.first().locator('h3')).toHaveText('Toy Barrel');
    await check(entries.getByRole('heading', { name: 'Toy Crossbow', exact: true })).toHaveCount(1);
    await check(entries.getByRole('heading', { name: 'Acid Spores Skillbook', exact: true })).toHaveCount(0);
    await search.fill('Poisoned Axe');
    await check(entries.first().getByRole('heading', { name: 'Poisoned Axe', exact: true })).toBeVisible();
    const [, axeX, axeY] = definitiveRecipes.find(({ id }) => id === 'Poison_Axe').sprite;

    expect(await entries.first().locator('.tile').evaluate((element) => element.style.backgroundPosition)).toBe(`${-axeX}px ${-axeY}px`);
    await search.fill('First Aid');
    await check(entries.first().locator('h3')).toHaveText('First Aid Skillbook');
    await search.fill('Toyseller Sanders');
    await check(entries).toHaveCount(0);
    await search.fill('');
    await page.locator('#crafting').selectOption('yes');
    const craftedNames = new Set(definitiveRecipes.flatMap(({ results }) => results.map(({ name }) => name)));

    await check(entries).toHaveCount(craftedNames.size);
    await page.locator('#crafting').selectOption('no');
    await check(entries).toHaveCount(expectedNames.size - craftedNames.size);
    await page.locator('#crafting').selectOption('');
    const chapters = page.locator('#categories button');
    const names = await chapters.evaluateAll((buttons) => buttons.map((button) => button.dataset.category));

    expect(names).toEqual(expect.arrayContaining(['Skillbooks', 'Scrolls', 'Materials', 'Tools & Containers', 'Books & Notes', 'Quest Items', 'Miscellaneous']));
    expect(names).not.toContain('Grimoire');
    expect(names).not.toContain('Objects');
    await check(entries.locator('.method')).toHaveCount(0);
    const detail = page.locator('#item-page');
    const back = page.getByRole('link', { name: 'Back to the index' });
    const inspector = page.getByRole('tooltip');

    /**
     * Open an index result and verify heading focus.
     *
     * @param {string} name - Item link name.
     * @param {object} [options] - Click target options.
     * @param {boolean} [options.icon] - Click the icon within the link.
     * @returns {Promise<import('playwright').Locator>} Item detail locator.
     */
    async function openItem(name, { icon = false } = {}) {
        const link = entries.getByRole('link', { name: name, exact: true });

        await (icon ? link.locator('.art') : link).click();
        await check(detail.getByRole('heading', { name: name, exact: true, level: 2 })).toBeFocused();
        await check(search).toBeVisible();

        return detail;
    }

    /** Return to the same index state. */
    async function returnToIndex() {
        await back.click();
        await check(search).toBeVisible();
    }

    /**
     * Resize and confirm that only the index pane scrolls.
     *
     * @param {number} width - Viewport width.
     * @param {number} height - Viewport height.
     * @returns {Promise<void>} Layout check completion.
     */
    async function checkLayout(width, height) {
        await page.setViewportSize({ width: width, height: height });
        const pane = page.locator('#index-scroll');
        const fixed = ['.binding', '.page-head'].map((selector) => page.locator(selector));
        const before = await Promise.all(fixed.map((control) => control.boundingBox()));

        expect(await pane.evaluate((e) => e.clientHeight > 40 && e.scrollHeight > e.clientHeight)).toBe(true);
        await pane.evaluate((e) => e.scrollTop = e.scrollHeight);
        expect(await pane.evaluate((e) => e.scrollTop > 0)).toBe(true);
        expect(await Promise.all(fixed.map((control) => control.boundingBox()))).toEqual(before);
        expect((await page.locator('.binding').boundingBox()).width).toEqual(width);
        const book = await page.locator('.book').boundingBox();

        expect(book.y + book.height).toBe(height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth && scrollY === 0)).toBe(true);
    }

    for (const [width, height] of [[320, 568], [390, 844], [568, 320]]) {
        await checkLayout(width, height);
        expect((await page.locator('#index-scroll').boundingBox()).height).toBeGreaterThanOrEqual(height * 0.70);
        await check(search).toBeVisible();
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await search.click();
    await page.setViewportSize({ width: 390, height: 480 });
    await check(search).toBeFocused();
    await search.fill('Haste Scroll');
    await check(entries.getByRole('heading', { name: 'Haste Scroll', exact: true })).toBeVisible();
    await search.fill('');
    await page.locator('#index-scroll').focus();
    const browseButton = page.locator('#open-browse');
    const browsePanel = page.getByRole('dialog', { name: 'Filters' });
    const mobilePane = page.locator('#index-scroll');

    await mobilePane.evaluate((e) => e.scrollTop = 600);
    await browseButton.click();
    await check(browsePanel).toBeVisible();
    await browsePanel.press('Escape');
    await check(browsePanel).toBeHidden();
    expect(await mobilePane.evaluate((e) => e.scrollTop)).toEqual(600);
    await browseButton.click();
    await check(browsePanel).toBeVisible();
    await browsePanel.getByRole('button', { name: 'Potions', exact: false }).click();
    await check(browsePanel).toBeVisible();
    await browsePanel.locator('#crafting').selectOption('yes');
    await browsePanel.press('Escape');
    await check(browseButton).toBeFocused();
    await check(browseButton).toHaveAccessibleName('Filters, active');
    await browseButton.click();
    await browsePanel.getByRole('button', { name: 'Reset filters', exact: true }).click();
    await check(browseButton).toHaveAccessibleName('Filters');
    await browsePanel.getByText('Jump to a letter', { exact: true }).click();
    await browsePanel.getByRole('button', { name: 'Jump to S', exact: true }).click();
    await check(browsePanel).toBeHidden();
    await check(page.locator('article:focus h3')).toHaveText(/^S/u);
    await browseButton.click();
    await browsePanel.getByText('Game and tools', { exact: true }).click();
    await browsePanel.getByRole('button', { name: 'Character profiles' }).click();
    const profiles = page.getByRole('dialog', { name: 'Character profiles' });

    await check(profiles).toBeVisible();
    await profiles.press('Escape');
    await check(browseButton).toBeFocused();
    await browseButton.click();
    await page.setViewportSize({ width: 651, height: 720 });
    await check(browsePanel).toBeHidden();
    await check(page.locator('#index-contents #categories')).toBeVisible();

    for (const size of [[1_920, 1_080], [1_280, 720], [320, 720]]) {
        await checkLayout(...size);
    }

    await page.setViewportSize({ width: 1_280, height: 850 });
    await page.locator('#letters').getByRole('button', { name: 'Jump to S', exact: true }).click();
    await check(page.locator('article:focus h3')).toHaveText(/^S/u);
    expect(await page.locator('#index-scroll').evaluate((e) => e.scrollTop > 0)).toBe(true);
    await page.locator('#letters').getByRole('button', { name: 'Jump to A', exact: true }).click();
    await check(page.locator('article:focus h3')).toHaveText(/^A/u);
    const rail = page.locator('#journal-scroll');
    const slider = page.getByRole('slider', { name: 'Recipe scroll position' });
    const pane = page.locator('#index-scroll');

    await rail.getByRole('button', { name: 'Scroll recipes down' }).click();
    await page.waitForFunction(() => document.querySelector('#index-scroll').scrollTop > 0);
    await slider.press('End');
    await page.waitForFunction(() => {
        const pane = document.querySelector('#index-scroll');

        return Math.abs(pane.scrollHeight - pane.clientHeight - pane.scrollTop) < 2;
    });
    await slider.press('Home');
    expect(await pane.evaluate((e) => e.scrollTop)).toEqual(0);
    const bounds = await slider.boundingBox();

    await page.mouse.move(bounds.x + (bounds.width / 2), bounds.y + 13);
    await page.mouse.down();
    await page.mouse.move(bounds.x + (bounds.width / 2), bounds.y + (bounds.height / 2), { steps: 5 });
    await page.mouse.up();
    const percent = Number.parseInt(await slider.getAttribute('aria-valuetext'), 10);

    expect(percent).toBeGreaterThan(25);
    expect(percent).toBeLessThan(75);
    await search.fill('Acid Infusion Skillbook');
    const acid = await openItem('Acid Infusion Skillbook', { icon: true });
    const acidMethods = acid.locator('.dossier-records .recipe');

    await check(acidMethods).toHaveCount(recipeNames.get('Acid Infusion Skillbook'));
    await check(acidMethods.getByRole('heading', { name: 'What you need' })).toHaveCount(recipeNames.get('Acid Infusion Skillbook'));
    await check(acid.locator('.dossier-records > section > details')).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Item sections' }).getByRole('button', { name: 'Crafting methods' }).click();
    await check(acid.getByRole('heading', { name: 'Crafting methods' })).toBeFocused();
    expect(page.url()).toContain('?item=');
    await page.reload();
    await check(acid.getByRole('heading', { name: 'Acid Infusion Skillbook', exact: true, level: 2 })).toBeVisible();
    await page.goBack();
    await check(search).toHaveValue('Acid Infusion Skillbook');
    await check(entries.getByRole('link', { name: 'Acid Infusion Skillbook', exact: true })).toBeFocused();
    await page.goForward();
    await check(acid.getByRole('heading', { name: 'Acid Infusion Skillbook', exact: true, level: 2 })).toBeVisible();
    await returnToIndex();
    await search.fill('Medium Healing Potion');
    const potion = await openItem('Medium Healing Potion');

    await check(potion).toContainText('Disguised poison');
    await returnToIndex();

    for (const [name, atlas] of [['Blessed Vulture Feather', 'Icons_DOS2_LarianMods'], ['Haste Scroll', 'Items_Books']]) {
        await search.fill(name);
        const item = entries.filter({ has: page.getByRole('heading', { name: name, exact: true }) });

        expect(await item.locator('.item-head .tile').evaluate((element) => getComputedStyle(element).backgroundImage)).toContain(atlas);
    }

    await search.fill('apple pie oven');
    await check(entries).toHaveCount(0);
    await search.fill('apple pie dough');
    await check(entries.getByRole('heading', { name: 'Apple Pie', exact: true })).toHaveCount(1);
    await search.fill('Improvised Staff');
    const staff = await openItem('Improvised Staff');
    const variable = staff.locator('.dossier-records .recipe').filter({ hasText: 'Variable outcome' }).first();

    await staff.getByText('Option 4', { exact: false }).first().waitFor();
    const target = variable.locator('.method-output').filter({ hasText: 'Option 3' }).getByRole('button');

    await variable.locator('.method-output').filter({ hasText: 'Option 2' }).getByRole('button').press('Tab');
    await check(target).toBeFocused();
    await check(inspector).toContainText('Poison damage');
    await check(inspector).toContainText('Intelligence 12');
    await check(inspector).toContainText('Staff Of Magus');
    await target.press('Escape');
    await check(inspector).toBeHidden();
    await target.click();
    await check(inspector).toContainText('Poison damage');
    await target.click();
    await check(inspector).toBeHidden();
    await returnToIndex();
    await search.fill('Haste Scroll');
    await check(entries.filter({ has: page.getByRole('link', { name: 'Haste Scroll', exact: true }) })).toContainText('1 AP to use');
    const haste = await openItem('Haste Scroll');

    await check(haste).toContainText('Casts skill');
    await check(haste).toContainText('1 AP to use');
    await check(haste).toContainText('an additional 1 AP per turn');
    await check(haste).toContainText('Applies Hasted for 2 turns');
    await check(haste.getByRole('heading', { name: 'Crafting methods' })).toBeVisible();
    await returnToIndex();
    await search.fill('Necrofire Infusion Scroll');
    const infusion = await openItem('Necrofire Infusion Scroll');

    await check(infusion).toContainText('No crafting recipe is recorded for this scroll');
    await check(infusion.locator('.dossier-records .recipe')).toHaveCount(0);
    await infusion.getByRole('link', { name: 'Necrofire Infusion Skillbook', exact: true }).click();
    await check(detail.getByRole('heading', { name: 'Necrofire Infusion Skillbook', exact: true, level: 2 })).toBeFocused();
    await check(detail.locator('.dossier-records .recipe')).toHaveCount(3);
    await returnToIndex();
    const spellExamples = {
        'Grasp of the Starved Skillbook': ['blood surfaces and clouds', '2 AP', '2 Source', '2 memory slots', '5 turn cooldown', 'Requires Necromancer 3', 'Range: 13 m', 'Resisted by Physical Armour'],
        'Grasp of the Starved Scroll': ['2 AP to use this item', 'Learned spell', '2 Source'],
        'Nailbomb Grenade': ['2 AP to use this item', 'Blast radius: 4 m', 'Applies Bleeding for 3 turns'],
    };

    for (const [name, phrases] of Object.entries(spellExamples)) {
        await search.fill(name);
        const properties = (await openItem(name)).locator('.item-properties').first();

        for (const phrase of phrases) {
            await check(properties).toContainText(phrase);
        }

        await returnToIndex();
    }

    expect(metadata.Classic.SKILLBOOK_Necromancy_GraspOfTheStarved.skills[0].effects.length).toBeGreaterThan(0);
    await search.fill('Potent Ferocity Herbmix');
    const herbmix = await openItem('Potent Ferocity Herbmix');

    await check(herbmix.locator('.item-properties')).toContainText('+2 starting AP');
    const effect = herbmix.locator('.recipe').filter({ hasText: 'Applies Ferocity to the character using the Dreamer Pipe.' });

    await check(effect).toContainText('+2 AP recovery per turn');
    await check(effect).toContainText('Duration: 600 seconds');
    await returnToIndex();
    await search.fill('boneduts');
    await check(status).toContainText('Close spelling matches');
    await check(entries.getByRole('heading', { name: 'Bonedust', exact: true })).toHaveCount(1);
    await search.fill('Bonedust');
    await check(status).notToContainText('Close spelling matches');
    const bone = await openItem('Bonedust');

    await check(bone).toContainText(/Mortar And Pestle/iu);
    const records = bone.locator('.dossier-records');

    expect(await records.evaluate((e) => {
        const craft = e.querySelector('.recipe');

        return craft && !!(craft.compareDocumentPosition(e.querySelector('.acquisition')) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    await check(bone.getByRole('heading', { name: 'What you need' })).toBeVisible();
    await check(bone.getByText('Kept after crafting')).toBeVisible();
    await check(bone.getByRole('heading', { name: 'What you get' })).toBeVisible();
    await bone.locator('#item-page-title').hover();
    await check(inspector).toBeHidden();
    await bone.locator('.dossier-heading .art').hover();
    await check(inspector).toBeHidden();
    const mortar = bone.getByRole('link', { name: 'Mortar And Pestle', exact: true });

    await check(mortar.locator('.tile')).toHaveCount(1);
    await mortar.locator('.art').hover();
    await check(inspector).toContainText('Mortar And Pestle');
    await mortar.locator('.art').click();
    await check(detail.getByRole('heading', { name: 'Mortar And Pestle', exact: true, level: 2 })).toBeFocused();
    await check(inspector).toBeHidden();
    await page.goBack();
    await check(detail.getByRole('heading', { name: 'Bonedust', exact: true, level: 2 })).toBeVisible();
    const recipe = records.locator('.recipe').first();

    await check(recipe.getByText('Recipe ID', { exact: false })).toBeHidden();
    await recipe.getByText('Game data', { exact: true }).click();
    await check(recipe.getByText('Recipe ID', { exact: false })).toBeVisible();
    const pixie = bone.getByRole('link', { name: 'Pixie Dust', exact: true });

    await pixie.hover();
    await check(inspector).toContainText('Pixie Dust');
    await pixie.click();
    await check(detail.getByRole('heading', { name: 'Pixie Dust', exact: true, level: 2 })).toBeFocused();
    await page.goBack();
    await check(detail.getByRole('heading', { name: 'Bonedust', exact: true, level: 2 })).toBeVisible();
    await bone.getByRole('link', { name: 'Pixie Dust', exact: true }).click();
    await returnToIndex();
    await check(search).toHaveValue('Bonedust');
    await search.fill('Small Flame Rune');
    const rune = await openItem('Small Flame Rune');
    const wood = rune.getByText('Wood', { exact: true }).first().locator('..');

    await check(wood.getByRole('link', { name: 'Wood', exact: true })).toHaveCount(0);
    await wood.locator('summary').click();
    const branchIngredient = wood.getByRole('link', { name: 'Long Branch', exact: true });

    await branchIngredient.hover();
    await check(inspector).toContainText('Long Branch');
    await branchIngredient.click();
    await check(detail.getByRole('heading', { name: 'Long Branch', exact: true, level: 2 })).toBeVisible();
    await returnToIndex();
    const [editionBounds, contentBounds] = await Promise.all(['#edition', '#content-label'].map((selector) => page.locator(selector).boundingBox()));

    expect(Math.abs((editionBounds.y + editionBounds.height / 2) - (contentBounds.y + contentBounds.height / 2))).toBeLessThan(1);
    await search.fill('');
    await page.locator('#categories').getByRole('button', { name: 'Potions', exact: false }).click();
    await check(page.locator('#chapter')).toHaveText('Potions');
    const ascending = await entries.first().locator('h3').textContent();

    await page.locator('#sort').selectOption('desc');
    expect(await entries.first().locator('h3').textContent()).not.toBe(ascending);
    await search.fill('zzqqzzz');
    await check(entries).toHaveCount(0);
    await rail.waitFor({ state: 'hidden' });
    await page.locator('#clear').click();
    const acquisition = page.locator('#acquisition');
    const region = page.locator('#region');

    await acquisition.selectOption('Purchased');
    await region.selectOption('Fort Joy');
    await search.fill('Bahaara First Aid');
    await check(entries).toHaveCount(0);
    await search.fill('First Aid');
    const firstAid = await openItem('First Aid Skillbook');

    await check(firstAid.getByText('Bahara', { exact: true })).toBeVisible();
    await check(firstAid.getByText('FTJ_Skillbook_RangerTrainer', { exact: true })).toHaveCount(0);
    await returnToIndex();
    await acquisition.selectOption('Found');
    await search.fill('Long Branch');
    const branch = await openItem('Long Branch');

    await check(branch.getByRole('link', { name: 'Wood Chips', exact: true })).toHaveCount(1);
    await check(branch.getByRole('link', { name: 'Small Flame Rune', exact: true })).toHaveCount(1);
    await check(branch.getByText('Placed pickup', { exact: true }).first()).toBeVisible();
    await returnToIndex();
    await region.selectOption('Nameless Isle');
    await acquisition.selectOption('Dropped');
    await search.fill('Cowl of True Sight');
    const cowl = await openItem('Cowl of True Sight');

    await check(cowl.getByText('Bishop Alexandar', { exact: true })).toBeVisible();
    await returnToIndex();
    await acquisition.selectOption('Reward');
    await region.selectOption('Reaper\'s Coast');
    await search.fill('Lohar');
    const hammer = await openItem('Lohar\'s Two Handed Source Hammer');

    await check(hammer.getByText('Lohar', { exact: true })).toBeVisible();
    await returnToIndex();
    await acquisition.selectOption('');
    await region.selectOption('');
    await search.fill('');
    const nav = page.locator('#categories');

    await nav.locator('[data-category="Scrolls"]').click();
    await search.fill('Haste Scroll');
    await openItem('Haste Scroll');
    await haste.locator('.dossier-records .method:not(.acquisition):visible').first().waitFor();
    await check(haste.locator('.acquisition')).toHaveCount(1);
    await check(headerSearch).toBeVisible();
    const headerBounds = await headerSearch.boundingBox();
    const itemSlider = page.getByRole('slider', { name: 'Item details scroll position' });

    await check(itemSlider).toBeVisible();
    await itemSlider.press('End');
    await page.waitForFunction(() => {
        const pane = document.querySelector('#item-page-scroll');

        return pane.scrollTop > 0 && Math.abs(pane.scrollHeight - pane.clientHeight - pane.scrollTop) < 2;
    });
    expect(await headerSearch.boundingBox()).toEqual(headerBounds);
    await headerSearch.focus();
    await page.keyboard.type('Toy');
    await check(search).toBeFocused();
    await check(headerSearch).toBeVisible();
    await check(search).toHaveValue('Toy');
    await check(page.locator('#chapter')).toHaveText('All items');
    await check(entries.getByRole('link', { name: 'Toy Crossbow', exact: true })).toBeVisible();
    await page.goBack();
    await check(haste.getByRole('heading', { name: 'Haste Scroll', exact: true, level: 2 })).toBeVisible();
    await returnToIndex();
    await check(page.locator('#chapter')).toHaveText('Scrolls');
    await check(search).toHaveValue('Haste Scroll');
    await search.fill('');
    await nav.locator('[data-category="Weapons"]').click();
    await page.getByLabel('Weapon type').selectOption('Staff');
    await check(page.getByRole('heading', { name: 'Improvised Staff', exact: true })).toHaveCount(1);
    await check(entries).toHaveCount(gearCount('Staff'));
    await nav.locator('[data-category="Armour"]').click();
    await page.getByLabel('Armour slot').selectOption('Head');
    await check(page.getByRole('heading', { name: 'Cowl of True Sight', exact: true })).toHaveCount(1);
    await check(entries).toHaveCount(gearCount('Head'));
    await nav.locator('[data-category=""]').click();
    await check(page.locator('#gear-filter')).toBeHidden();
    const menu = page.locator('#content-label');

    if (!(await page.locator('#content').evaluate((e) => e.open))) {
        await menu.press('Enter');
    }

    await check(page.locator('#content')).toHaveAttribute('open', '');
    const craftingModules = new Set(definitiveRecipes.filter(({ scope }) => scope === 'Optional add-on').map(({ module }) => module));
    const modules = await page.locator('#addon-options input').evaluateAll((inputs) => inputs.map((input) => input.value));

    expect(modules).toEqual(expect.arrayContaining([...craftingModules]));
    await check(page.locator('#addon-options input:checked')).toHaveCount(modules.length);
    await page.locator('#content').getByRole('button', { name: 'Disable all', exact: true }).click();
    await check(status).toContainText('798 recipes');

    for (const module of [...craftingModules].sort()) {
        const checkbox = page.locator('#content').getByRole('checkbox', { name: module, exact: true });

        await checkbox.check();
        const count = definitiveRecipes.filter((recipe) => recipe.module === module).length;

        await check(status).toContainText(`${formatCount(798 + count)} recipes`);
        await checkbox.uncheck();
    }

    const herbs = page.locator('#content').getByRole('checkbox', { name: 'Herb Gardens', exact: true });

    await herbs.check();
    await page.reload();
    await check(status).toContainText('876 recipes');
    expect((await menu.textContent()).trimEnd().endsWith(`1/${modules.length}`)).toBe(true);
    await menu.click();
    expect(await herbs.isChecked()).toBe(true);
    await herbs.press('Escape');
    expect(await page.locator('#content').evaluate((e) => e.open)).toBe(false);
    await page.locator('#edition').selectOption('Classic');
    await check(status).toContainText('929 recipes');
    await menu.click();
    await check(page.locator('#addons')).toBeHidden();
    await page.locator('#content').getByRole('checkbox', { name: 'Include Classic legacy definitions' }).uncheck();
    await check(status).toContainText('897 recipes');
    await page.locator('#edition').selectOption('Definitive Edition');
    await check(status).toContainText('876 recipes');
    await page.setViewportSize({ width: 320, height: 720 });
    const browse = page.getByRole('button', { name: 'Filters', exact: true });
    let sheet = page.getByRole('dialog', { name: 'Filters' });

    await browse.click();
    await page.getByRole('dialog', { name: 'Filters' }).getByText('Game and tools', { exact: true }).click();
    await menu.click();
    const panel = await page.locator('.content-panel').boundingBox();

    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#content').getByRole('button', { name: 'Enable all', exact: true }).click();
    await check(page.locator('#categories button:visible')).toHaveCount(names.length);
    await menu.press('Escape');
    await check(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await check(status).toContainText('1,005 recipes');
    await search.fill('Haste Scroll');
    await openItem('Haste Scroll', { icon: true });
    await check(detail.locator('.item-properties').first()).toContainText('Applies Hasted for 2 turns');
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    sheet = page.getByRole('dialog', { name: 'Contents' });
    await check(sheet.getByRole('heading', { name: 'Item sections' })).toBeVisible();
    await check(sheet.locator('#browse-filters')).toBeHidden();
    await sheet.getByRole('button', { name: 'Crafting methods', exact: true }).click();
    await check(sheet).toBeHidden();
    await check(detail.getByRole('heading', { name: 'Crafting methods', exact: true })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true);
    await returnToIndex();
    await check(search).toHaveValue('Haste Scroll');
    await page.setViewportSize({ width: 1_280, height: 850 });

    return initialIndex;
}

/**
 * Exercise profiles, rune persistence, both combat editions, and responsive routes.
 *
 * @param {import('playwright').Page} page - App page.
 * @param {string} url - App URL.
 * @returns {Promise<object>} Responsive widths checked on both routes by edition.
 */
async function profilesAndCombat(page, url) {
    const check = locatorChecks(page);
    const detail = page.locator('#item-page');

    await page.goto(itemUrl(url, 'Fireball Scroll'));
    await check(detail.getByRole('heading', { name: 'Fireball Scroll', exact: true })).toBeVisible();
    const estimate = detail.locator('.damage-estimate').first();

    await check(detail.locator('.damage-estimate')).toHaveCount(0);
    const settings = page.locator('#character-settings');

    await settings.click();
    const dialog = page.getByRole('dialog', { name: 'Character profiles' });

    await check(dialog).toBeVisible();

    /**
     * Enter and save a new character profile.
     *
     * @param {string} name - Profile name.
     * @param {number} level - Character level.
     * @param {number} intelligence - Intelligence stat.
     * @returns {Promise<void>} Profile save completion.
     */
    async function saveProfile(name, level, intelligence) {
        await dialog.getByRole('button', { name: 'New profile' }).click();
        await dialog.getByLabel('Profile name').fill(name);
        await dialog.getByLabel('Level', { exact: true }).fill(String(level));
        await dialog.getByLabel('Intelligence').fill(String(intelligence));
        await dialog.getByRole('button', { name: 'Save profile' }).click();
        await check(dialog.getByRole('status')).toHaveText('Profile saved.');
    }

    await saveProfile('Apprentice', 1, 10);
    await saveProfile('Pyromancer', 13, 30);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await check(estimate).toHaveText('Estimated 108–120 fire damage per hit · level 13');
    await page.reload();
    await check(settings).toHaveText('Pyromancer');
    await check(estimate).toContainText('level 13');
    await settings.click();
    await dialog.getByText('Combat abilities', { exact: true }).click();
    await dialog.getByLabel('Huntsman', { exact: true }).fill('5');
    await dialog.getByLabel('Scoundrel', { exact: true }).fill('5');
    await dialog.getByLabel('Summoning', { exact: true }).fill('4');
    await dialog.getByLabel('Necromancer', { exact: true }).fill('3');
    await check(dialog.locator('#indirect-combat')).toContainText('+16% summon stats. Necromancer grants 30% life steal.');
    await dialog.getByText('Combat conditions', { exact: true }).click();
    await dialog.getByLabel('Wits', { exact: true }).fill('20');
    await dialog.getByLabel('Attack position').selectOption('high');
    await dialog.getByLabel('Savage Sortilege').check();
    await dialog.getByLabel('Current physical armour').fill('200');
    await dialog.getByRole('button', { name: 'Save profile' }).click();
    await dialog.press('Escape');
    await check(estimate).toHaveText('Estimated 157–174 fire damage per hit · level 13 · high ground');
    await check(detail.getByText('Estimated critical hit 274–305 · 10% critical chance')).toBeVisible();
    await check(detail.getByText('Burning · 30% base fire damage per turn · 2 turns')).toBeVisible();
    await page.goto(itemUrl(url, 'Reactive Armour Scroll'));
    await check(estimate).toHaveText('Estimated 39–41 physical damage per hit · from current physical armour');
    await page.goto(itemUrl(url, 'Fireball Scroll'));
    await settings.click();
    await dialog.getByLabel('Active character').selectOption({ label: 'Apprentice' });
    await dialog.getByText('Equipped weapon damage', { exact: true }).click();
    await dialog.getByLabel('Attack minimum').fill('80');
    await dialog.getByLabel('Attack maximum').fill('100');
    await dialog.getByRole('button', { name: 'Save profile' }).click();
    await dialog.press('Escape');
    await check(estimate).toHaveText('Estimated 6 fire damage per hit · level 1');
    await page.goto(itemUrl(url, 'Poison Arrow'));
    await check(estimate).toHaveText('Estimated 56–70 damage per hit · from equipped weapon range');
    await settings.click();
    await dialog.getByRole('button', { name: 'Delete profile' }).click();
    await check(dialog.getByLabel('Active character').locator('option')).toHaveCount(2);
    await dialog.getByLabel('Active character').selectOption('');
    await dialog.press('Escape');
    await check(detail.locator('.damage-estimate')).toHaveCount(0);
    await page.goto(itemUrl(url, 'd8a3135a-1691-4ba4-ab1f-73301e8db3f6'));
    const rune = page.getByRole('combobox', { name: 'Rune slot 1', exact: true });

    await check(rune).toHaveValue('');
    await rune.selectOption({ label: 'Small Thunder Rune' });
    await check(detail.getByText('+9% damage as Air', { exact: true })).toBeVisible();
    await page.reload();
    await check(rune).toHaveValue('Small Thunder Rune');
    await rune.selectOption('');
    await check(detail.getByText('+9% damage as Air', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Combat', exact: true }).click();
    const combat = page.getByRole('dialog', { name: 'Combat reference' });

    await combat.getByLabel('Find an attack').fill('summon fire slug');
    await check(combat.getByText('Laser Ray', { exact: false })).toBeVisible();
    await combat.getByLabel('Find an attack').fill('fire slug · laser ray');
    await check(combat.getByRole('heading', { name: 'Fire Slug · Laser Ray' })).toBeVisible();
    await combat.getByText('Check damage with known inputs', { exact: true }).click();
    await combat.getByLabel('Damage source', { exact: true }).fill('57');
    await combat.getByLabel('Attribute multiplier (%)', { exact: true }).fill('200');
    await check(combat.locator('#roll-result')).toContainText('Verified roll range');
    await combat.getByLabel('Find an attack').fill('fireball');
    await combat.locator('#combat-attack').selectOption({ label: 'Fireball' });
    await combat.getByLabel('Damage source', { exact: true }).fill('57');
    await combat.getByLabel('Attribute multiplier (%)', { exact: true }).fill('200');
    await combat.getByLabel('Post-roll boost (%)', { exact: true }).fill('25');
    await check(combat.locator('#roll-result')).toHaveText('Verified roll range · 135–150 damage with these inputs');
    await combat.locator('#native-roll').getByLabel('Damage-type ability bonus (%)', { exact: true }).fill('30');
    await check(combat.locator('#roll-result')).toHaveText('Verified roll range · 176–195 damage with these inputs');
    await combat.getByText('Active effects and target defences', { exact: true }).click();
    const scenario = combat.locator('#combat-scenario');
    const targetResult = scenario.locator('#combat-scenario-result');

    await scenario.getByLabel('Flesh Sacrifice').check();
    await scenario.locator('#combat-incoming').fill('10');
    await scenario.getByLabel('Target status').selectOption('Wet');
    await scenario.getByLabel('Resistance for this type (%)').fill('15');
    await scenario.locator('#combat-magic').fill('50');
    await check(targetResult).toHaveText('Fire (25% resistance) · 157–174 after resistance · 50 armour lost · 107–124 vitality lost');
    await scenario.getByLabel('Resistance for this type (%)').fill('115');
    await check(targetResult).toHaveText('Fire (125% resistance) · 0 after resistance · 0 armour lost · 0 vitality lost · 52–58 vitality healed');
    await scenario.getByLabel('Flesh Sacrifice').uncheck();
    await scenario.locator('#combat-incoming').fill('0');
    await scenario.getByLabel('Target status').selectOption('');
    await scenario.getByLabel('Resistance for this type (%)').fill('0');
    await scenario.getByText('Hit and critical rolls', { exact: true }).click();
    const hit = scenario.locator('#combat-hit');
    const hitResult = hit.locator('output');

    await check(hitResult).toHaveText('100% chance to hit · 0% critical chance on a hit');
    await hit.getByLabel('Savage Sortilege', { exact: true }).check();
    await check(hitResult).toContainText('1% critical chance on a hit');
    await hit.getByLabel('Savage Sortilege', { exact: true }).uncheck();
    await combat.getByLabel('Find an attack').fill('off-hand');
    await check(combat.getByText('Off-hand damage factor · 50%', { exact: false })).toBeVisible();
    await check(combat.locator('#native-roll')).toBeHidden();
    await combat.getByText('Check weapon or status damage', { exact: true }).click();
    await combat.getByLabel('Component minimum', { exact: true }).fill('81');
    await combat.getByLabel('Component maximum', { exact: true }).fill('97');
    await check(combat.locator('#weapon-roll-result')).toHaveText('Off-hand component · 41–49 damage');
    await scenario.getByLabel('Damage type', { exact: true }).selectOption('Piercing');
    await scenario.locator('#combat-physical').fill('100');
    await check(targetResult).toHaveText('Piercing (0% resistance) · 41–49 after resistance · 0 armour lost · 41–49 vitality lost');
    await scenario.getByLabel('Flesh Sacrifice').check();
    await check(targetResult).toHaveText('Piercing (0% resistance) · 45–54 after resistance · 0 armour lost · 45–54 vitality lost');
    await scenario.getByLabel('Flesh Sacrifice').uncheck();
    await hit.getByLabel('Target dodge (%)').fill('10');
    await hit.getByLabel('Effective critical chance (%)').fill('33');
    await hit.getByLabel('Hit roll (0–99)').fill('86');
    await check(hitResult).toContainText('86% chance to hit');
    await check(hitResult).toContainText('Miss');
    await check(targetResult).toContainText('0 vitality lost');
    await hit.getByLabel('Target has Duck Duck Goose').check();
    await check(hitResult).toContainText('Dodged');
    await hit.getByLabel('Hit roll (0–99)').fill('85');
    await hit.getByLabel('Critical roll (0–99)').fill('33');
    await check(targetResult).toContainText('41–49 vitality lost');
    await hit.getByLabel('Critical roll (0–99)').fill('32');
    await check(hitResult).toContainText('Critical hit');
    await check(targetResult).toContainText('61–73 vitality lost');
    await scenario.getByLabel('Damage type', { exact: true }).selectOption('Physical');
    await scenario.getByText('Additional damage components', { exact: true }).click();
    const mixed = scenario.locator('#combat-mixed');

    await mixed.getByRole('button', { name: 'Add damage component' }).click();
    await mixed.getByLabel('Component type', { exact: true }).selectOption('Corrosive');
    await mixed.getByLabel('Minimum damage', { exact: true }).fill('90');
    await mixed.getByLabel('Maximum damage', { exact: true }).fill('90');
    await check(targetResult).toHaveText('Mixed damage · 196–208 after resistance · 100 physical armour lost · 0 magic armour lost · 61–73 vitality lost');
    await mixed.getByRole('button', { name: 'Remove component' }).click();
    await hit.getByLabel('Hit roll (0–99)').fill('');
    await hit.getByLabel('Critical roll (0–99)').fill('');
    await hit.getByLabel('Effective critical chance (%)').fill('0');
    await hit.getByLabel('Target dodge (%)').fill('0');
    await hit.getByLabel('Shield Blocking stat').fill('20');
    await hit.getByLabel('Shield block roll (0–99)').fill('20');
    await check(hitResult).toContainText('Blocked · the attack deals zero damage');
    await check(targetResult).toContainText('0 vitality lost');
    await hit.getByLabel('Shield block roll (0–99)').fill('21');
    await check(hitResult).toContainText('21 of 100 rolls block a connected hit');
    await scenario.locator('#combat-physical').fill('0');
    await scenario.getByLabel('Resistance for this type (%)').fill('25');
    await scenario.getByText('Damage transfers', { exact: true }).click();
    const transfer = scenario.locator('#combat-redirect');
    const transferResult = transfer.locator('output');

    await transfer.getByLabel('Recipient physical armour').fill('5');
    await transfer.locator('#combat-transfer').selectOption('guardian');
    await check(targetResult).toContainText('15–18 vitality lost');
    await check(transferResult).toContainText('11–14 vitality lost');
    await check(transferResult).toContainText('5 physical armour lost');
    await transfer.locator('#combat-transfer').selectOption('shackles');
    await check(targetResult).toContainText('31–37 vitality lost');
    await check(transferResult).toContainText('26–32 vitality lost');
    await transfer.getByRole('button', { name: 'Add target' }).click();
    const secondTarget = transfer.getByRole('group', { name: 'Target 2', exact: true });
    const thirdTarget = transfer.getByRole('group', { name: 'Target 3', exact: true });

    await transfer.locator('#combat-transfer').selectOption('guardian');
    await secondTarget.getByLabel('Transfer effect', { exact: true }).selectOption('shackles');
    await secondTarget.getByLabel('Recipient', { exact: true }).selectOption({ label: 'Target 3' });
    await check(transferResult.getByText('Target 3 · 16–19 after resistance', { exact: false })).toBeVisible();
    await secondTarget.getByLabel('Resistances by damage component (%)').fill('25');
    await thirdTarget.getByLabel('Resistances by damage component (%)').fill('50');
    await transfer.getByLabel('Damage event', { exact: true }).selectOption('direct');
    await check(targetResult).toContainText('0 vitality lost');
    await check(transferResult.getByText('Target 2 · 24–28 after resistance', { exact: false })).toBeVisible();
    await check(transferResult.getByText('Target 3 · 12–14 after resistance', { exact: false })).toBeVisible();
    await transfer.getByLabel('Damage event', { exact: true }).selectOption('hit');
    await secondTarget.getByLabel('Transfer effect', { exact: true }).selectOption('');
    await secondTarget.getByLabel('Resistances by damage component (%)').fill('');
    await thirdTarget.getByLabel('Resistances by damage component (%)').fill('');
    await transfer.locator('#combat-transfer').selectOption('');
    await scenario.getByLabel('Resistance for this type (%)').fill('0');
    await combat.getByLabel('Find an attack').fill('onslaught');
    await combat.locator('#combat-attack').selectOption({ label: 'Onslaught' });
    await combat.getByLabel('Component minimum', { exact: true }).fill('80');
    await combat.getByLabel('Component maximum', { exact: true }).fill('100');
    await hit.getByLabel('Effective critical chance (%)').fill('10');
    await scenario.locator('#combat-physical').fill('75');
    const sequence = scenario.locator('#combat-strikes');

    await check(sequence.getByLabel('Strike count')).toHaveValue('5');

    for (const [index, [roll, block, critical, amount]] of [[0, 21, 90, 59], [0, 20, 0, 60], [95, 21, 0, 50], [0, 99, 9, 48], [0, 99, 10, 51]].entries()) {
        const strike = sequence.getByRole('group', { name: `Strike ${index + 1}` });

        await strike.getByLabel('Hit roll', { exact: true }).fill(String(roll));
        await strike.getByLabel('Shield block roll', { exact: true }).fill(String(block));
        await strike.getByLabel('Critical roll', { exact: true }).fill(String(critical));
        await strike.getByLabel('Damage amounts').fill(String(amount));
    }

    await check(sequence.getByRole('listitem')).toHaveText([
        'Hit · 0 vitality lost · 16 physical and 50 magic armour left',
        'Blocked · 0 vitality lost · 16 physical and 50 magic armour left',
        'Dodged · 0 vitality lost · 16 physical and 50 magic armour left',
        'Critical hit · 56 vitality lost · 0 physical and 50 magic armour left',
        'Hit · 51 vitality lost · 0 physical and 50 magic armour left',
    ]);
    await check(targetResult).toContainText('107 vitality lost');
    await sequence.getByRole('group', { name: 'Strike 4' }).getByLabel('Target', { exact: true }).selectOption({ label: 'Target 2' });
    await secondTarget.getByLabel('Recipient physical armour').fill('35');
    await check(sequence.getByRole('listitem').nth(3)).toHaveText('Target 2 · Critical hit · 37 vitality lost · 0 physical and 0 magic armour left');
    await check(sequence.getByRole('listitem').nth(4)).toHaveText('Target 1 · Hit · 35 vitality lost · 0 physical and 50 magic armour left');
    await hit.getByLabel('Effective critical chance (%)').fill('0');
    await hit.getByLabel('Shield Blocking stat').fill('0');

    for (const [query, name, outcome] of [['basic attack', 'Basic attack', 'Verified component range · 81–97 damage before later adjustments'], ['fire slug · slug rush', 'Fire Slug · Slug Rush', 'Verified skill scaling · 41–49 damage before later adjustments'], ['burning · recurring', 'Burning · recurring damage', 'Verified tick · 89 damage before target defences']]) {
        await combat.getByLabel('Find an attack').fill(query);
        await combat.locator('#combat-attack').selectOption({ label: name });
        await combat.getByLabel('Component minimum', { exact: true }).fill('81');
        await combat.getByLabel('Component maximum', { exact: true }).fill('97');
        await check(combat.locator('#weapon-roll-result')).toHaveText(outcome);
    }

    await combat.locator('#weapon-roll').getByLabel('Damage-type ability bonus (%)', { exact: true }).fill('30');
    await check(combat.locator('#weapon-roll-result')).toHaveText('Verified tick · 116 damage before target defences');
    await combat.getByText('Build an unresolved damage component', { exact: true }).click();
    await check(combat.getByLabel('Damage from base component (%)')).toHaveValue('30');
    await combat.getByLabel('Component minimum', { exact: true }).fill('57');
    await combat.getByLabel('Component maximum', { exact: true }).fill('62');
    await check(combat.locator('#weapon-roll-result')).toHaveText('Verified tick · 24 damage before target defences');

    for (const [query, name, minimum, maximum, outcome] of [['brahmos', 'Brahmos\' Blade · basic attack', '52', '57', 'Verified component range · 52–57 damage before later adjustments'], ['fire slug · slug rush', 'Fire Slug · Slug Rush', '69', '72', 'Verified skill scaling · 35–36 damage before later adjustments'], ['burning · recurring', 'Burning · recurring damage', '37', '38', 'Verified tick · 37 damage before target defences']]) {
        await combat.getByLabel('Find an attack').fill(query);
        await combat.locator('#combat-attack').selectOption({ label: name });
        await combat.getByLabel('Effective level', { exact: true }).fill('13');
        await check(combat.getByLabel('Component minimum', { exact: true })).toHaveValue(minimum);
        await check(combat.getByLabel('Component maximum', { exact: true })).toHaveValue(maximum);
        await check(combat.locator('#weapon-roll-result')).toHaveText(outcome);
    }

    await combat.getByLabel('Effective level', { exact: true }).fill('20');
    await check(combat.getByLabel('Component minimum', { exact: true })).toHaveValue('174');
    await check(combat.getByLabel('Component maximum', { exact: true })).toHaveValue('183');
    await scenario.getByLabel('Target status').selectOption('Burning');
    await check(targetResult).toHaveText('Fire (-15% resistance) · 204 after resistance · 50 armour lost · 154 vitality lost');
    await check(scenario.getByLabel('Flesh Sacrifice')).toBeHidden();
    await scenario.getByLabel('Target status').selectOption('');
    await check(transfer.getByLabel('Damage event', { exact: true })).toHaveValue('direct');
    await transfer.locator('#combat-transfer').selectOption('guardian');
    await check(targetResult).toHaveText('Fire (0% resistance) · 0 after resistance · 0 armour lost · 0 vitality lost');
    await check(transferResult.getByText('Target 2 · 178 after resistance', { exact: false })).toBeVisible();
    await transfer.locator('#combat-transfer').selectOption('');
    await combat.press('Escape');
    await settings.click();
    const longName = 'Alexandria, Keeper of the Rivellon Compendium and Relics';

    await saveProfile(longName, 13, 30);
    await dialog.press('Escape');
    await check(settings).toHaveText(longName);
    await check(detail.getByRole('heading', { name: 'Level 13 weapon damage before character bonuses' })).toBeVisible();
    await check(detail.getByText('52–57 physical damage', { exact: true })).toBeVisible();
    await rune.selectOption({ label: 'Small Thunder Rune' });
    await check(detail.locator('.weapon-level-ranges')).toContainText('air damage');
    await page.getByRole('button', { name: 'Combat', exact: true }).click();
    await combat.getByLabel('Find an attack').fill('brahmos');
    await combat.locator('#combat-attack').selectOption({ label: 'Brahmos\' Blade · basic attack' });

    if (await combat.locator('#weapon-roll').getAttribute('open') === null) {
        await combat.getByText('Check weapon or status damage', { exact: true }).click();
    }

    await combat.locator('#weapon-roll').getByLabel('Damage type', { exact: true }).selectOption('Air');
    await check(combat.getByLabel('Component minimum', { exact: true })).toHaveValue('5');
    await check(combat.getByLabel('Component maximum', { exact: true })).toHaveValue('6');
    await combat.getByLabel('Rolled base damage').selectOption({ label: '+10% weapon damage' });
    await combat.getByLabel('Rolled damage type').selectOption({ label: '+11% base damage as Fire' });
    await combat.locator('#weapon-roll').getByLabel('Damage type', { exact: true }).selectOption('Fire');
    await check(combat.getByLabel('Component minimum', { exact: true })).toHaveValue('7');
    await check(combat.getByLabel('Component maximum', { exact: true })).toHaveValue('8');
    await combat.locator('#weapon-roll').getByLabel('Damage type', { exact: true }).selectOption('Physical');
    await check(combat.getByLabel('Component minimum', { exact: true })).toHaveValue('56');
    await check(combat.getByLabel('Component maximum', { exact: true })).toHaveValue('62');
    await mixed.getByRole('button', { name: 'Load other weapon damage types' }).click();
    await check(mixed.getByLabel('Component type')).toHaveCount(2);
    await check(targetResult).toContainText('13–15 magic armour lost');
    await combat.press('Escape');
    await rune.selectOption('');
    await page.locator('#edition').selectOption('Classic');
    await page.getByRole('button', { name: 'Combat', exact: true }).click();
    await combat.getByLabel('Find an attack').fill('burning · recurring');
    await combat.locator('#combat-attack').selectOption({ label: 'Burning · recurring damage' });

    if (await combat.locator('#weapon-roll').getAttribute('open') === null) {
        await combat.getByText('Check weapon or status damage', { exact: true }).click();
    }

    await check(combat.getByLabel('Effective level', { exact: true })).toHaveValue('13');
    await check(combat.getByLabel('Component minimum', { exact: true })).toHaveValue('49');
    await check(combat.getByLabel('Component maximum', { exact: true })).toHaveValue('51');
    await check(combat.locator('#weapon-roll-result')).toHaveText('Verified tick · 50 damage before target defences');
    await combat.getByLabel('Find an attack').fill('onslaught');
    await combat.locator('#combat-attack').selectOption({ label: 'Onslaught' });
    await combat.getByLabel('Component minimum', { exact: true }).fill('80');
    await combat.getByLabel('Component maximum', { exact: true }).fill('100');
    await check(combat.locator('#weapon-roll-result')).toHaveText('Verified skill scaling · 40–50 damage before later adjustments');
    await check(combat.locator('#combat-strikes').getByLabel('Strike count')).toHaveValue('5');

    for (const [name, count] of [['Blitz Attack', '2'], ['Barrage', '3']]) {
        await combat.getByLabel('Find an attack').fill(name);
        await combat.locator('#combat-attack').selectOption({ label: name });
        await combat.getByLabel('Component minimum', { exact: true }).fill('80');
        await combat.getByLabel('Component maximum', { exact: true }).fill('100');
        await check(combat.locator('#combat-strikes').getByLabel('Strike count')).toHaveValue(count);

        if (name === 'Blitz Attack') {
            await check(combat.getByRole('group', { name: 'Strike 2' }).getByLabel('Target', { exact: true })).toHaveValue('1');
        }
    }

    await combat.getByRole('button', { name: 'Close', exact: true }).click();
    await check(combat).toBeHidden();

    return { widthsByEdition: await checkResponsiveHeaders(page, url, longName) };
}

/**
 * Compare fixed headers and profile text on item and index routes at every width.
 *
 * @param {import('playwright').Page} page - App page on the item route.
 * @param {string} url - App index URL.
 * @param {string} profileName - Saved character name.
 * @returns {Promise<object>} Widths checked by route and edition.
 */
async function checkResponsiveHeaders(page, url, profileName) {
    const check = locatorChecks(page);
    const itemPath = page.url();
    const browseButton = page.locator('#open-browse');
    const settings = page.locator('#character-settings');
    const widthsByEdition = {};

    for (const edition of ['Classic', definitive]) {
        const headerLayouts = new Map();

        const itemWidths = await checkRoute(itemPath, edition, headerLayouts);
        const indexWidths = await checkRoute(url, edition, headerLayouts);

        widthsByEdition[edition] = [itemWidths, indexWidths];
    }

    return widthsByEdition;

    /**
     * Measure one route with the saved profile, preserving its storage.
     *
     * @param {string} path - Route URL.
     * @param {string} edition - Edition to select.
     * @param {Map} headerLayouts - Item header measurements by viewport width.
     * @returns {Promise<number[]>} Measured viewport widths.
     */
    async function checkRoute(path, edition, headerLayouts) {
        const checkedWidths = [];

        await page.goto(path);
        await page.locator('#edition').selectOption(edition);
        await check(settings).toHaveText(profileName);

        for (const width of responsiveWidths) {
            await page.setViewportSize({ width, height: 850 });
            checkedWidths.push(page.viewportSize().width);

            if (width <= 650) {
                await check(browseButton).toBeVisible();
            } else {
                await check(browseButton).toBeHidden();
            }

            const layout = await page.locator('.binding, .binding > *').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));

            if (path === itemPath) {
                headerLayouts.set(width, layout);
            } else {
                expect(layout, `${path} at ${width}px`).toEqual(headerLayouts.get(width));
            }

            if (width <= 650) {
                await browseButton.click();
                const tools = page.locator('#browse-tools');

                if (await tools.getAttribute('open') === null) {
                    await tools.locator('summary').first().click();
                }

                await check(settings).toBeVisible();
            }

            expect(await settings.evaluate((button) => {
                const bounds = button.getBoundingClientRect();
                const text = new Range();

                text.selectNodeContents(button);

                return [...text.getClientRects()].every((rect) => rect.left >= bounds.left && rect.right <= bounds.right + 1)
                    && bounds.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
            }), `${path} at ${width}px`).toBe(true);

            if (width <= 650) {
                await page.locator('#browse-dialog').getByRole('button', { name: 'Close', exact: true }).click();
            }
        }

        expect(await settings.evaluate((button) => {
            const range = new Range();

            range.selectNodeContents(button);

            return range.getClientRects().length === 1;
        }), path).toBe(true);

        return checkedWidths;
    }
}

/**
 * Send two distinct errors from the app page and wait for the uncaught one.
 *
 * @param {import('playwright').Page} page - App page.
 * @param {string} url - App URL.
 * @returns {Promise<object>} App browser identification.
 */
async function diagnostics(page, url) {
    const response = await page.goto(url);
    const builtIndex = readFileSync(new URL('../../dist/index.html', import.meta.url));

    expect(response.status()).toBe(200);
    expect((await response.body()).equals(builtIndex)).toBe(true);
    await locatorChecks(page)(page.locator('#status')).toContainText('1,005 recipes');
    await Promise.all([
        page.waitForEvent('pageerror'),
        page.evaluate(() => {
            console.error('DOS2 browser check console error');
            setTimeout(() => {
                throw new Error('DOS2 browser check uncaught page error');
            }, 0);
        }),
    ]);

    return { userAgent: await page.evaluate(() => navigator.userAgent) };
}

/**
 * Preserve the original page, history, and saved state through the full check.
 *
 * @param {import('playwright').Page} page - App page.
 * @param {string} url - App URL.
 * @returns {Promise<object>} Observations from the three phases.
 */
async function full(page, url) {
    const links = await aliases(page, url);
    const index = await indexAndItems(page, url);
    const combat = await profilesAndCombat(page, url);

    return { ...links, ...index, ...combat };
}

/**
 * Exercise strict focus matching with two headings that have the same accessible name.
 *
 * @param {import('playwright').Page} page - Fresh page for the fixture.
 * @returns {Promise<void>} Focus check completion.
 */
async function duplicateFocus(page) {
    await page.setContent('<h2 tabindex="0">Focus probe</h2><h2 tabindex="0">Focus probe</h2>');

    const headings = page.getByRole('heading', { name: 'Focus probe', exact: true });
    const check = locatorChecks(page);

    await headings.first().focus();
    await check(headings.first()).toBeFocused();
    await check(headings).toBeFocused();
}

export const scenarios = { full, diagnostics, duplicateFocus };
