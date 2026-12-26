import type { Page } from '@playwright/test';
import { activityConfig, connectionsResponse, journeyConfig, noConnectionsResponse, SHARE_ID, TODAY } from './support/fixtures';
import { expect, test } from './support/widget';

const UNEXPECTED = 'An unexpected error occurred. Please try again.';
const INTERNAL = /^Oops! Something went wrong on our end/;
const UNREACHABLE = /^A technical error has occurred/;
const QUOTA = 'The monthly usage limit for this feature has been reached.';
const SESSION_EXPIRED = 'Your session has expired. Please reload the page to continue.';

/** What the widget logs when the API refuses the token and the page has no onApiTokenExpired. */
const REFUSED_TOKEN = /The API answered 401/;

/** What the widget logs itself when a search fails, plus the browser's own note on a failed request. */
const SEARCH_ERRORS = [/Search error/, /Widget Error/, /Failed to load resource/];

for (const { mode, config, endpoint } of [
    { mode: 'activity', config: activityConfig, endpoint: 'connections' as const },
    { mode: 'journey', config: journeyConfig, endpoint: 'journey' as const },
]) {
    test.describe(`failed searches in ${mode} mode`, () => {
        const cases = [
            { name: 'HTTP 429 with the monthly quota used up', reply: { status: 429, body: { error: 'Monthly quota exceeded', code: '6001' } }, message: QUOTA },
            { name: 'HTTP 500 with an error code', reply: { status: 500, body: { error: 'Internal error', code: mode === 'journey' ? '8010' : '3001' } }, message: INTERNAL },
            { name: 'HTTP 502 with an HTML page', reply: { status: 502, body: '<html><body>Bad Gateway</body></html>' }, message: UNEXPECTED },
            { name: 'a body without connections', reply: { body: { detail: 'nothing here' } }, message: 'Received invalid data from the server. Please try again.' },
        ];
        for (const { name, reply, message } of cases) {
            test(`${name} shows a message and the form stays usable`, async ({ diana }) => {
                diana.expectConsoleErrors(...SEARCH_ERRORS, /API response missing/);
                diana.mock(endpoint, () => reply);
                await diana.mount(config);
                await diana.pickPlace(diana.origin, 'Salzburg Haupt');
                if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
                await diana.searchButton.click();
                await expect(diana.formError).toHaveText(message);
                await expect(diana.searchButton).toBeEnabled();
                await expect(diana.searchButton).toHaveText('Search connections');
                await expect(diana.origin).toBeEnabled();
            });
        }

        test('malformed JSON shows a readable message', async ({ diana }) => {
            diana.expectConsoleErrors(...SEARCH_ERRORS);
            diana.mock(endpoint, () => ({ body: '{"connections": {' }));
            await diana.mount(config);
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
            await diana.searchButton.click();
            await expect(diana.formError).toHaveText('Received invalid data from the server. Please try again.');
        });

        test('a lost connection shows a message, and the next search works', async ({ diana }) => {
            diana.expectConsoleErrors(...SEARCH_ERRORS);
            let down = true;
            const original = diana.handlerOf(endpoint);
            diana.mock(endpoint, async (request, url, route) => {
                if (!down) return original(request, url, route);
                await route.abort('connectionrefused');
                return null;
            });
            await diana.mount(config);
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
            await diana.searchButton.click();
            await expect(diana.formError).toHaveText(UNREACHABLE);
            down = false;
            await diana.searchButton.click();
            await expect(diana.results).toBeVisible();
            await expect(diana.formError).toBeHidden();
        });

        test('no connections returns to the form with a message', async ({ diana }) => {
            diana.expectConsoleErrors(/Widget Error/);
            diana.mock(endpoint, () => ({ body: mode === 'journey' ? { connections: [] } : noConnectionsResponse(TODAY) }));
            await diana.mount(config);
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
            await diana.searchButton.click();
            await expect(diana.formError).toHaveText(/no connections/i);
            await expect(diana.form).toBeVisible();
            await expect(diana.searchButton).toBeEnabled();
        });

        test('an expired session blocks the form and offers a reload', async ({ diana, page }) => {
            diana.expectConsoleErrors(/Failed to load resource/, REFUSED_TOKEN);
            diana.mock(endpoint, () => ({ status: 401, body: { detail: 'Authentication credentials were not provided.' } }));
            await diana.mount(config);
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
            await diana.searchButton.click();
            await expect(diana.formError).toContainText(SESSION_EXPIRED);
            await Promise.all([page.waitForEvent('load'), diana.formError.getByRole('button', { name: 'Reload page' }).click()]);
        });

        test('while a slow search runs the button is busy and cannot be pressed twice', async ({ diana }) => {
            const release = diana.delay(endpoint);
            await diana.mount(config);
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
            await diana.searchButton.click();
            await expect(diana.searchButton).toBeDisabled();
            await expect(diana.searchButton).toHaveAttribute('aria-busy', 'true');
            await expect(diana.searchButton).toContainText(mode === 'journey' ? 'Searching...' : 'Loading');
            release();
            await expect(diana.results).toBeVisible();
            expect(diana.requests.filter((entry) => entry.endpoint === endpoint)).toHaveLength(1);
        });
    });
}

test('only one direction without connections keeps the other one', async ({ diana, page }) => {
    diana.mock('connections', () => {
        const body = noConnectionsResponse(TODAY);
        body.connections.from_activity = connectionsResponse(TODAY).connections.from_activity;
        return { body };
    });
    await diana.mount(activityConfig);
    await diana.search();
    await expect(diana.outbound).toContainText('No suitable connections found to the activity.');
    await expect(page.locator('#bottomSlider button[data-index]')).toHaveCount(3);
});

test('the yearly quota is reported like the monthly one', async ({ diana }) => {
    diana.expectConsoleErrors(...SEARCH_ERRORS);
    diana.mock('connections', () => ({ status: 429, body: { error: 'Yearly quota exceeded', code: '6002' } }));
    await diana.mount(activityConfig);
    await diana.pickPlace(diana.origin, 'Salzburg Haupt');
    await diana.searchButton.click();
    await expect(diana.formError).toHaveText(/usage limit/);
});

test('an expired token is refreshed through onApiTokenExpired without the guest noticing', async ({ diana, page }) => {
    diana.expectConsoleErrors(/Failed to load resource/);
    const original = diana.handlerOf('connections');
    diana.mock('connections', (request, url, route) => request.headers().authorization === 'Bearer fresh-token'
        ? original(request, url, route)
        : { status: 401, body: {} });
    await diana.mount(activityConfig);
    await page.evaluate(() => {
        const { widget } = window as unknown as { widget: { config: Record<string, unknown> } };
        widget.config.onApiTokenExpired = async () => 'fresh-token';
    });
    await diana.search();
    await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
});

test('suggestions that fail to load are reported in the list', async ({ diana, page }) => {
    diana.expectConsoleErrors(/Suggestions error/, /Failed to load resource/);
    diana.mock('address-autocomplete', () => ({ status: 500, body: { error: 'Failed', code: '1003' } }));
    await diana.mount(activityConfig);
    await diana.origin.fill('Salzburg');
    await expect(page.locator('#suggestions .is-error')).toHaveText(INTERNAL);
});

/** How the other browsers word a request that never got an answer (Chromium: "Failed to fetch"). */
for (const { browser, words } of [
    { browser: 'Firefox', words: 'NetworkError when attempting to fetch resource.' },
    { browser: 'Safari', words: 'Load failed' },
]) {
    test.describe(`a lost connection in ${browser}`, () => {
        const loseConnection = (page: Page) => page.evaluate((message) => {
            window.fetch = () => Promise.reject(new TypeError(message));
        }, words);

        for (const { mode, config } of [{ mode: 'activity', config: activityConfig }, { mode: 'journey', config: journeyConfig }]) {
            test(`shows a readable message after a search in ${mode} mode`, async ({ diana, page }) => {
                test.fail(true, 'The browser\'s own English error text is shown.');
                diana.expectConsoleErrors(...SEARCH_ERRORS);
                await diana.mount(config);
                await diana.pickPlace(diana.origin, 'Salzburg Haupt');
                if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
                await loseConnection(page);
                await diana.searchButton.click();
                await expect(diana.formError).toHaveText(UNREACHABLE);
            });
        }

        test('shows the same message for suggestions', async ({ diana, page }) => {
            test.fail(true, 'A general message is shown instead of the one for a lost connection.');
            diana.expectConsoleErrors(/Suggestions error/);
            await diana.mount(activityConfig);
            await loseConnection(page);
            await diana.origin.fill('Salzburg');
            await expect(page.locator('#suggestions .is-error')).toHaveText(UNREACHABLE);
        });

        test('shows a readable message for the current location', async ({ diana, page, context }) => {
            test.fail(true, 'The browser\'s own English error text is shown.');
            diana.expectConsoleErrors(/Reverse geocode error/);
            await context.grantPermissions(['geolocation']);
            await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
            await diana.mount(activityConfig);
            await loseConnection(page);
            await page.getByRole('button', { name: 'Use current location' }).click();
            await expect(page.locator('#originError')).toHaveText(UNREACHABLE);
        });
    });
}

for (const { name, reply } of [
    { name: 'times out with an HTML page', reply: { status: 504, body: '<html><body>Gateway Timeout</body></html>' } },
    { name: 'is answered with something other than JSON', reply: { body: '<html><body>Maintenance</body></html>' } },
]) {
    test(`a current location that ${name} shows a readable message`, async ({ diana, page, context }) => {
        test.fail(true, 'The technical error text is shown.');
        diana.expectConsoleErrors(/Reverse geocode error/, /Failed to load resource/);
        await context.grantPermissions(['geolocation']);
        await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
        diana.mock('reverse-geocode', () => reply);
        await diana.mount(activityConfig);
        await page.getByRole('button', { name: 'Use current location' }).click();
        await expect(page.locator('#originError')).toHaveText(UNEXPECTED);
    });
}

test('a current location without an address says so', async ({ diana, page, context }) => {
    diana.expectConsoleErrors(/Reverse geocode error/);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
    diana.mock('reverse-geocode', () => ({ body: { features: [] } }));
    await diana.mount(activityConfig);
    await page.getByRole('button', { name: 'Use current location' }).click();
    await expect(page.locator('#originError')).toHaveText('Could not find an address for your location.');
});

test('a place nobody knows is reported in the list', async ({ diana, page }) => {
    await diana.mount(activityConfig);
    await diana.origin.fill('Xyzzy');
    await expect(page.locator('#suggestions')).toHaveText('No places found');
});

test.describe('failures on the results page', () => {
    test('a ticket link that cannot be made shows a readable message and keeps the trip', async ({ diana, page }) => {
        diana.expectConsoleErrors(/ticketshop link/, /Widget Error/, /Failed to load resource/);
        diana.mock('generate-ticketshop-link', () => ({ status: 500, body: { error: 'Failed to generate ticketshop URL.', code: '7005' } }));
        await diana.mount(activityConfig);
        await diana.search();
        await diana.outbound.click();
        await page.locator('#responseBox').getByRole('button', { name: /Buy Ticket/ }).click();
        await expect(diana.resultsError).toHaveText(/^(Oops|An unexpected error)/);
        await expect(page.locator('#responseBox')).toContainText('Train S3');
    });

    test('a session that expires on the results page is visible there and after going back', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Failed to load resource/, REFUSED_TOKEN);
        diana.mock('generate-ticketshop-link', () => ({ status: 401, body: {} }));
        await diana.mount(activityConfig);
        await diana.search();
        await diana.outbound.click();
        await page.locator('#responseBox').getByRole('button', { name: /Buy Ticket/ }).click();
        await expect(diana.resultsError).toContainText(SESSION_EXPIRED);
        await page.locator('#backBtn').click();
        await expect(diana.formError).toContainText(SESSION_EXPIRED);
        await expect(diana.formError.getByRole('button', { name: 'Reload page' })).toBeVisible();
    });

    test('earlier trips that fail to load only remove the button', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Scroll fetch error/, /Failed to load resource/);
        const original = diana.handlerOf('connections');
        diana.mock('connections', (request, url, route) => url.searchParams.has('to_connections_before')
            ? { status: 500, body: { code: '3001' } }
            : original(request, url, route));
        await diana.mount(activityConfig);
        await diana.search();
        await page.getByRole('button', { name: 'Load earlier' }).click();
        await expect(page.getByRole('button', { name: 'Load earlier' })).toBeHidden();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
    });
});

test.describe('share links that cannot be opened', () => {
    test('an unknown share falls back to the form with a note', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Failed to load resource/);
        diana.mock('share', () => ({ status: 404, body: { error: 'This shared link is invalid or has expired.', code: '5001' } }));
        await diana.mount(activityConfig, { query: `?diana-share=${SHARE_ID}` });
        await expect(diana.form).toBeVisible();
        await expect(page.locator('#infoContainer')).toHaveText('Share link is invalid or expired.');
        expect(page.url()).not.toContain('diana-share');
    });

    test('an expired session while the share loads is reported', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Failed to load resource/, REFUSED_TOKEN);
        diana.mock('share', () => ({ status: 401, body: {} }));
        await diana.mount(activityConfig, { query: `?diana-share=${SHARE_ID}` });
        await expect(diana.host).toContainText(SESSION_EXPIRED);
        await expect(page.locator('#resultsSkeleton')).toBeHidden();
    });

    test('an expired session while the shared connections load is reported', async ({ diana }) => {
        diana.expectConsoleErrors(/Failed to load resource/, REFUSED_TOKEN);
        diana.mock('connections', () => ({ status: 401, body: {} }));
        await diana.mount(activityConfig, { query: `?diana-share=${SHARE_ID}` });
        await expect(diana.resultsError).toContainText(SESSION_EXPIRED);
    });

    test('shared connections that fail to load are reported on the results page', async ({ diana }) => {
        diana.expectConsoleErrors(...SEARCH_ERRORS);
        diana.mock('connections', () => ({ status: 500, body: { code: '3001' } }));
        await diana.mount(activityConfig, { query: `?diana-share=${SHARE_ID}` });
        await expect(diana.resultsError).toHaveText(INTERNAL);
    });
});

test('a broken configuration shows the fallback', async ({ diana }) => {
    diana.expectConsoleErrors(/Configuration errors found/);
    await diana.mount({ ...activityConfig, activityStartLocation: '' });
    await expect(diana.host).toContainText('Widget could not be loaded.');
});
