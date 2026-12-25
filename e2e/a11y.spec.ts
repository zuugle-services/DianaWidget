import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { VIEWS } from './support/states';
import { expect, test } from './support/widget';

async function violations(page: Page, rules: { only?: string[]; without?: string[] }): Promise<string[]> {
    const builder = new AxeBuilder({ page }).include('#dianaWidgetContainer');
    if (rules.only) builder.withRules(rules.only);
    else builder.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).disableRules(rules.without ?? []);
    const results = await builder.analyze();
    return results.violations.flatMap((violation) => violation.nodes.map((node) =>
        `${violation.id} (${violation.impact}): ${[...node.target].flat().join(' ')} | ${node.any[0]?.message ?? node.all[0]?.message ?? node.none[0]?.message ?? ''}`));
}

/** Rules with known violations, checked on their own below so that they do not hide new ones. */
const KNOWN = ['color-contrast', 'label-content-name-mismatch'];
const view = (name: string) => VIEWS.find((candidate) => candidate.name === name)!;

test.describe('axe, WCAG 2.2 A and AA', () => {
    for (const { name, config, open, errors } of VIEWS) {
        test(name, async ({ diana, page }) => {
            diana.expectConsoleErrors(...errors ?? []);
            await open(diana, config);
            expect(await violations(page, { without: KNOWN })).toEqual([]);
        });
    }

    for (const name of ['activity form', 'activity details', 'error']) {
        test(`${name}: colour contrast`, async ({ diana, page }) => {
            test.fail(true, 'The default brand blue, the muted grey and the error red are below 4.5:1.');
            const { config, open, errors } = view(name);
            diana.expectConsoleErrors(...errors ?? []);
            await open(diana, config);
            expect(await violations(page, { only: ['color-contrast'] })).toEqual([]);
        });
    }

    test('the name of the search button contains its label', async ({ diana, page }) => {
        test.fail(true, 'Its aria-label has a different text, which also hides the loading states.');
        await diana.mount(view('activity form').config);
        await expect(diana.searchButton).toBeVisible();
        const found = await violations(page, { only: ['label-content-name-mismatch'] });
        expect(found.filter((violation) => violation.includes('searchBtn'))).toEqual([]);
    });

    test('the names of the day buttons contain their labels', async ({ diana, page }) => {
        test.fail(true, 'Shown is "Wed 10", announced is "Wednesday, 10 March 2027".');
        await diana.mount(view('activity form').config);
        await expect(diana.searchButton).toBeVisible();
        const found = await violations(page, { only: ['label-content-name-mismatch'] });
        expect(found.filter((violation) => !violation.includes('searchBtn'))).toEqual([]);
    });
});
