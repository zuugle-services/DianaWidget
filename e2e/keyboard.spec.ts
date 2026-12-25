import type { Page } from '@playwright/test';
import { activityConfig, journeyConfig, SHARE_ID, TODAY } from './support/fixtures';
import { expect, test } from './support/widget';

/** Short name of the focused control inside the widget ("" when focus is elsewhere). */
const focused = (page: Page) => page.evaluate(() => {
    const element = document.getElementById('dianaWidgetContainer')!.shadowRoot!.activeElement as HTMLElement | null;
    if (!element) return '';
    return element.id || element.dataset.date || element.dataset.action || element.dataset.index
        || element.className.toString().split(' ')[0] || element.getAttribute('href') || element.tagName;
});

/** Puts the starting point for Tab at the beginning of the page, wherever the last click was. */
const startAtTop = (page: Page) => page.evaluate(() => { document.body.tabIndex = -1; document.body.focus(); });

/** Tabs from the start of the page through the widget and returns the controls in order. */
async function tabThrough(page: Page): Promise<string[]> {
    await startAtTop(page);
    const order: string[] = [];
    for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab');
        const name = await focused(page);
        if (!name) break;
        order.push(name);
    }
    return order;
}

/** Whether the focused control looks different from its unfocused self. */
const focusIsVisible = (page: Page) => page.evaluate(() => {
    const root = document.getElementById('dianaWidgetContainer')!.shadowRoot!;
    const element = root.activeElement as HTMLElement;
    // The switch draws its focus ring on the slider next to the invisible checkbox.
    const drawn = element.id === 'useFlexToggle' ? element.nextElementSibling as HTMLElement : element;
    const look = () => {
        const style = getComputedStyle(drawn);
        return [style.outlineStyle === 'none' ? '' : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`, style.boxShadow, style.borderColor, style.backgroundColor].join('|');
    };
    drawn.style.transition = 'none';
    const withFocus = look();
    element.blur();
    const without = look();
    element.focus();
    return withFocus !== without;
});

test.describe('tab order', () => {
    test('reaches every control of the activity form, each with a visible focus', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        expect(await tabThrough(page)).toEqual([
            'menu-btn-dots', 'originInput', 'currentLocationBtn',
            '2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16', 'calendar',
            'useFlexToggle', 'searchBtn', 'https://zuugle-services.com',
        ]);
        await startAtTop(page);
        for (let i = 0; i < 14; i++) {
            await page.keyboard.press('Tab');
            expect(await focusIsVisible(page), `focus on ${await focused(page)}`).toBe(true);
        }
    });

    test('reaches every control of the journey form', async ({ diana, page }) => {
        await diana.mount(journeyConfig);
        const order = await tabThrough(page);
        // A time field has several parts, each a tab stop of its own.
        expect([...new Set(order)]).toEqual([
            'menu-btn-dots', 'originInput', 'currentLocationBtn', 'destinationInput', 'destinationLocationBtn', 'swapLocationsBtn',
            '2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16', 'calendar',
            'journey-time-mode-btn', 'journeyTimeInput', 'useFlexToggle', 'searchBtn', 'https://zuugle-services.com',
        ]);
    });

    test('reaches the time slots, both trips and the paging on the results page', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.search();
        const order = await tabThrough(page);
        expect(order).toEqual(expect.arrayContaining(['backBtn', 'menu-btn-dots', 'topEarlierBtn', '0', '1', '2', 'collapsible-header', 'bottomLaterBtn']));
        expect(order.filter((name) => name === 'collapsible-header')).toHaveLength(2);
    });
});

test('the whole search works without a mouse', async ({ diana, page }) => {
    await diana.mount(activityConfig);
    await diana.origin.focus();
    await page.keyboard.type('Salz');
    await expect(page.locator('#suggestions .suggestion-item')).toHaveCount(2);
    await page.keyboard.press('ArrowDown');
    await expect(diana.origin).toHaveAttribute('aria-activedescendant', 'suggestions-option-0');
    await page.keyboard.press('Enter');
    await expect(diana.origin).toHaveValue('Salzburg Hauptbahnhof');
    await expect(diana.origin).toBeFocused();
    await diana.searchButton.focus();
    await page.keyboard.press('Enter');
    await expect(diana.results).toBeVisible();
    await page.locator('#topSlider button[data-index="2"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#topSlider .active-time')).toContainText('09:10');
    await diana.outbound.locator('.collapsible-header').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#responseBox')).toBeVisible();
});

test('opened trip details can be closed again with the keyboard', async ({ diana, page }) => {
    test.fail(true, 'The header that opened them disappears and takes the focus with it.');
    await diana.mount(activityConfig);
    await diana.search();
    await diana.outbound.locator('.collapsible-header').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#responseBox')).toBeVisible();
    expect(await focused(page), 'focus stays in the widget').not.toBe('');
    await page.keyboard.press('Enter');
    await expect(page.locator('#responseBox')).toBeHidden();
});

test('the page that opens takes the focus with it', async ({ diana, page }) => {
    test.fail(true, 'Focus falls back to the host page.');
    await diana.mount(activityConfig);
    await diana.pickPlace(diana.origin, 'Salzburg Haupt');
    await diana.searchButton.focus();
    await page.keyboard.press('Enter');
    await expect(diana.results).toBeVisible();
    await expect.poll(() => focused(page), { timeout: 2_000 }).not.toBe('');
});

test('Escape closes the suggestions and keeps the text', async ({ diana, page }) => {
    await diana.mount(activityConfig);
    await diana.origin.fill('Salz');
    await expect(page.locator('#suggestions .suggestion-item')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('#suggestions')).toBeHidden();
    await expect(diana.origin).toHaveValue('Salz');
    await expect(diana.origin).toBeFocused();
});

test.describe('calendar', () => {
    test('traps Tab, moves with the arrows, and Escape returns to its button', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        const opener = page.locator('.day-btn-calendar');
        await opener.focus();
        await page.keyboard.press('Enter');
        await expect(diana.calendar.locator(`[data-date="${TODAY}"]`)).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(diana.calendar.locator('[data-date="2027-03-17"]')).toBeFocused();
        await page.keyboard.press('PageDown');
        await expect(diana.calendar.locator('[data-date="2027-04-17"]')).toBeFocused();
        for (let i = 0; i < 12; i++) {
            await page.keyboard.press('Tab');
            expect(await page.evaluate(() => !!document.getElementById('dianaWidgetContainer')!.shadowRoot!.activeElement?.closest('.calendar-dialog'))).toBe(true);
        }
        await page.keyboard.press('Escape');
        await expect(diana.calendar).toBeHidden();
        await expect(opener).toBeFocused();
    });

    test('Apply returns the focus to the date field', async ({ diana, page }) => {
        test.fail(true, 'The day buttons are drawn anew after the focus was returned.');
        await diana.mount(activityConfig);
        await page.locator('.day-btn-calendar').focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        await diana.calendar.getByRole('button', { name: 'Apply' }).focus();
        await page.keyboard.press('Enter');
        await expect(diana.calendar).toBeHidden();
        await expect(page.locator('.day-btn-calendar')).toBeFocused();
    });
});

test.describe('menu', () => {
    test('tells whether it is open', async ({ diana }) => {
        test.fail(true, 'The button has no aria-expanded.');
        await diana.mount(activityConfig);
        const button = diana.form.locator('.menu-btn-dots');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await button.click();
        await expect(button).toHaveAttribute('aria-expanded', 'true');
    });

    test('Escape closes it and returns to the button', async ({ diana, page }) => {
        test.fail(true, 'Escape does nothing.');
        await diana.mount(activityConfig);
        const button = diana.form.locator('.menu-btn-dots');
        await button.focus();
        await page.keyboard.press('Enter');
        const menu = diana.form.locator('.menu-dropdown');
        await expect(menu).toBeVisible();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(button).toBeFocused();
    });

    test('a disabled entry is not a tab stop', async ({ diana, page }) => {
        test.fail(true, 'It is a link that only looks disabled.');
        await diana.mount(activityConfig);
        await diana.openMenu(diana.form);
        const order = await tabThrough(page);
        expect(order).not.toContain('share');
    });
});

test.describe('departure point dialog', () => {
    test('keeps Tab inside, and Escape returns to its button', async ({ diana, page }) => {
        test.fail(true, 'Tab leaves the dialog and the focus is not returned.');
        await diana.mount(activityConfig, { query: `?diana-share=${SHARE_ID}` });
        const opener = page.getByRole('button', { name: 'Change' });
        await opener.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#shareOriginInput')).toBeFocused();
        for (let i = 0; i < 6; i++) {
            await page.keyboard.press('Tab');
            expect(await page.evaluate(() => !!document.getElementById('dianaWidgetContainer')!.shadowRoot!.activeElement?.closest('.share-origin-dialog')), `Tab ${i + 1}`).toBe(true);
        }
        await page.keyboard.press('Escape');
        await expect(page.locator('#shareOriginOverlay')).toBeHidden();
        await expect(opener).toBeFocused();
    });
});
