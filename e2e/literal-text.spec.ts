import type { Page } from '@playwright/test';
import {
    activityConfig, activityObject, connectionsResponse, NOW, SHARE_ID, shareResponse, suggestionsFor, TODAY,
} from './support/fixtures';
import { expect, test } from './support/widget';

/** Names from a share link, the API or the browser's storage are text: the visitor reads them as they are. */

const SHARED = { query: `?diana-share=${SHARE_ID}` };

const ORDINARY = `Gasthof "Zur Öse" & Söhne's <3 🏔️`;

const TEXTS = [
    { kind: 'markup', text: '<img src=x onerror="window.__injected=1">' },
    { kind: 'a quote and markup', text: `"><img src=x onerror='window.__injected=1'>` },
    { kind: 'ordinary special characters', text: ORDINARY },
];

async function expectOnlyText(page: Page): Promise<void> {
    await expect(page.locator('#dianaWidgetContainer img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __injected?: number }).__injected)).toBeUndefined();
}

for (const { kind, text } of TEXTS) {
    test.describe(`names with ${kind}`, () => {
        test('the activity of a share link', async ({ diana, page }) => {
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

        test('the departure point of a share link', async ({ diana, page }) => {
            test.fail(text !== ORDINARY, 'The names in the summary of a trip are read as HTML.');
            diana.mock('share', () => ({ body: shareResponse(TODAY, { origin_display_name: text }) }));
            await diana.mount(activityConfig, SHARED);
            await expect(diana.outbound.locator('.summary-line-2')).toHaveText(`${text} - Untersberg Valley Station`);
            await expect(diana.inbound.locator('.summary-line-2')).toHaveText(`Ice Cave, Marktschellenberg - ${text}`);
            await expect(page.locator('.share-origin-current-value')).toHaveText(text);
            await expectOnlyText(page);
        });

        test('the start location saved in the browser', async ({ diana, page }) => {
            test.fail(text !== ORDINARY, 'The names in the summary of a trip are read as HTML.');
            await page.addInitScript((saved) => {
                localStorage.setItem('dianaWidgetContainer_userStartLocation', JSON.stringify(saved));
            }, { value: text, lat: '47.8131', lon: '13.0457', timestamp: Date.parse(NOW) });
            await diana.mount(activityConfig);
            await expect(diana.origin).toHaveValue(text);
            await diana.searchButton.click();
            await expect(diana.outbound.locator('.summary-line-2')).toHaveText(`${text} - Untersberg Valley Station`);
            await expect(diana.inbound.locator('.summary-line-2')).toHaveText(`Ice Cave, Marktschellenberg - ${text}`);
            await expectOnlyText(page);
        });

        test('the address found for the current location', async ({ diana, page, context }) => {
            test.fail(text !== ORDINARY, 'The names in the summary of a trip are read as HTML.');
            await context.grantPermissions(['geolocation']);
            await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
            diana.mock('reverse-geocode', () => {
                const { features } = suggestionsFor('Salzburg Hauptbahnhof');
                return { body: { features: [{ ...features[0], diana_properties: { display_name: text, location_type: 'address' } }] } };
            });
            await diana.mount(activityConfig);
            await page.getByRole('button', { name: 'Use current location' }).click();
            await expect(diana.origin).toHaveValue(text);
            await diana.searchButton.click();
            await expect(diana.outbound.locator('.summary-line-2')).toHaveText(`${text} - Untersberg Valley Station`);
            await expectOnlyText(page);
        });

        test('the stops of a trip', async ({ diana, page }) => {
            test.fail(text !== ORDINARY, 'The names in the summary of a trip are read as HTML.');
            diana.mock('connections', () => {
                const body = connectionsResponse(TODAY);
                for (const { connection_elements: legs } of body.connections.to_activity) legs!.at(-1)!.to_location = `${text} arrival`;
                for (const { connection_elements: legs } of body.connections.from_activity) legs![0].from_location = `${text} departure`;
                return { body };
            });
            await diana.mount(activityConfig);
            await diana.search();
            await expect(diana.outbound.locator('.summary-line-2')).toHaveText(`Salzburg Hauptbahnhof - ${text} arrival`);
            await expect(diana.inbound.locator('.summary-line-2')).toHaveText(`${text} departure - Salzburg Hauptbahnhof`);
            await expectOnlyText(page);
        });
    });
}
