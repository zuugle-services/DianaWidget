import type { Page } from '@playwright/test';
import { activityConfig, activityObject, SHARE_ID, shareResponse, TODAY } from './support/fixtures';
import { expect, test } from './support/widget';

/** Names from a share link, the API or the browser's storage are text: the visitor reads them as they are. */

const SHARED = { query: `?diana-share=${SHARE_ID}` };

const ORDINARY = `Gasthof "Zur Öse" & Söhne's <3 🏔️`;

const TEXTS = [
    { kind: 'markup', text: '<img src=x onerror="window.__injected=1">', known: true },
    { kind: 'a quote and markup', text: `"><img src=x onerror='window.__injected=1'>`, known: true },
    { kind: 'ordinary special characters', text: ORDINARY, known: false },
];

async function expectOnlyText(page: Page): Promise<void> {
    await expect(page.locator('#dianaWidgetContainer img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __injected?: number }).__injected)).toBeUndefined();
}

for (const { kind, text, known } of TEXTS) {
    test.describe(`names with ${kind}`, () => {
        test('the activity of a share link', async ({ diana, page }) => {
            test.fail(known, 'The texts of the shared activity are read as HTML.');
            const activity = {
                ...activityObject(TODAY), name: `${text} name`,
                start_location_display_name: `${text} start`, end_location_display_name: `${text} end`,
                start_time_label: `${text} start label`, end_time_label: `${text} end label`,
            };
            diana.mock('share', () => ({ body: shareResponse(TODAY, { activity }) }));
            await diana.mount(activityConfig, SHARED);
            await expect(page.locator('#activity-time .activity-title')).toHaveText(`${text} name`);
            await expect(page.locator('#activity-time .element-location')).toHaveText([`${text} start`, `${text} end`]);
            await expect(diana.results.locator('.widget-header-heading')).toHaveText(`${text} name`);
            await expect(diana.form.locator('.widget-header-heading')).toHaveText(`${text} name`);
            await expect(page.locator('#destinationName')).toHaveText(`${text} name`);
            await expectOnlyText(page);
        });

        test('the locations of a share link without display names', async ({ diana, page }) => {
            test.fail(known, 'The locations of the shared activity are read as HTML.');
            const activity = {
                ...activityObject(TODAY), name: '',
                start_location: `${text} start`, start_location_type: 'address', start_location_display_name: '',
                end_location: `${text} end`, end_location_type: 'address', end_location_display_name: '',
            };
            diana.mock('share', () => ({ body: shareResponse(TODAY, { activity }) }));
            await diana.mount(activityConfig, SHARED);
            await expect(page.locator('#activity-time .element-location')).toHaveText([`${text} start`, `${text} end`]);
            await expect(page.locator('#destinationName')).toHaveText(`${text} start`);
            await expectOnlyText(page);
        });
    });
}
