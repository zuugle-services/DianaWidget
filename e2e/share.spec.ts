import type { Page } from '@playwright/test';
import { activityConfig, activityObject, connectionsResponse, noConnectionsResponse, SHARE_ID, shareResponse, TODAY, TOMORROW } from './support/fixtures';
import { expect, test } from './support/widget';

const SHARED = { query: `?diana-share=${SHARE_ID}` };

/** A browser without a share sheet. Keeps what is copied: only Chromium lets a test read the clipboard. */
const copyOnly = (page: Page) => page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; },
    } });
});
const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied: string }).copied);

test.describe('sharing', () => {
    test('the share menu item creates a link and copies it', async ({ diana, page }) => {
        await copyOnly(page);
        await diana.mount({ ...activityConfig, shareURLPrefix: 'https://planner.example.org/trip?lang=en' });
        await diana.search();
        const menu = await diana.openMenu(diana.results);
        await menu.getByText('Share').click();
        await expect(page.locator('#resultsInfoContainer')).toHaveText('Share URL copied to clipboard!');
        expect(await copied(page)).toBe(`https://planner.example.org/trip?lang=en&diana-share=${SHARE_ID}`);
        const created = diana.requests.find(({ endpoint }) => endpoint === 'share-create')!.request.postDataJSON();
        expect(created).toMatchObject({ origin: 'Salzburg Hauptbahnhof', date: TODAY, to_connection_start_time: `${TODAY}T07:10:00Z` });
    });

    test('a shareURLPrefix without a host creates a link on this site', async ({ diana, page }) => {
        await copyOnly(page);
        // Like the API: only a complete URL is accepted.
        diana.mock('share-create', (request) => /^https?:\/\//.test(request.postDataJSON().shareURLPrefix)
            ? { status: 201, body: { shareId: SHARE_ID } }
            : { status: 400, body: { shareURLPrefix: ['Enter a valid URL.'] } });
        await diana.mount({ ...activityConfig, shareURLPrefix: '/tour?lang=en' });
        await diana.search();
        const menu = await diana.openMenu(diana.results);
        await menu.getByText('Share').click();
        await expect(page.locator('#resultsInfoContainer')).toHaveText('Share URL copied to clipboard!');
        const { origin } = new URL(page.url());
        const created = diana.requests.find(({ endpoint }) => endpoint === 'share-create')!.request.postDataJSON();
        expect(created.shareURLPrefix).toBe(`${origin}/tour?lang=en`);
        expect(await copied(page)).toBe(`${origin}/tour?lang=en&diana-share=${SHARE_ID}`);
    });

    test('without a shareURLPrefix the link is the address of the page without its query and hash, and opens there', async ({ diana, page }) => {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'share', { value: undefined });
            Object.defineProperty(navigator, 'clipboard', { value: {
                writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; },
            } });
        });
        await diana.mount(activityConfig, { query: '?utm_source=mail&session=1#planner' });
        await diana.search();
        const menu = await diana.openMenu(diana.results);
        await menu.getByText('Share').click();
        await expect(page.locator('#resultsInfoContainer')).toHaveText('Share URL copied to clipboard!');
        const { origin } = new URL(page.url());
        const link = await page.evaluate(() => (window as unknown as { copied: string }).copied);
        expect(link).toBe(`${origin}/?diana-share=${SHARE_ID}`);
        const created = diana.requests.find(({ endpoint }) => endpoint === 'share-create')!.request.postDataJSON();
        expect(created.shareURLPrefix).toBe(`${origin}/`);
        await diana.mount(activityConfig, { query: new URL(link).search });
        await expect(diana.results).toBeVisible();
        await expect(page.locator('#shareInfoBanner')).toContainText('Untersberg Valley Station');
    });

    test('share: false disables the menu item', async ({ diana }) => {
        await diana.mount({ ...activityConfig, share: false });
        await diana.search();
        const menu = await diana.openMenu(diana.results);
        await expect(menu.locator('[data-action="share"]')).toHaveClass(/disabled/);
    });
});

test.describe('opening a share link', () => {
    test('shows a skeleton, then the shared journey, without the form', async ({ diana, page }) => {
        const releaseShare = diana.delay('share');
        const releaseConnections = diana.delay('connections');
        diana.mock('share', async () => ({ body: shareResponse(TOMORROW) }));
        await diana.mount({ ...activityConfig, activityName: 'Another Activity' }, SHARED);
        await expect(page.locator('#resultsSkeleton')).toBeVisible();
        releaseShare();
        await expect(diana.form).toBeHidden();
        releaseConnections();
        await expect(page.locator('#resultsSkeleton')).toBeHidden();

        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('share_id')).toBe(SHARE_ID);
        expect(params.get('date')).toBe(TOMORROW);
        await expect(diana.results.locator('.widget-header-heading')).toHaveText('Ice Cave Hike');
        await expect(page.locator('#shareInfoBanner')).toContainText('Untersberg Valley Station');
        await expect(page.locator('#shareInfoBanner')).toContainText('Salzburg Hauptbahnhof');
        // The shared return trip, not the one the API recommends.
        await expect(page.locator('#bottomSlider .active-time')).toContainText('16:20');
    });

    test('shareMode is passed on', async ({ diana }) => {
        await diana.mount({ ...activityConfig, shareMode: 'consumer' }, SHARED);
        await expect(diana.outbound).toContainText('To Activity');
        expect(diana.lastRequest('connections').searchParams.get('share_mode')).toBe('consumer');
    });

    test('a tour of several days without a duration opens as it was shared', async ({ diana, page }) => {
        // The widget sends 0 minutes for a tour without a duration, and the API returns it as it is.
        const activity = { ...activityObject(TODAY, TOMORROW), name: 'Hut to Hut Trek', duration_minutes: 0, duration_days: 2 };
        diana.mock('share', () => ({ body: shareResponse(TODAY, { dateEnd: TOMORROW, activity }) }));
        await diana.mount({ ...activityConfig, activityName: 'Another Activity', activityDurationMinutes: 90 }, SHARED);
        await expect(diana.results.locator('.widget-header-heading')).toHaveText('Hut to Hut Trek');
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('share_id')).toBe(SHARE_ID);
        expect(params.get('date')).toBe(TODAY);
        expect(params.get('activity_duration_days')).toBe('2');
        expect(params.get('activity_duration_minutes')).toBe('0');
    });

    test('one day of a tour of several days without a duration opens as it was shared', async ({ diana, page }) => {
        // For a single day the API leaves out duration_days.
        const activity = { ...activityObject(TODAY), name: 'Hut to Hut Trek', duration_minutes: 0, duration_days: null };
        diana.mock('share', () => ({ body: shareResponse(TODAY, { dateEnd: TODAY, activity }) }));
        await diana.mount({ ...activityConfig, activityName: 'Another Activity', activityDurationMinutes: 90 }, SHARED);
        await expect(diana.results.locator('.widget-header-heading')).toHaveText('Hut to Hut Trek');
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('share_id')).toBe(SHARE_ID);
        expect(params.get('activity_duration_days')).toBe('1');
        expect(params.get('activity_duration_minutes')).toBe('0');
    });

    for (const { gone, found, text } of [
        { gone: 'outbound', found: { to_connection_found: false, from_connection_found: true }, text: 'The shared connection to the activity is no longer available.' },
        { gone: 'return', found: { to_connection_found: null, from_connection_found: false }, text: 'The shared return connection is no longer available.' },
    ]) {
        test(`says so when the shared ${gone} connection is gone`, async ({ diana, page }) => {
            diana.mock('connections', () => ({ body: { ...connectionsResponse(TODAY), shared_journey: found } }));
            await diana.mount(activityConfig, SHARED);
            await expect(page.locator('#shareInfoBanner')).toContainText(text);
            await expect(page.locator('#shareInfoBanner')).toContainText(/no longer available/);
            expect((await page.locator('#shareInfoBanner').innerText()).match(/no longer available/g)).toHaveLength(1);
        });
    }

    test('does not call a connection gone when it was found or never shared', async ({ diana, page }) => {
        diana.mock('connections', () => ({
            body: { ...connectionsResponse(TODAY), shared_journey: { to_connection_found: true, from_connection_found: null } },
        }));
        await diana.mount(activityConfig, SHARED);
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        await expect(page.locator('#shareInfoBanner')).not.toContainText('no longer available');
    });

    test('there is no way back to the form until the journey is there', async ({ diana, page }) => {
        const release = diana.delay('connections');
        await diana.mount(activityConfig, SHARED);
        await expect(page.locator('#resultsSkeleton')).toBeVisible();
        await expect(page.locator('#backBtn')).toBeHidden();
        release();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        await page.locator('#backBtn').click();
        await expect(diana.form).toBeVisible();
    });

    test('a departure point without connections brings back the trip that was picked, and is not remembered', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Widget Error/);
        const saved = () => page.evaluate(() => JSON.stringify(localStorage));
        await diana.mount(activityConfig, SHARED);
        await page.locator('#topSlider button[data-index="2"]').click();
        await expect(diana.outbound).toContainText('09:10');
        const connections = diana.handlerOf('connections');
        diana.mock('connections', () => ({ body: noConnectionsResponse(TODAY) }));
        await page.getByRole('button', { name: 'Change' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change departure point' });
        await dialog.locator('#shareOriginInput').fill('Hallstatt');
        await dialog.getByRole('option').first().click();
        await expect(diana.resultsError).toContainText('The previous journey is still shown.');
        await expect(diana.outbound).toContainText('09:10');
        await expect(page.locator('#topSlider .active-time')).toContainText('09:10');
        expect(await saved()).not.toContain('Hallstatt');

        diana.mock('connections', connections);
        await page.getByRole('button', { name: 'Change' }).click();
        await dialog.locator('#shareOriginInput').fill('Hallein Bahn');
        await dialog.getByRole('option').first().click();
        await expect(diana.outbound).toContainText('Hallein Bahnhof');
        await expect.poll(saved).toContain('Hallein Bahnhof');
    });

    test('a departure point without connections after a failed first search does not promise a previous journey', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Search error/, /Widget Error/, /Failed to load resource/);
        diana.mock('connections', () => ({ status: 500, body: { code: '3001' } }));
        await diana.mount(activityConfig, SHARED);
        await expect(diana.resultsError).toHaveText(/^Oops! Something went wrong on our end/);
        diana.mock('connections', () => ({ body: noConnectionsResponse(TODAY) }));
        await page.getByRole('button', { name: 'Change' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change departure point' });
        await dialog.locator('#shareOriginInput').fill('Hallstatt');
        await dialog.getByRole('option').first().click();
        await expect(diana.resultsError).toHaveText(/^Unfortunately, no connections could be found/);
    });

    test('the departure point can be changed and falls back when nothing is found', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Widget Error/);
        await diana.mount(activityConfig, SHARED);
        await page.getByRole('button', { name: 'Change' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change departure point' });
        await expect(dialog).toBeVisible();
        await dialog.locator('#shareOriginInput').fill('Hallein Bahn');
        await dialog.getByRole('option').first().click();
        await expect(dialog).toBeHidden();
        await expect(page.locator('.share-origin-current-value')).toHaveText('Hallein Bahnhof');
        await expect(diana.outbound).toContainText('Hallein Bahnhof');

        diana.mock('connections', () => ({ body: noConnectionsResponse(TODAY) }));
        await page.getByRole('button', { name: 'Change' }).click();
        await dialog.locator('#shareOriginInput').fill('Hallstatt');
        await dialog.getByRole('option').first().click();
        await expect(diana.resultsError).toContainText('The previous journey is still shown.');
        await expect(page.locator('.share-origin-current-value')).toHaveText('Hallein Bahnhof');
        await expect(diana.outbound).toContainText('08:10');
    });

    for (const { name, reply } of [
        { name: 'is refused by the API', reply: { status: 404, body: { error: 'No connections found.', code: '2027' } } },
        { name: 'times out', reply: { status: 504, body: '<html><body>Gateway Timeout</body></html>' } },
    ]) {
        test(`the departure point falls back when the new search ${name}`, async ({ diana, page }) => {
            diana.expectConsoleErrors(/Search error/, /Widget Error/, /Failed to load resource/);
            await diana.mount(activityConfig, SHARED);
            await page.locator('#topSlider button[data-index="2"]').click();
            await expect(diana.outbound).toContainText('09:10');

            diana.mock('connections', () => reply);
            await page.getByRole('button', { name: 'Change' }).click();
            const dialog = page.getByRole('dialog', { name: 'Change departure point' });
            await dialog.locator('#shareOriginInput').fill('Hallstatt');
            await dialog.getByRole('option').first().click();
            await expect(diana.resultsError).not.toBeEmpty();
            await expect(page.locator('.share-origin-current-value')).toHaveText('Salzburg Hauptbahnhof');
            await expect(diana.resultsError).toHaveText('No connections could be loaded from this departure point. The previous journey is still shown.');
            await expect(diana.origin).toHaveAttribute('data-lat', '47.8131');
            // The trip the recipient had picked, not the shared one again.
            await expect(diana.outbound).toContainText('09:10');
            await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        });
    }

    test('a new departure point that fails after a failed first search shows the reason', async ({ diana, page }) => {
        diana.expectConsoleErrors(/Search error/, /Widget Error/, /Failed to load resource/);
        diana.mock('connections', () => ({ status: 500, body: { code: '3001' } }));
        await diana.mount(activityConfig, SHARED);
        await expect(diana.resultsError).toHaveText(/^Oops! Something went wrong on our end/);
        await page.getByRole('button', { name: 'Change' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change departure point' });
        await dialog.locator('#shareOriginInput').fill('Hallstatt');
        await dialog.getByRole('option').first().click();
        await expect.poll(() => diana.requests.filter(({ endpoint }) => endpoint === 'connections').length).toBe(2);
        await expect(page.locator('#resultsSkeleton')).toBeHidden();
        await expect(diana.resultsError).toHaveText(/^Oops! Something went wrong on our end/);
    });

    test('a share for a past day opens the form with a note', async ({ diana, page }) => {
        diana.mock('share', () => ({ body: shareResponse('2027-03-01') }));
        await diana.mount(activityConfig, SHARED);
        await expect(diana.form).toBeVisible();
        await expect(page.locator('#infoContainer')).toContainText('for a date in the past');
    });

    test('a share without any connection says so on the results page', async ({ diana }) => {
        diana.expectConsoleErrors(/Widget Error/);
        diana.mock('connections', () => ({ body: noConnectionsResponse(TODAY) }));
        await diana.mount(activityConfig, SHARED);
        await expect(diana.resultsError).toHaveText(/no connections/);
        await expect(diana.results).toBeVisible();
    });

    test('allowShareView: false ignores the link', async ({ diana }) => {
        await diana.mount({ ...activityConfig, allowShareView: false }, SHARED);
        await expect(diana.form).toBeVisible();
        expect(diana.requests).toEqual([]);
    });
});
