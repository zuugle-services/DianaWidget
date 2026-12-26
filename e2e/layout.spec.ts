import type { Page } from '@playwright/test';
import { activityConfig, journeyConfig } from './support/fixtures';
import { VIEWS } from './support/states';
import { expect, test } from './support/widget';

const VIEWPORTS = [
    { width: 320, height: 568 },
    { width: 360, height: 740 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
];

/** Boxes that are wider than they may be: the page, the host element and the widget's own pages. */
function overflowing(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const host = document.getElementById('dianaWidgetContainer')!;
        const boxes: [string, Element][] = [['page', document.documentElement], ['host element', host]];
        ['#innerContainer', '.modal-page.active', '.modal-page.active .modal-body', '.results-content-area', '.widget-header', '.calendar-dialog', '.share-origin-dialog']
            .forEach((selector) => host.shadowRoot!.querySelectorAll(selector).forEach((element) => boxes.push([selector, element])));
        return boxes
            .filter(([, element]) => element.scrollWidth > element.clientWidth)
            .map(([name, element]) => `${name}: ${element.scrollWidth} > ${element.clientWidth}`);
    });
}

/** Visible controls that are too small to tap (WCAG 2.2, 2.5.8) or partly outside the widget. */
function badControls(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const host = document.getElementById('dianaWidgetContainer')!;
        const frame = host.shadowRoot!.querySelector('#innerContainer')!.getBoundingClientRect();
        const problems: string[] = [];
        // The on-demand switch is tapped through its row; links within text are exempt (footer, notices).
        const controls = 'button, select, input:not([type="hidden"]):not([type="checkbox"]), .toggle-row, .menu-dropdown-item, .ticket-button, .collapsible-header, .suggestion-item';
        host.shadowRoot!.querySelectorAll<HTMLElement>(controls).forEach((control) => {
            if (!control.checkVisibility({ visibilityProperty: true })) return;
            // The header of an opened trip is only there for the keyboard; a finger closes it on the whole box.
            if (control.matches('.expanded > .collapsible-header')) return;
            const box = control.getBoundingClientRect();
            const name = `${control.tagName.toLowerCase()}${control.id ? `#${control.id}` : ''}.${control.className} "${(control.getAttribute('aria-label') ?? control.textContent ?? '').trim().slice(0, 30)}"`;
            if (box.width < 24 || box.height < 24) problems.push(`too small (${box.width.toFixed(1)}x${box.height.toFixed(1)}): ${name}`);
            // The time slots scroll sideways on purpose.
            if (!control.closest('.slider') && (box.left < frame.left - 0.5 || box.right > frame.right + 0.5)) problems.push(`cut off: ${name}`);
        });
        return problems;
    });
}

for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}x${viewport.height}`, () => {
        test.use({ viewport });
        for (const view of VIEWS) {
            test(`${view.name}: nothing overflows and every control can be tapped`, async ({ diana, page }) => {
                diana.expectConsoleErrors(...view.errors ?? []);
                await view.open(diana, view.config);
                expect(await overflowing(page), 'horizontal overflow').toEqual([]);
                expect(await badControls(page), 'controls').toEqual([]);
            });
        }

        test('the search button is reachable and not covered', async ({ diana }) => {
            await diana.mount(activityConfig);
            await diana.searchButton.scrollIntoViewIfNeeded();
            await expect(diana.searchButton).toBeInViewport({ ratio: 1 });
            await diana.searchButton.click({ trial: true });
        });
    });
}

test.describe('all languages at 320px', () => {
    test.use({ viewport: VIEWPORTS[0] });
    for (const language of ['EN', 'DE', 'FR', 'IT', 'ES', 'TH']) {
        test(`${language}: labels of the main buttons are not cut off`, async ({ diana, page }) => {
            const cutOff = () => page.evaluate(() => {
                const root = document.getElementById('dianaWidgetContainer')!.shadowRoot!;
                return [...root.querySelectorAll<HTMLElement>('.btn-label, .journey-time-mode-btn, .calendar-btn, .ticket-button, .share-origin-change-btn')]
                    .filter((element) => element.checkVisibility() && element.scrollWidth > element.clientWidth + 1)
                    .map((element) => `${element.className}: "${element.textContent?.trim()}" ${element.scrollWidth} > ${element.clientWidth}`);
            });
            await diana.mount({ ...journeyConfig, language });
            expect(await cutOff(), 'journey form').toEqual([]);
            expect(await overflowing(page)).toEqual([]);
            await diana.openCalendar();
            expect(await cutOff(), 'calendar').toEqual([]);

            await diana.mount({ ...activityConfig, language, cacheUserStartLocation: false });
            expect(await cutOff(), 'activity form').toEqual([]);
            await diana.search();
            await diana.outbound.click();
            await diana.inbound.click();
            expect(await cutOff(), 'details').toEqual([]);
            expect(await overflowing(page)).toEqual([]);
        });
    }
});

test('a long name does not widen the widget', async ({ diana, page }) => {
    await page.setViewportSize(VIEWPORTS[0]);
    const long = 'Donaudampfschifffahrtsgesellschaftskapitänswanderung-über-die-Hochalpenstraße with a very long subtitle';
    await diana.mount({ ...activityConfig, activityName: long, activityStartLocationDisplayName: long, activityEndLocationDisplayName: long });
    expect(await overflowing(page), 'form').toEqual([]);
    await diana.search();
    await diana.outbound.click();
    expect(await overflowing(page), 'results').toEqual([]);
});
