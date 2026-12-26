import { activityConfig, connectionsResponse, journeyConfig, SHARE_ID, TODAY, trip } from './support/fixtures';
import { expect, test, type DianaPage } from './support/widget';

/** Answers that arrive after the guest has moved on must not change what is on screen. */

const SHARED = { query: `?diana-share=${SHARE_ID}` };

/** Long enough for a released answer to reach the page and be drawn. */
const arrive = (diana: DianaPage) => diana.page.waitForTimeout(500);

const slots = (diana: DianaPage) => diana.page.locator('#topSlider button[data-index]');

for (const { mode, config, endpoint, isEarlier } of [
    {
        mode: 'activity', config: activityConfig, endpoint: 'connections' as const,
        isEarlier: (url: URL) => url.searchParams.has('to_connections_before'),
    },
    {
        mode: 'journey', config: journeyConfig, endpoint: 'journey' as const,
        isEarlier: (url: URL) => url.searchParams.get('is_arrival') === 'true',
    },
]) {
    test.describe(`late answers in ${mode} mode`, () => {
        /** Holds back the answer to "Load earlier": one trip at 06:10, or a failure. */
        function delayEarlier(diana: DianaPage, status = 200): () => void {
            const original = diana.handlerOf(endpoint);
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => { release = resolve; });
            diana.mock(endpoint, async (request, url, route) => {
                if (!isEarlier(url)) return original(request, url, route);
                await gate;
                if (status !== 200) return { status, body: { code: '3001' } };
                const early = trip({ id: 7, start: `${TODAY}T05:10:00Z`, from: 'Salzburg Hauptbahnhof', to: 'Hallstatt Markt' });
                const body = connectionsResponse(TODAY);
                body.connections.to_activity = [early];
                return { body: mode === 'journey' ? { connections: [early] } : body };
            });
            return release;
        }

        async function searchAgainWhileEarlierLoads(diana: DianaPage): Promise<void> {
            await diana.mount(config);
            await diana.search();
            await diana.page.getByRole('button', { name: 'Load earlier' }).click();
            await expect.poll(() => isEarlier(diana.lastRequest(endpoint))).toBe(true);
            await diana.page.locator('#backBtn').click();
            await expect(diana.form).toBeVisible();
            await diana.searchButton.click();
            await expect(diana.results).toBeVisible();
            await expect(slots(diana)).toHaveCount(3);
        }

        test('earlier trips of the previous search are not added to the new results', async ({ diana }) => {
            test.fail(true, 'the late answer is merged into the list of the new search');
            const release = delayEarlier(diana);
            await searchAgainWhileEarlierLoads(diana);
            release();
            await arrive(diana);
            await expect(slots(diana)).toHaveCount(3);
            await expect(slots(diana).first()).toContainText('07:10');
            await expect(diana.page.locator('#topSlider .active-time')).toContainText('08:10');
        });

        test('earlier trips of the previous search that fail leave the new results alone', async ({ diana }) => {
            test.fail(true, 'the late failure removes the button of the new list');
            const release = delayEarlier(diana, 500);
            diana.expectConsoleErrors(/Failed to load resource/);
            await searchAgainWhileEarlierLoads(diana);
            release();
            await arrive(diana);
            const earlier = diana.page.getByRole('button', { name: 'Load earlier' });
            await expect(earlier).toBeVisible();
            await expect(earlier).toBeEnabled();
        });

        test('earlier trips that arrive on the form leave the next search alone', async ({ diana }) => {
            const release = delayEarlier(diana);
            await diana.mount(config);
            await diana.search();
            await diana.page.getByRole('button', { name: 'Load earlier' }).click();
            await diana.page.locator('#backBtn').click();
            release();
            await arrive(diana);
            await expect(diana.form).toBeVisible();
            await diana.searchButton.click();
            await expect(diana.results).toBeVisible();
            await expect(slots(diana)).toHaveCount(3);
        });

        for (const { name, status, reason } of [
            { name: 'fails', status: 500, reason: 'the first search is still run and drawn over the results' },
            { name: 'finds places', status: 200, reason: 'the places open over the form and the field is marked as wrong' },
        ]) {
            test(`a place lookup of an overtaken search that ${name} changes nothing`, async ({ diana, page }) => {
                test.fail(true, reason);
                diana.expectConsoleErrors(/Suggestions error/, /Failed to load resource/);
                const suggestions = diana.handlerOf('address-autocomplete');
                let release: () => void = () => undefined;
                const gate = new Promise<void>((resolve) => { release = resolve; });
                diana.mock('address-autocomplete', async (request, url, route) => {
                    if (url.searchParams.get('q') !== 'Hallein') return suggestions(request, url, route);
                    await gate;
                    return status === 200 ? suggestions(request, url, route) : { status, body: { code: '1003' } };
                });
                await diana.mount(config);
                if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
                // The guest searches with a name that still has to be looked up, then picks a place instead.
                await diana.origin.fill('Hallein');
                await diana.searchButton.click();
                await diana.pickPlace(diana.origin, 'Salzburg Haupt');
                await diana.searchButton.click();
                await expect(diana.results).toBeVisible();
                await slots(diana).nth(2).click();
                release();
                await arrive(diana);
                await expect(page.locator('#topSlider .active-time')).toContainText('09:10');
                expect(diana.requests.filter((entry) => entry.endpoint === endpoint)).toHaveLength(1);
                await page.locator('#backBtn').click();
                await expect(page.locator('#suggestions')).toBeHidden();
                await expect(diana.origin).not.toHaveAttribute('aria-invalid', 'true');
                await expect(diana.searchButton).toBeEnabled();
            });
        }
    });
}

test.describe('late answers on a shared journey', () => {
    test('the newest of two departure points wins, whichever answer comes first', async ({ diana, page, context }) => {
        test.fail(true, 'the late answer for the first departure point replaces the newer connections');
        await context.grantPermissions(['geolocation']);
        await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
        await diana.mount(activityConfig, SHARED);
        await expect(slots(diana)).toHaveCount(3);

        const connections = diana.handlerOf('connections');
        const lookedUp = diana.delay('reverse-geocode');
        let answerHallein: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => { answerHallein = resolve; });
        diana.mock('connections', async (request, url, route) => {
            if (!url.searchParams.get('user_start_location')?.startsWith('47.6857')) return connections(request, url, route);
            await gate;
            const body = connectionsResponse(TODAY);
            body.connections.to_activity = [trip({ id: 1, start: `${TODAY}T05:40:00Z`, from: 'Hallein Bahnhof', to: 'Untersberg Valley Station' })];
            return { body };
        });

        // The current location is still being looked up when the guest picks a place from the list.
        await page.getByRole('button', { name: 'Change' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change departure point' });
        await dialog.locator('#shareOriginInput').fill('Hallein Bahn');
        await expect(dialog.getByRole('option').first()).toBeVisible();
        await dialog.locator('#shareOriginLocationBtn').click();
        await expect.poll(() => diana.requests.some((entry) => entry.endpoint === 'reverse-geocode')).toBe(true);
        await dialog.getByRole('option').first().click();
        await expect(page.locator('#resultsSkeleton')).toBeVisible();
        lookedUp();
        await expect(page.locator('.share-origin-current-value')).toHaveText('Salzburg Hauptbahnhof');
        await expect(slots(diana)).toHaveCount(3);

        answerHallein();
        await arrive(diana);
        await expect(slots(diana)).toHaveCount(3);
        await expect(page.locator('.share-origin-current-value')).toHaveText('Salzburg Hauptbahnhof');
        await expect(page.locator('#resultsSkeleton')).toBeHidden();
    });

    for (const start of ['opening the link', 'changing the departure point']) {
        test(`going back to the form while ${start} still loads stays on the form`, async ({ diana, page }) => {
            test.fail(true, 'the form stays locked until the answer comes, which then opens the results');
            const connections = diana.handlerOf('connections');
            let release = diana.delay('connections');
            await diana.mount(activityConfig, SHARED);
            if (start !== 'opening the link') {
                release();
                await expect(slots(diana)).toHaveCount(3);
                diana.mock('connections', connections);
                release = diana.delay('connections');
                await page.getByRole('button', { name: 'Change' }).click();
                const dialog = page.getByRole('dialog', { name: 'Change departure point' });
                await dialog.locator('#shareOriginInput').fill('Hallein Bahn');
                await dialog.getByRole('option').first().click();
            }
            await expect(page.locator('#resultsSkeleton')).toBeVisible();
            await page.locator('#backBtn').click();
            await expect(diana.form).toBeVisible();
            await expect(diana.searchButton).toBeEnabled();
            await expect(diana.searchButton).toHaveText('Search connections');
            const origin = await diana.origin.inputValue();

            release();
            await arrive(diana);
            await expect(diana.form).toBeVisible();
            await expect(diana.origin).toHaveValue(origin);

            diana.mock('connections', connections);
            await diana.searchButton.click();
            await expect(diana.results).toBeVisible();
            await expect(page.locator('#resultsSkeleton')).toBeHidden();
            await expect(slots(diana)).toHaveCount(3);
        });
    }
});
