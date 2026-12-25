import { journeyConfig, TODAY } from './support/fixtures';
import { expect, test } from './support/widget';

test.describe('journey mode', () => {
    test('plans a trip from A to B and back to the form', async ({ diana, page }) => {
        await diana.mount(journeyConfig);
        await expect(diana.form.locator('.widget-header-heading')).toHaveText('Plan your journey');
        await expect(page.locator('#journeyTimeInput')).toHaveValue('07:00');

        await diana.pickPlace(diana.origin, 'Salzburg Haupt');
        await diana.pickPlace(diana.destination, 'Hallstatt');
        await page.locator('#journeyTimeInput').fill('07:30');
        await diana.searchButton.click();
        await expect(diana.results).toBeVisible();

        const params = diana.lastRequest('journey').searchParams;
        expect(params.get('from_location')).toBe('47.8131,13.0457');
        expect(params.get('to_location')).toBe('47.5622,13.6487');
        expect(diana.requests.some(({ endpoint }) => endpoint === 'connections')).toBe(false);

        await expect(page.locator('#journeyRouteSummary')).toContainText('Salzburg Hauptbahnhof');
        await expect(page.locator('#journeyRouteSummary')).toContainText('depart from 07:30');
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        await expect(page.locator('#topSlider .active-time')).toContainText('08:10 - 09:45');
        await expect(page.locator('#bottomSlider')).toBeHidden();
        await expect(page.locator('#activity-time')).toBeHidden();

        const details = page.locator('#responseBox');
        await expect(details).toContainText('Train S3');
        await expect(details.getByRole('button', { name: /Buy Ticket/ })).toBeVisible();

        await page.locator('#backBtn').click();
        await expect(diana.form).toBeVisible();
        await expect(diana.destination).toHaveValue('Hallstatt Markt');
    });

    test('swaps start and destination', async ({ diana, page }) => {
        await diana.mount(journeyConfig);
        await diana.pickPlace(diana.origin, 'Salzburg Haupt');
        await diana.pickPlace(diana.destination, 'Hallstatt');
        await page.getByRole('button', { name: 'Swap start and destination' }).click();
        await expect(diana.origin).toHaveValue('Hallstatt Markt');
        await expect(diana.destination).toHaveValue('Salzburg Hauptbahnhof');
    });

    test('searches by arrival time', async ({ diana, page }) => {
        await diana.mount(journeyConfig);
        await page.getByRole('radio', { name: 'Arrive' }).click();
        await page.locator('#journeyTimeInput').fill('10:00');
        await diana.search();
        await expect(page.locator('#journeyRouteSummary')).toContainText('arrive by 10:00');
        expect(diana.lastRequest('journey').search).toContain(TODAY);
    });

    test('refuses the same place at both ends and an arrival in the past', async ({ diana, page }) => {
        await diana.mount(journeyConfig);
        await diana.pickPlace(diana.origin, 'Hallstatt');
        await diana.pickPlace(diana.destination, 'Hallstatt');
        await diana.searchButton.click();
        await expect(page.locator('#destinationError')).toContainText('Start and destination are the same');

        await diana.pickPlace(diana.destination, 'Salzburg Haupt');
        await page.getByRole('radio', { name: 'Arrive' }).click();
        await page.locator('#journeyTimeInput').fill('06:00');
        await diana.searchButton.click();
        await expect(page.locator('#journeyTimeError')).toContainText('already passed');
        expect(diana.requests.some(({ endpoint }) => endpoint === 'journey')).toBe(false);
    });

    test('a fixed destination and the presets are shown', async ({ diana, page }) => {
        await diana.mount({
            ...journeyConfig,
            journeyTitle: 'Getting to Hallstatt', journeyDate: '2027-03-12', journeyTime: '09:15', journeyArriveBy: true,
            overrideUserDestinationLocation: '47.5622,13.6487', overrideUserDestinationLocationType: 'coordinates',
            overrideUserDestinationLocationDisplayName: 'Hallstatt Markt', disableUserDestinationLocationField: true,
        });
        await expect(diana.form.locator('.widget-header-heading')).toHaveText('Getting to Hallstatt');
        await expect(page.locator('.route-fixed-name')).toContainText('Hallstatt Markt');
        await expect(diana.destination).toBeHidden();
        await expect(page.getByRole('button', { name: 'Swap start and destination' })).toHaveCount(0);
        await expect(page.locator('.day-btn.selected')).toHaveAttribute('data-date', '2027-03-12');
        await expect(page.locator('#journeyTimeInput')).toHaveValue('09:15');
        await expect(page.getByRole('radio', { name: 'Arrive' })).toBeChecked();
    });
});
