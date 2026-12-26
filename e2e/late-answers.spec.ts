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
            const release = delayEarlier(diana);
            await searchAgainWhileEarlierLoads(diana);
            release();
            await arrive(diana);
            await expect(slots(diana)).toHaveCount(3);
            await expect(slots(diana).first()).toContainText('07:10');
            await expect(diana.page.locator('#topSlider .active-time')).toContainText('08:10');
        });

        test('earlier trips of the previous search that fail leave the new results alone', async ({ diana }) => {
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

        for (const { name, status } of [
            { name: 'fails', status: 500 },
            { name: 'finds places', status: 200 },
        ]) {
            test(`a place lookup of an overtaken search that ${name} changes nothing`, async ({ diana, page }) => {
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

test.describe('late suggestions', () => {
    /** Holds back the places for one text; a status other than 200 lets the lookup fail in the end. */
    function holdBack(diana: DianaPage, query: string, status = 200): () => void {
        const suggestions = diana.handlerOf('address-autocomplete');
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        diana.mock('address-autocomplete', async (request, url, route) => {
            if (url.searchParams.get('q') !== query) return suggestions(request, url, route);
            await gate;
            return status === 200 ? suggestions(request, url, route) : { status, body: { code: '1003' } };
        });
        return release;
    }

    const lookedUp = (diana: DianaPage, query: string) => expect.poll(() => diana.requests.filter((entry) =>
        entry.endpoint === 'address-autocomplete' && entry.url.searchParams.get('q') === query).length).toBeGreaterThan(0);

    for (const { name, config, field, list, clear } of [
        { name: 'the start in activity mode', config: activityConfig, field: '#originInput', list: '#suggestions', clear: '#clearInputBtn' },
        { name: 'the start in journey mode', config: journeyConfig, field: '#originInput', list: '#suggestions', clear: '#clearInputBtn' },
        { name: 'the destination', config: journeyConfig, field: '#destinationInput', list: '#destinationSuggestions', clear: '#destinationClearBtn' },
    ]) {
        for (const { outcome, status } of [{ outcome: 'places', status: 200 }, { outcome: 'a failure', status: 500 }]) {
            test(`${name}: ${outcome} arriving after a pick leave the list closed`, async ({ diana, page }) => {
                test.fail(true, 'the list opens again');
                diana.expectConsoleErrors(/Suggestions error/, /Failed to load resource/);
                const release = holdBack(diana, 'Halls', status);
                await diana.mount(config);
                await page.locator(field).fill('Hall');
                const option = page.locator(`${list} .suggestion-item`, { hasText: 'Hallstatt Markt' });
                await expect(option).toBeVisible();
                await page.locator(field).fill('Halls');
                await lookedUp(diana, 'Halls');
                await option.click();
                await expect(page.locator(list)).toBeHidden();
                release();
                await arrive(diana);
                await expect(page.locator(list)).toBeHidden();
                await expect(page.locator(field)).toHaveValue('Hallstatt Markt');
                await expect(page.locator(field)).toHaveAttribute('data-lat', '47.5622');
                await expect(page.locator('.input-container.is-loading')).toHaveCount(0);
            });
        }

        test(`${name}: places arriving after the field was cleared leave it alone`, async ({ diana, page }) => {
            test.fail(true, 'the list opens under the empty field');
            const release = holdBack(diana, 'Halls');
            await diana.mount(config);
            await page.locator(field).fill('Halls');
            await lookedUp(diana, 'Halls');
            await page.locator(clear).click();
            await expect(page.locator(list)).toBeHidden();
            release();
            await arrive(diana);
            await expect(page.locator(list)).toBeHidden();
            await expect(page.locator(field)).toHaveValue('');
        });

        test(`${name}: a pick right after the last letter leaves the list closed`, async ({ diana, page }) => {
            test.fail(true, 'the text typed before the pick is still looked up');
            await diana.mount(config);
            await page.locator(field).fill('Hall');
            const option = page.locator(`${list} .suggestion-item`, { hasText: 'Hallstatt Markt' });
            await expect(option).toBeVisible();
            // In one go, so that the lookup of the last letter has not started yet.
            await option.evaluate((item: HTMLElement, selector) => {
                const input = (item.getRootNode() as ShadowRoot).querySelector<HTMLInputElement>(selector)!;
                input.value = 'Halls';
                input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
                item.click();
            }, field);
            await expect(page.locator(field)).toHaveValue('Hallstatt Markt');
            await page.waitForTimeout(500);
            await arrive(diana);
            await expect(page.locator(list)).toBeHidden();
        });
    }

    test('places arriving after the search started do not open the list behind the results', async ({ diana, page }) => {
        const release = holdBack(diana, 'Halls');
        await diana.mount({ ...activityConfig, overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station' });
        await diana.origin.fill('Halls');
        await lookedUp(diana, 'Halls');
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        release();
        await arrive(diana);
        await page.locator('#backBtn').click();
        await expect(diana.form).toBeVisible();
        await expect(page.locator('#suggestions')).toBeHidden();
        await expect(page.locator('.input-container.is-loading')).toHaveCount(0);
    });

    test('places arriving while the search runs do not open the list', async ({ diana, page }) => {
        test.fail(true, 'the list opens over the form while the connections load');
        const release = holdBack(diana, 'Halls');
        const answerSearch = diana.delay('connections');
        await diana.mount({ ...activityConfig, overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station' });
        await diana.origin.fill('Halls');
        await lookedUp(diana, 'Halls');
        await diana.searchButton.click();
        await expect(diana.searchButton).toBeDisabled();
        release();
        await arrive(diana);
        await expect(page.locator('#suggestions')).toBeHidden();
        answerSearch();
        await expect(diana.results).toBeVisible();
    });

    test('places for the start do not show up under the destination', async ({ diana, page }) => {
        test.fail(true, 'the list opens under the field that has the focus');
        const release = holdBack(diana, 'Halls');
        await diana.mount(journeyConfig);
        await diana.origin.fill('Halls');
        await lookedUp(diana, 'Halls');
        await diana.destination.click();
        release();
        await arrive(diana);
        await expect(page.locator('#destinationSuggestions')).toBeHidden();
        await expect(page.locator('#suggestions')).toBeHidden();
    });

    test('the start stops loading when its places arrive while the destination is typed', async ({ diana, page }) => {
        test.fail(true, 'the start shows its loading sign for good');
        const release = holdBack(diana, 'Halls');
        await diana.mount(journeyConfig);
        await diana.origin.fill('Halls');
        await lookedUp(diana, 'Halls');
        await diana.destination.fill('Salzburg');
        await expect(page.locator('#destinationSuggestions .suggestion-item').first()).toBeVisible();
        release();
        await arrive(diana);
        await expect(page.locator('#destinationSuggestions')).toContainText('Salzburg Hauptbahnhof');
        await expect(page.locator('.input-container.is-loading')).toHaveCount(0);
    });

    for (const { mode, config } of [{ mode: 'activity', config: activityConfig }, { mode: 'journey', config: journeyConfig }]) {
        test(`places looked up by a search in ${mode} mode do not replace a later pick`, async ({ diana, page }) => {
            test.fail(true, 'the picked start is marked as not found and the old places are offered');
            const release = holdBack(diana, 'Hallein');
            await diana.mount(config);
            if (mode === 'journey') await diana.pickPlace(diana.destination, 'Hallstatt');
            await diana.origin.fill('Hallein');
            await diana.searchButton.click();
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            release();
            await arrive(diana);
            await expect(page.locator('#suggestions')).toBeHidden();
            await expect(diana.origin).toHaveValue('Salzburg Hauptbahnhof');
            await expect(diana.origin).not.toHaveAttribute('aria-invalid', 'true');
        });
    }

    test('places for the start looked up by a search open under the start', async ({ diana, page }) => {
        test.fail(true, 'the focus jumps to the start without the places to pick from');
        const release = holdBack(diana, 'Hallein');
        await diana.mount(journeyConfig);
        await diana.pickPlace(diana.destination, 'Hallstatt');
        await diana.origin.fill('Hallein');
        await lookedUp(diana, 'Hallein');
        await diana.searchButton.click();
        await diana.destination.click();
        release();
        await arrive(diana);
        await expect(page.locator('#destinationSuggestions')).toBeHidden();
        await expect(page.locator('#suggestions')).toContainText('Hallein Bahnhof');
        await expect(diana.origin).toHaveAttribute('aria-invalid', 'true');
    });

    test('places for a departure point dialog that was cancelled do not open on the form', async ({ diana, page }) => {
        const release = holdBack(diana, 'Halls');
        await diana.mount(activityConfig, SHARED);
        await expect(slots(diana)).toHaveCount(3);
        await page.getByRole('button', { name: 'Change' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change departure point' });
        await dialog.locator('#shareOriginInput').fill('Halls');
        await lookedUp(diana, 'Halls');
        await dialog.locator('#shareOriginCancelBtn').click();
        await expect(dialog).toBeHidden();
        release();
        await arrive(diana);
        await page.locator('#backBtn').click();
        await expect(diana.form).toBeVisible();
        await expect(page.locator('#suggestions')).toBeHidden();
    });
});

test.describe('late answers on a shared journey', () => {
    test('the newest of two departure points wins, whichever answer comes first', async ({ diana, page, context }) => {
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
