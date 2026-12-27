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

test.describe('messages for developers (dev: true)', () => {
    const MARKUP = '<img src=x onerror=window.__injected=1>';

    test('the error details of the API', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Search error/, /Widget Error/, /status of 500/);
        diana.mock('connections', () => ({ status: 500, body: { error: `${MARKUP} & more`, code: '3001' } }));
        await diana.mount({ ...activityConfig, dev: true });
        await diana.pickPlace(diana.origin, 'Salzburg Haupt');
        await diana.searchButton.click();
        await diana.form.locator('.debug-toggle').click();
        await expect(diana.form.locator('.debug-content')).toBeVisible();
        await expect(diana.form.locator('.debug-content pre')).toHaveText(`{ "error": "${MARKUP} & more", "code": "3001" }`);
        await expectOnlyText(page);
    });

    test('a value the configuration does not allow', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Configuration Errors/);
        await diana.mount({ ...activityConfig, dev: true, activityStartLocationType: MARKUP });
        await expect(diana.host.locator('pre')).toContainText(`Invalid activityStartLocationType '${MARKUP}'.`);
        await expectOnlyText(page);
    });
});

for (const { kind, text } of TEXTS) {
    test(`a default start location with ${kind}`, async ({ diana, page }) => {
        await diana.mount({ ...activityConfig, userStartLocationDefault: text });
        await expect(diana.origin).toHaveValue(text);
        await expectOnlyText(page);
    });
}

test('the reason on the screen that replaces the widget', async ({ diana, page }) => {
    await diana.mount(activityConfig);
    await page.evaluate((message) => {
        const { widget } = window as unknown as { widget: { _showFatalError(title: string, message: string): void } };
        widget._showFatalError(message, message);
    }, TEXTS[0].text);
    await expect(diana.host.locator('h3')).toHaveText(TEXTS[0].text);
    await expect(diana.host.locator('p')).toHaveText(TEXTS[0].text);
    await expectOnlyText(page);
});

test('a container id with characters that are special in CSS keeps the default height', async ({ diana, page }) => {
    await diana.openPage({ css: '.host { height: 2000px; } h1 { color: rgb(1, 2, 3); }' });
    const id = 'trip{}h1{color:red}:1';
    await page.evaluate(({ id, config }) => {
        const container = document.createElement('div');
        container.id = id;
        container.className = 'host';
        document.body.appendChild(container);
        const host = window as unknown as { DianaWidget: new (config: unknown, id: string) => unknown };
        new host.DianaWidget(config, id);
    }, { id, config: { ...activityConfig, apiToken: 'test-token', apiBaseUrl: `${new URL(page.url()).origin}/api` } });
    await expect(diana.origin).toBeVisible();
    await expect(page.locator('.host')).toHaveCSS('height', '790px');
    await expect(page.locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
});

test('coordinates of a suggestion that are no numbers', async ({ diana, page }) => {
    const text = `"><img src=x onerror='window.__injected=1'>`;
    diana.mock('address-autocomplete', () => {
        const { features } = suggestionsFor('Salzburg Hauptbahnhof');
        const geometry = { type: 'Point', coordinates: [`13${text}`, `47${text}`] };
        return { body: { features: [{ ...features[0], geometry }] } };
    });
    await diana.mount(activityConfig);
    await diana.origin.fill('Salzburg');
    const item = page.locator('#suggestions .suggestion-item');
    await expect(item).toHaveText('Salzburg Hauptbahnhof');
    await expect(item).toHaveAttribute('data-lat', `47${text}`);
    await expect(item).toHaveAttribute('data-lon', `13${text}`);
    await expectOnlyText(page);
});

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
            diana.mock('share', () => ({ body: shareResponse(TODAY, { origin_display_name: text }) }));
            await diana.mount(activityConfig, SHARED);
            await expect(diana.outbound.locator('.summary-line-2')).toHaveText(`${text} - Untersberg Valley Station`);
            await expect(diana.inbound.locator('.summary-line-2')).toHaveText(`Ice Cave, Marktschellenberg - ${text}`);
            await expect(page.locator('.share-origin-current-value')).toHaveText(text);
            await expectOnlyText(page);
        });

        test('the start location saved in the browser', async ({ diana, page }) => {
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
            diana.mock('connections', () => {
                const body = connectionsResponse(TODAY);
                for (const { connection_elements: legs } of body.connections.to_activity) Object.assign(legs!.at(-1)!, { to_location: `${text} arrival` });
                for (const { connection_elements: legs } of body.connections.from_activity) Object.assign(legs![0], { from_location: `${text} departure` });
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

test('a number of changes that is no number', async ({ diana, page }) => {
    diana.mock('connections', () => {
        const body = connectionsResponse(TODAY);
        for (const trip of [...body.connections.to_activity, ...body.connections.from_activity]) {
            (trip as { connection_transfers: unknown }).connection_transfers = '<img src=x onerror="window.__injected=1">';
        }
        return { body };
    });
    await diana.mount(activityConfig);
    await diana.search();
    await expect(diana.outbound.locator('.summary-line-3')).toContainText('<img src=x');
    await expectOnlyText(page);
});
