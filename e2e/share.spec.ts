import { activityConfig, noConnectionsResponse, SHARE_ID, shareResponse, TODAY, TOMORROW } from './support/fixtures';
import { expect, test } from './support/widget';

const SHARED = { query: `?diana-share=${SHARE_ID}` };

test.describe('sharing', () => {
    test('the share menu item creates a link and copies it', async ({ diana, page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined }); });
        await diana.mount({ ...activityConfig, shareURLPrefix: 'https://planner.example.org/trip?lang=en' });
        await diana.search();
        const menu = await diana.openMenu(diana.results);
        await menu.getByText('Share').click();
        await expect(page.locator('#resultsInfoContainer')).toHaveText('Share URL copied to clipboard!');
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`https://planner.example.org/trip?lang=en&diana-share=${SHARE_ID}`);
        const created = diana.requests.find(({ endpoint }) => endpoint === 'share-create')!.request.postDataJSON();
        expect(created).toMatchObject({ origin: 'Salzburg Hauptbahnhof', date: TODAY, to_connection_start_time: `${TODAY}T07:10:00Z` });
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
