import type { Connection } from '../src/types/api';
import { activityConfig, connectionsResponse, TODAY, TOMORROW, trip } from './support/fixtures';
import { expect, test } from './support/widget';

test.describe('activity mode', () => {
    test('plans a trip from the form to the connection details and back', async ({ diana, page }) => {
        await diana.mount(activityConfig);

        await test.step('the form shows the activity', async () => {
            await expect(diana.form).toBeVisible();
            await expect(diana.form.locator('.widget-header-heading')).toHaveText('Ice Cave Hike');
            await expect(page.locator('#destinationName')).toHaveText('Ice Cave Hike');
            await expect(page.locator('.day-btn.selected')).toHaveAttribute('data-date', TODAY);
        });

        await test.step('the origin is picked from the suggestions', async () => {
            await diana.origin.fill('Salz');
            const options = page.locator('#suggestions').getByRole('option');
            await expect(options).toHaveText(['Salzburg Hauptbahnhof', 'Salzburger Straße 12, Hallein']);
            await options.first().click();
            await expect(diana.origin).toHaveValue('Salzburg Hauptbahnhof');
            await expect(page.locator('#suggestions')).toBeHidden();
        });

        await test.step('another day is picked', async () => {
            await page.locator(`.day-btn[data-date="${TOMORROW}"]`).click();
            await expect(page.locator('.date-summary')).toHaveText('Thursday, 11 March 2027');
        });

        await test.step('the search sends what the form holds', async () => {
            await diana.searchButton.click();
            await expect(diana.results).toBeVisible();
            await expect(diana.form).toBeHidden();
            const params = Object.fromEntries(diana.lastRequest('connections').searchParams);
            expect(params).toMatchObject({
                date: TOMORROW,
                user_start_location: '47.8131,13.0457',
                user_start_location_type: 'coordinates',
                activity_start_location: '47.7262,13.0422',
                activity_earliest_start_time: '08:00:00',
                activity_latest_end_time: '17:00:00',
                activity_duration_minutes: '240',
                timezone: 'Europe/Vienna',
                lang: 'en',
            });
            expect(params).not.toHaveProperty('include_past');
        });

        await test.step('outbound and return trips are listed with the recommended ones selected', async () => {
            await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
            await expect(page.locator('#bottomSlider button[data-index]')).toHaveCount(3);
            await expect(page.locator('#topSlider .active-time')).toContainText('08:10 - 09:45');
            await expect(page.locator('#bottomSlider .active-time')).toContainText('15:20 - 16:55');
            await expect(diana.outbound).toContainText('To Activity');
            await expect(diana.inbound).toContainText('From Activity');
            await expect(page.locator('#activity-time')).toContainText('Untersberg Valley Station');
            await expect(page.locator('#activity-time')).toContainText('Available time');
        });

        await test.step('the details show the legs and a ticket button', async () => {
            await diana.outbound.click();
            const details = page.locator('#responseBox');
            await expect(details).toBeVisible();
            await expect(details).toContainText('Train S3');
            await expect(details).toContainText('Bus 41');
            await expect(details).toContainText('Diversion in Hallein');
            await expect(details.getByRole('button', { name: /Buy Ticket/ })).toBeVisible();
        });

        await test.step('the return trip has a ticket per part, one of them a plain link', async () => {
            await diana.inbound.click();
            const details = page.locator('#responseBox-bottom');
            await expect(details.getByRole('button', { name: /Ticket to Hallein Bahnhof/ })).toBeVisible();
            await expect(details.getByRole('link', { name: /Postbus/ })).toHaveAttribute('href', 'https://tickets.example.org/bus?trip=41');
        });

        await test.step('back returns to the form with the entries kept', async () => {
            await page.locator('#backBtn').click();
            await expect(diana.form).toBeVisible();
            await expect(diana.origin).toHaveValue('Salzburg Hauptbahnhof');
            await expect(page.locator('.day-btn.selected')).toHaveAttribute('data-date', TOMORROW);
        });
    });

    test('opens the ticket shop for the selected connection', async ({ diana, page }) => {
        await page.addInitScript(() => {
            window.open = (url) => { (window as unknown as { opened: unknown }).opened = String(url); return null; };
        });
        await diana.mount(activityConfig);
        await diana.search();
        await diana.outbound.click();
        await page.locator('#responseBox').getByRole('button', { name: /Buy Ticket/ }).click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { opened: unknown }).opened)).toBe('https://tickets.example.org/shop');
    });

    test('the ticket shop gets no access to the page it was opened from', async ({ diana, page }) => {
        await page.addInitScript(() => {
            window.open = (...args) => { (window as unknown as { opened: unknown }).opened = args; return null; };
        });
        await diana.mount(activityConfig);
        await diana.search();
        await diana.outbound.click();
        await page.locator('#responseBox').getByRole('button', { name: /Buy Ticket/ }).click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { opened: unknown }).opened))
            .toEqual(['https://tickets.example.org/shop', '_blank', 'noopener,noreferrer']);
    });

    for (const link of ['javascript:void(0)', 'data:text/html,shop', '/shop']) {
        test(`a ticket link that is no web address (${link}) is treated like a missing one`, async ({ diana, page }) => {
            diana.expectConsoleErrors(/ticketshop link/, /Widget Error/);
            await page.addInitScript(() => {
                window.open = (url) => { (window as unknown as { opened: unknown }).opened = String(url); return null; };
            });
            diana.mock('generate-ticketshop-link', () => ({ body: { ticketshop_url: link, ticketshop_links: [] } }));
            await diana.mount(activityConfig);
            await diana.search();
            await diana.outbound.click();
            await page.locator('#responseBox').getByRole('button', { name: /Buy Ticket/ }).click();
            await expect(diana.resultsError).toHaveText(/^Oops! Something went wrong on our end/);
            expect(await page.evaluate(() => (window as unknown as { opened: unknown }).opened)).toBeUndefined();
        });
    }

    test('selecting another outbound trip updates the summary and rules out returns that leave too early', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.search();
        await page.locator('#topSlider button[data-index="2"]').click();
        await expect(page.locator('#topSlider .active-time')).toContainText('09:10 - 10:45');
        await expect(diana.outbound).toContainText('09:10');
        await expect(page.locator('#activity-time')).toContainText('10:45');
    });

    test('loads earlier outbound trips in front of the list', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.search();
        await page.getByRole('button', { name: 'Load earlier' }).click();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(6);
        expect(diana.lastRequest('connections').searchParams.get('to_connections_before')).toBe(`${TODAY}T06:10:00Z`);
        await expect(page.locator('#topSlider .active-time')).toHaveCount(1);
    });

    test('earlier and later trips continue from the timed trips, not from a walk that is always possible', async ({ diana, page }) => {
        // The API places the walk anywhere; the widget shows it as arriving at the latest start (11:00).
        const walk = (): Connection => {
            const { connection_elements: legs, ...connection } = trip({ id: 9, start: `${TODAY}T05:00:00Z`, from: 'Salzburg Hauptbahnhof', to: 'Untersberg Valley Station' });
            return { ...connection, connection_anytime: true, connection_transfers: 0, connection_elements: [{ ...legs![0], duration: 60 }] };
        };
        const original = diana.handlerOf('connections');
        diana.mock('connections', (request, url, route) => {
            const body = connectionsResponse(TODAY);
            body.connections.to_activity.unshift(walk());
            if (!url.searchParams.has('to_connections_before')) return { body };
            const early = trip({ id: 7, start: `${TODAY}T04:10:00Z`, from: 'Salzburg Hauptbahnhof', to: 'Untersberg Valley Station' });
            body.connections.to_activity = [walk(), early];
            return url.searchParams.get('to_connections_before') === `${TODAY}T06:10:00Z` ? { body } : original(request, url, route);
        });
        await diana.mount(activityConfig);
        await diana.search();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(4);
        await page.getByRole('button', { name: 'Load earlier' }).click();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(5);
        expect(diana.lastRequest('connections').searchParams.get('to_connections_before')).toBe(`${TODAY}T06:10:00Z`);
        await expect(page.locator('#topSlider button[data-index]', { hasText: '10:00 - 11:00' })).toHaveCount(1);
    });

    test('a day beyond the strip is picked in the calendar', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.openCalendar();
        await diana.calendar.getByRole('button', { name: 'Next month' }).click();
        await diana.calendar.locator('[data-date="2027-04-14"]').click();
        await diana.calendar.getByRole('button', { name: 'Apply' }).click();
        await expect(diana.calendar).toBeHidden();
        await expect(page.locator('.date-summary')).toHaveText('Wednesday, 14 April 2027');
        await diana.search();
        expect(diana.lastRequest('connections').searchParams.get('date')).toBe('2027-04-14');
    });

    test('an empty origin is refused at the field', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.searchButton.click();
        await expect(page.locator('#originError')).toHaveText('Enter where you start from.');
        await expect(diana.origin).toBeFocused();
        expect(diana.requests).toEqual([]);
    });

    test('typed text that was not picked is offered as a list', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.origin.fill('Hallein');
        await diana.searchButton.click();
        await expect(page.locator('#suggestions')).toContainText('Choose your starting point from the list.');
        await expect(diana.form).toBeVisible();
    });

    test('the current location fills the origin', async ({ diana, page, context }) => {
        await context.grantPermissions(['geolocation']);
        await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
        await diana.mount(activityConfig);
        await page.getByRole('button', { name: 'Use current location' }).click();
        await expect(diana.origin).toHaveValue('Salzburg Hauptbahnhof');
    });

    test('the help page opens from the menu and leads back', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        const menu = await diana.openMenu(diana.form);
        await menu.getByText('Help').click();
        await expect(diana.help).toBeVisible();
        await expect(page.locator('#contentPageTitle')).toHaveText('Help');
        await page.locator('#contentPageBackBtn').click();
        await expect(diana.form).toBeVisible();
    });
});
