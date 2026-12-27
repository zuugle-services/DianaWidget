import type { Page } from '@playwright/test';
import { activityConfig, connectionsResponse, journeyConfig, multidayConfig, TODAY, trip } from './support/fixtures';
import { expect, test } from './support/widget';

test.describe('dates', () => {
    test('a multi-day trip is picked with two taps', async ({ diana, page }) => {
        await diana.mount(multidayConfig);
        await expect(page.locator('#dateLabel')).toHaveText('Trip dates (tap first and last day)');
        await page.locator('.day-btn[data-date="2027-03-12"]').click();
        await expect(page.locator('.date-summary')).toContainText('now pick the last day');
        await page.locator('.day-btn[data-date="2027-03-14"]').click();
        await expect(page.locator('.date-summary')).toContainText('3 days');
        await diana.search();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('date')).toBe('2027-03-12');
        expect(params.get('activity_duration_days')).toBe('3');
        await expect(page.locator('#activity-time')).toContainText('3 days / 2 nights');
        await expect(page.locator('#activity-time')).toContainText('14.03.');
    });

    test('a multi-day trip without a last day is refused', async ({ diana, page }) => {
        await diana.mount(multidayConfig);
        await page.locator('.day-btn[data-date="2027-03-12"]').click();
        await diana.pickPlace(diana.origin, 'Salzburg Haupt');
        await diana.searchButton.click();
        await expect(page.locator('#dateError')).toHaveText('Please select an end date.');
    });

    test('a multi-day range is picked in the calendar', async ({ diana, page }) => {
        await diana.mount(multidayConfig);
        await diana.openCalendar();
        await expect(diana.calendar).toContainText('Tap the first day, then the last.');
        await diana.calendar.locator('[data-date="2027-03-20"]').click();
        await expect(diana.calendar.getByRole('button', { name: 'Apply' })).toBeDisabled();
        await diana.calendar.locator('[data-date="2027-03-23"]').click();
        await diana.calendar.getByRole('button', { name: 'Apply' }).click();
        await expect(page.locator('.date-summary')).toContainText('4 days');
    });

    test('a fixed number of days sets the end with the start', async ({ diana, page }) => {
        await diana.mount({ ...multidayConfig, activityDurationDaysFixed: 2 });
        await page.locator('.day-btn[data-date="2027-03-13"]').click();
        await expect(page.locator('.date-summary')).toContainText('2 days');
        await expect(page.locator('.day-btn.range-edge')).toHaveCount(2);
    });

    test('a fixed date is hidden by default and shown on request', async ({ diana, page }) => {
        await diana.mount({ ...activityConfig, overrideActivityStartDate: '2027-03-20' });
        await expect(diana.form).toBeVisible();
        await expect(page.locator('.date-section')).toHaveCount(0);
        await diana.search();
        expect(diana.lastRequest('connections').searchParams.get('date')).toBe('2027-03-20');

        await diana.mount({ ...activityConfig, overrideActivityStartDate: '2027-03-20', hideOverriddenActivityStartDate: false });
        await expect(page.locator('.locked-date')).toHaveText('Saturday, 20 March 2027');
    });

    test('dateList offers its dates with their own time windows', async ({ diana, page }) => {
        await diana.mount({
            ...activityConfig,
            dateList: ['2027-03-01', '2027-03-12', { date: '2027-03-13', opens: '15:00', closes: '21:00', durationMinutes: 120 }],
        });
        const select = page.locator('#diana-date-select');
        await expect(select.locator('option')).toHaveText(['Fri, 12. Mar 2027', 'Sat, 13. Mar 2027 · 15:00–21:00']);
        await select.selectOption({ index: 1 });
        await diana.search();
        const params = Object.fromEntries(diana.lastRequest('connections').searchParams);
        expect(params).toMatchObject({
            date: '2027-03-13', activity_duration_minutes: '120',
            activity_earliest_start_time: '14:00:00', activity_latest_start_time: '18:00:00',
            activity_earliest_end_time: '16:00:00', activity_latest_end_time: '20:00:00',
        });
    });

    test('openingHours become dates; an extra closing day is left out', async ({ diana, page }) => {
        await diana.mount({
            ...activityConfig,
            openingHoursHorizonDays: 14,
            openingHours: [
                { '@type': 'OpeningHoursSpecification', dayOfWeek: ['https://schema.org/Friday', 'Saturday'], opens: '10:00', closes: '18:00' },
                { validFrom: '2027-03-13', validThrough: '2027-03-13', opens: '00:00', closes: '00:00' },
            ],
        });
        await expect(page.locator('#diana-date-select option')).toHaveText([
            'Fri, 12. Mar 2027 · 10:00–18:00', 'Fri, 19. Mar 2027 · 10:00–18:00', 'Sat, 20. Mar 2027 · 10:00–18:00',
        ]);
    });

    test('with no date left the widget hides or falls back to the free picker', async ({ diana, page }) => {
        const past = { ...activityConfig, dateList: ['2027-03-01'] };
        await diana.mount(past);
        await expect(page.locator('.day-strip')).toBeVisible();

        await diana.openPage();
        const reason = await page.evaluate((config) => new Promise((resolve) => {
            const host = window as unknown as { DianaWidget: new (config: unknown, id: string) => unknown };
            new host.DianaWidget({ ...config, hideWhenNoFutureDates: true, onUnavailable: resolve }, 'dianaWidgetContainer');
        }), { ...past, apiToken: 'test-token' });
        expect(reason).toBe('noFutureDates');
        await expect(diana.form).toHaveCount(0);
    });

    test('outside the display range nothing is shown', async ({ diana }) => {
        await diana.mount({ ...activityConfig, displayStartDate: '2027-06-01' });
        await expect(diana.form).toHaveCount(0);
        await diana.mount({ ...activityConfig, displayStartDate: '2027-03-01', displayEndDate: '2027-03-31' });
        await expect(diana.form).toBeVisible();
    });

    test('setSelectedDate and onDateChange connect the widget to the page', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        const seen = await page.evaluate(() => {
            const { widget } = window as unknown as { widget: { config: Record<string, unknown>; setSelectedDate(date: string): void } };
            const dates: string[] = [];
            widget.config.onDateChange = (date: string) => dates.push(date);
            widget.setSelectedDate('2027-03-14');
            return dates;
        });
        expect(seen).toEqual(['2027-03-14']);
        await expect(page.locator('.day-btn.selected')).toHaveAttribute('data-date', '2027-03-14');
    });

    test('the day picked is the day searched and shown in a timezone west of Greenwich', async ({ diana, page }) => {
        diana.mock('connections', () => ({ body: connectionsResponse('2027-03-12') }));
        await diana.mount({ ...activityConfig, timezone: 'America/New_York' });
        await page.locator('.day-btn[data-date="2027-03-12"]').click();
        await diana.search();
        expect(diana.lastRequest('connections').searchParams.get('date')).toBe('2027-03-12');
        await expect(page.locator('#activity-time')).toContainText('12.03.');
        await expect(page.locator('#activity-time')).not.toContainText('11.03.');
    });

    test('an unknown timezone falls back to Vienna, also in the search', async ({ diana }) => {
        await diana.mount({ ...activityConfig, timezone: 'Europe/Wien' });
        await expect(diana.form).toBeVisible();
        await diana.search();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('timezone')).toBe('Europe/Vienna');
        expect(params.get('activity_earliest_start_time')).toBe('08:00:00');
    });
});

test.describe('origin', () => {
    test('a preset origin is shown under its name and searched as given', async ({ diana, page }) => {
        await diana.mount({
            ...activityConfig, overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station',
            overrideUserStartLocationDisplayName: 'Linz Hauptbahnhof', disableUserStartLocationField: true,
        });
        await expect(diana.origin).toHaveValue('Linz Hauptbahnhof');
        await expect(diana.origin).toBeDisabled();
        await expect(page.getByRole('button', { name: 'Clear input' })).toBeHidden();
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('user_start_location')).toBe('Linz Hbf');
        expect(params.get('user_start_location_type')).toBe('station');
    });

    test('a preset station without a display name is searched as a station', async ({ diana }) => {
        await diana.mount({ ...activityConfig, overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station' });
        await expect(diana.origin).toHaveValue('Linz Hbf');
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('user_start_location')).toBe('Linz Hbf');
        expect(params.get('user_start_location_type')).toBe('station');
    });

    test('a place typed over a preset station is not searched as a station', async ({ diana }) => {
        await diana.mount({ ...activityConfig, overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station' });
        await diana.origin.fill('Main Street 5');
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('user_start_location')).toBe('Main Street 5');
        expect(params.get('user_start_location_type')).toBe('address');
    });

    const NAMED_PRESET = {
        overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station' as const,
        overrideUserStartLocationDisplayName: 'Linz Hauptbahnhof',
    };

    test('a place typed over a preset origin with a display name is searched as typed', async ({ diana }) => {
        await diana.mount({ ...activityConfig, ...NAMED_PRESET });
        await diana.origin.fill('Main Street 5');
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('user_start_location')).toBe('Main Street 5');
        expect(params.get('user_start_location_type')).toBe('address');
    });

    for (const { how, empty } of [
        { how: 'cleared with the button', empty: (page: Page) => page.getByRole('button', { name: 'Clear input' }).click() },
        { how: 'erased by hand', empty: (page: Page) => page.locator('#originInput').fill('') },
    ]) {
        test(`a preset origin ${how} is asked for before the search`, async ({ diana, page }) => {
            await diana.mount({ ...activityConfig, ...NAMED_PRESET });
            await expect(diana.origin).toHaveValue('Linz Hauptbahnhof');
            await empty(page);
            await expect(diana.origin).toHaveValue('');
            await diana.searchButton.click();
            await expect(page.locator('#originError')).toHaveText('Enter where you start from.');
            await expect(diana.form).toBeVisible();
            expect(diana.requests.filter((entry) => entry.endpoint === 'connections')).toEqual([]);
        });
    }

    test('a preset origin cleared in journey mode is no longer marked as found', async ({ diana, page }) => {
        await diana.mount({ ...journeyConfig, ...NAMED_PRESET });
        await expect(page.locator('#originDot')).toHaveClass(/is-resolved/);
        await page.getByRole('button', { name: 'Clear input' }).click();
        await expect(diana.origin).toHaveValue('');
        await expect(page.locator('#originDot')).not.toHaveClass(/is-resolved/);
    });

    test('a preset origin with a space between the coordinates is searched without it', async ({ diana }) => {
        await diana.mount({
            ...activityConfig, overrideUserStartLocation: '47.8131, 13.0457', overrideUserStartLocationType: 'coordinates',
        });
        await expect(diana.form).toBeVisible();
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        const params = diana.lastRequest('connections').searchParams;
        expect(params.get('user_start_location')).toBe('47.8131,13.0457');
        expect(params.get('user_start_location_type')).toBe('coordinates');
    });

    test('a locked origin stays locked after a search',async ({ diana, page }) => {
        await diana.mount({
            ...activityConfig, overrideUserStartLocation: 'Linz Hbf', overrideUserStartLocationType: 'station', disableUserStartLocationField: true,
        });
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        await page.locator('#backBtn').click();
        await expect(diana.origin).toBeDisabled();
    });

    test('the origin is remembered, unless the page switches that off', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.pickPlace(diana.origin, 'Salzburg Haupt');
        await diana.mount(activityConfig);
        await expect(diana.origin).toHaveValue('Salzburg Hauptbahnhof');
        await page.getByRole('button', { name: 'Clear input' }).click();
        await expect(page.locator('#suggestions')).toContainText('Recent');
        await diana.mount({ ...activityConfig, cacheUserStartLocation: false });
        await expect(diana.origin).toHaveValue('');
    });
});

test.describe('results', () => {
    test('ticket buttons can be switched off', async ({ diana, page }) => {
        await diana.mount({ ...activityConfig, showTicketShopButtons: false });
        await diana.search();
        await diana.outbound.click();
        await expect(page.locator('#responseBox')).toContainText('Train S3');
        await expect(page.locator('.ticket-button')).toHaveCount(0);
    });

    test('departed connections are marked for today and not requested when switched off', async ({ diana, page }) => {
        const body = connectionsResponse(TODAY);
        body.connections.to_activity.unshift(trip({ id: 9, start: `${TODAY}T05:10:00Z`, from: 'Salzburg Hauptbahnhof', to: 'Untersberg Valley Station' }));
        diana.mock('connections', () => ({ body }));
        await diana.mount(activityConfig);
        await diana.search();
        expect(diana.lastRequest('connections').searchParams.get('include_past')).toBe('true');
        await expect(page.locator('#topSlider .departed')).toHaveCount(1);
        await expect(page.locator('#topSlider .active-time')).toContainText('08:10');

        await diana.mount({ ...activityConfig, showPastConnections: false });
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();
        expect(diana.lastRequest('connections').searchParams.has('include_past')).toBe(false);
    });

    test('on-demand transit is requested when switched on', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await page.locator('.toggle-row').click();
        await expect(page.locator('#useFlexToggle')).toBeChecked();
        await diana.search();
        expect(diana.lastRequest('connections').searchParams.get('use_flex')).toBe('true');
    });

    test('a walk instead of a ride opens by itself', async ({ diana, page }) => {
        const walk = trip({ id: 1, start: `${TODAY}T07:10:00Z`, from: 'Salzburg Hauptbahnhof', to: 'Untersberg Valley Station' });
        const body = connectionsResponse(TODAY);
        body.connections.to_activity = [{ ...walk, connection_anytime: true, connection_transfers: 0, connection_elements: [{ ...walk.connection_elements![0], duration: 20 }] }];
        diana.mock('connections', () => ({ body }));
        await diana.mount(activityConfig);
        await diana.search();
        await expect(page.locator('#responseBox')).toContainText('Walk (20 min)');
        await expect(page.locator('#responseBox')).toContainText('Leave by 10:40 at the latest');
    });
});

test.describe('appearance', () => {
    const WIDE = { width: 1100, height: 900 };
    for (const [name, config, css, expected] of [
        ['470px by default', {}, '', 470],
        ['maxWidth as a number', { maxWidth: 640 }, '', 640],
        ['maxWidth "100%"', { maxWidth: '100%' }, '', 1100],
        ['--diana-max-width on the container', {}, '#dianaWidgetContainer { --diana-max-width: 600px; }', 600],
        ['an invalid maxWidth', { maxWidth: 'wide; color: red' }, '', 470],
    ] as const) {
        test(`width: ${name}`, async ({ diana, page }) => {
            await page.setViewportSize(WIDE);
            await diana.mount({ ...activityConfig, ...config }, { css });
            await expect.poll(async () => (await page.locator('#innerContainer').boundingBox())?.width).toBe(expected);
        });
    }

    test('maxHeight limits the height and keeps the search button reachable', async ({ diana, page }) => {
        await diana.mount({ ...activityConfig, maxHeight: 360 });
        await expect.poll(async () => (await diana.host.boundingBox())?.height).toBe(360);
        await diana.searchButton.scrollIntoViewIfNeeded();
        await expect(diana.searchButton).toBeInViewport();
        await page.locator('.widget-footer').first().isVisible();
    });

    test('fontFamily and theme variables reach the widget', async ({ diana, page }) => {
        await diana.mount({ ...activityConfig, fontFamily: 'Georgia, serif' }, { css: '#dianaWidgetContainer { --primary-color: rgb(1, 92, 62); }' });
        await expect(diana.searchButton).toHaveCSS('background-color', 'rgb(1, 92, 62)');
        await expect(page.locator('#originInput')).toHaveCSS('font-family', 'Georgia, serif');
    });
});

for (const { mode, config } of [{ mode: 'activity', config: activityConfig }, { mode: 'journey', config: journeyConfig }]) {
    test(`links to other sites get no access to the page in ${mode} mode`, async ({ diana }) => {
        await diana.mount(config);
        await diana.search();
        await expect(diana.host.locator('.widget-footer a[target="_new"]')).toHaveCount(3);
        await expect(diana.host.locator('a[target]:not([rel="noopener noreferrer"])')).toHaveCount(0);
    });
}

test('journey mode ignores activity options and share links', async ({ diana, page }) => {
    await diana.mount({ ...journeyConfig, dateList: ['2027-03-12'] }, { query: '?diana-share=3f2b8c1e-5d47-4a6b-9c0d-1e2f3a4b5c6d' });
    await expect(diana.form).toBeVisible();
    await expect(page.locator('.day-strip')).toBeVisible();
    expect(diana.requests).toEqual([]);
});

test.describe('an overrideActivityStartDate in the past', () => {
    const warnings = (page: Page) => {
        const texts: string[] = [];
        page.on('console', (message) => { if (message.type() === 'warning') texts.push(message.text()); });
        return texts;
    };

    test('is ignored with a warning, and the visitor picks the day', async ({ diana, page }) => {
        const logged = warnings(page);
        await diana.mount({ ...activityConfig, overrideActivityStartDate: '2027-03-01' });
        await expect(page.locator('.day-btn-calendar')).toBeVisible();
        await expect(page.locator('.locked-date')).toHaveCount(0);
        expect(logged.filter((text) => text.includes("overrideActivityStartDate '2027-03-01' is in the past"))).toHaveLength(1);
        await diana.search();
        expect(diana.lastRequest('connections').searchParams.get('date')).toBe(TODAY);
    });

    test('leaves today and later alone', async ({ diana, page }) => {
        const logged = warnings(page);
        await diana.mount({ ...activityConfig, overrideActivityStartDate: TODAY, hideOverriddenActivityStartDate: false });
        await expect(page.locator('.locked-date')).toContainText('10 March 2027');
        expect(logged).toEqual([]);
    });

    for (const { name, range } of [
        { name: 'its end date', range: { overrideActivityEndDate: '2027-03-12' } },
        { name: 'its fixed number of days', range: { activityDurationDaysFixed: 5 } },
    ]) {
        test(`is kept while the tour, by ${name}, is still under way`, async ({ diana, page }) => {
            const logged = warnings(page);
            await diana.mount({ ...multidayConfig, overrideActivityStartDate: '2027-03-08', hideOverriddenActivityStartDate: false, ...range });
            await expect(page.locator('.locked-date')).toBeVisible();
            expect(logged).toEqual([]);
        });
    }

    for (const { name, range } of [
        { name: 'an end date in the past', range: { overrideActivityEndDate: '2027-03-09' } },
        { name: 'a fixed number of days that is over', range: { activityDurationDaysFixed: 2 } },
    ]) {
        test(`with ${name} leaves the whole range to the visitor`, async ({ diana, page }) => {
            await diana.mount({ ...multidayConfig, overrideActivityStartDate: '2027-03-08', ...range });
            await expect(page.locator('.day-btn-calendar')).toBeVisible();
            await expect(page.locator('.locked-date')).toHaveCount(0);
            await diana.search();
            expect(diana.lastRequest('connections').searchParams.get('date')).toBe(TODAY);
        });
    }
});
