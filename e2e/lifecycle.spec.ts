import type { Page } from '@playwright/test';
import { activityConfig, journeyConfig, multidayConfig, SHARE_ID, TODAY, type WidgetOptions } from './support/fixtures';
import { expect, test, type DianaPage } from './support/widget';

/** Removing a widget, creating another one, and several widgets on one page. */

const SHARED = { query: `?diana-share=${SHARE_ID}` };

interface HostWindow {
    DianaWidget: new (config: unknown, id: string) => unknown;
    widget: { destroy(): void; setSelectedDate(date: string): void };
}

const destroy = (page: Page) => page.evaluate(() => (window as unknown as HostWindow).widget.destroy());

/** Creates a widget on the open page, in a container of its own if there is none with that id yet. */
async function create(diana: DianaPage, config: WidgetOptions, id: string): Promise<void> {
    await diana.page.evaluate(({ config, id }) => {
        if (!document.getElementById(id)) {
            const container = document.createElement('div');
            container.id = id;
            document.body.appendChild(container);
        }
        const host = window as unknown as HostWindow;
        host.widget = new host.DianaWidget(config, id) as HostWindow['widget'];
    }, { config: { apiToken: 'test-token', apiBaseUrl: `${new URL(diana.page.url()).origin}/api`, ...config }, id });
}

/** Long enough for a released answer to reach the page. */
const arrive = (diana: DianaPage) => diana.page.waitForTimeout(500);

const isEmpty = (diana: DianaPage) => diana.host.evaluate((host) => host.childNodes.length + host.shadowRoot!.childNodes.length === 0);

test.describe('destroy()', () => {
    for (const { name, config } of [
        { name: 'activity mode', config: { ...activityConfig, maxWidth: 640, maxHeight: 700 } },
        { name: 'journey mode', config: journeyConfig },
        { name: 'a tour of several days', config: multidayConfig },
    ]) {
        test(`leaves nothing of ${name} behind, and a new widget works in the same container`, async ({ diana, page }) => {
            // Counts what the bundle (not Playwright) registers on the page itself; listeners inside
            // the widget go with its elements.
            await page.addInitScript(() => {
                const active = new Set<string>();
                (window as unknown as { __listeners: Set<string> }).__listeners = active;
                let count = 0;
                for (const target of [document, window]) {
                    const add = target.addEventListener.bind(target) as (type: string, listener: EventListener, options?: AddEventListenerOptions) => void;
                    target.addEventListener = (type: string, listener: unknown, options?: unknown) => {
                        const key = `${type} ${count++}`;
                        if (new Error().stack!.includes('DianaWidget.bundle')) active.add(key);
                        (options as AddEventListenerOptions | undefined)?.signal?.addEventListener('abort', () => active.delete(key));
                        add(type, listener as EventListener, options as AddEventListenerOptions);
                    };
                }
            });
            const registered = () => page.evaluate(() => (window as unknown as { __listeners: Set<string> }).__listeners.size);
            const styles = () => page.locator('body > style').count();
            await diana.openPage();
            const before = { listeners: await registered(), styles: await styles() };

            await create(diana, config, 'dianaWidgetContainer');
            await diana.search();
            expect(await registered()).toBeGreaterThan(before.listeners);
            await destroy(page);
            expect(await isEmpty(diana)).toBe(true);
            expect(await diana.host.evaluate((host) => host.style.cssText)).toBe('');
            expect({ listeners: await registered(), styles: await styles() }).toEqual(before);

            // Calling it again, or using the old widget, does nothing.
            await page.evaluate((date) => {
                const { widget } = window as unknown as HostWindow;
                widget.destroy();
                widget.setSelectedDate(date);
            }, TODAY);
            expect(await isEmpty(diana)).toBe(true);

            await create(diana, activityConfig, 'dianaWidgetContainer');
            await expect(diana.origin).toBeVisible();
            await diana.search();
            await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
        });
    }

    for (const { name, endpoint, start } of [
        { name: 'a search', endpoint: 'connections' as const, start: async (diana: DianaPage) => {
            await diana.mount(activityConfig);
            await diana.pickPlace(diana.origin, 'Salzburg Haupt');
            await diana.searchButton.click();
        } },
        { name: 'earlier trips', endpoint: 'connections' as const, start: async (diana: DianaPage) => {
            await diana.page.getByRole('button', { name: 'Load earlier' }).click();
        } },
        { name: 'suggestions', endpoint: 'address-autocomplete' as const, start: async (diana: DianaPage) => {
            await diana.mount(activityConfig);
            await diana.origin.fill('Hallein');
        } },
        { name: 'a ticket link', endpoint: 'generate-ticketshop-link' as const, start: async (diana: DianaPage) => {
            await diana.outbound.click();
            await diana.page.locator('#responseBox').getByRole('button', { name: /Buy Ticket/ }).click();
        } },
        { name: 'a new share link', endpoint: 'share-create' as const, start: async (diana: DianaPage) => {
            await (await diana.openMenu(diana.results)).getByText('Share').click();
        } },
        { name: 'the address of the current location', endpoint: 'reverse-geocode' as const, start: async (diana: DianaPage) => {
            await diana.mount(activityConfig);
            await diana.page.getByRole('button', { name: 'Use current location' }).click();
        } },
        { name: 'a shared journey', endpoint: 'share' as const, start: (diana: DianaPage) => diana.mount(activityConfig, SHARED) },
        { name: 'the connections of a shared journey', endpoint: 'connections' as const, start: (diana: DianaPage) => diana.mount(activityConfig, SHARED) },
    ]) {
        for (const { outcome, status } of [{ outcome: 'arriving', status: 200 }, { outcome: 'refused (session expired)', status: 401 }, { outcome: 'failing', status: 500 }]) {
            test(`${name} ${outcome} afterwards changes nothing`, async ({ diana, page, context }) => {
                diana.expectConsoleErrors(/Failed to load resource/, /Suggestions error/, /The API answered 401/);
                await context.grantPermissions(['geolocation']);
                await context.setGeolocation({ latitude: 47.8131, longitude: 13.0457 });
                await page.addInitScript(() => {
                    const host = window as unknown as { __left: string[] };
                    host.__left = [];
                    window.open = (url) => { host.__left.push(`opened ${String(url)}`); return null; };
                    Object.defineProperty(navigator, 'share', { value: async () => { host.__left.push('shared'); } });
                });
                if (['earlier trips', 'a ticket link', 'a new share link'].includes(name)) {
                    await diana.mount(activityConfig);
                    await diana.search();
                }
                const answer = diana.handlerOf(endpoint);
                if (status !== 200) diana.mock(endpoint, () => ({ status, body: { code: '3001' } }));
                else diana.mock(endpoint, answer);
                const release = diana.delay(endpoint);
                const sent = diana.requests.length;
                await start(diana);
                await expect.poll(() => diana.requests.slice(sent).some((entry) => entry.endpoint === endpoint)).toBe(true);
                const address = page.url();
                const stored = await page.evaluate(() => JSON.stringify(localStorage));
                await destroy(page);
                release();
                await arrive(diana);
                expect(await isEmpty(diana)).toBe(true);
                expect(page.url()).toBe(address);
                expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(stored);
                expect(await page.evaluate(() => (window as unknown as { __left: string[] }).__left)).toEqual([]);
            });
        }
    }

    test('right after creating the widget keeps the container empty', async ({ diana, page }) => {
        await diana.openPage();
        await page.evaluate((config) => {
            const host = window as unknown as HostWindow;
            (new host.DianaWidget(config, 'dianaWidgetContainer') as HostWindow['widget']).destroy();
        }, { ...activityConfig, apiToken: 'test-token' });
        await arrive(diana);
        expect(await isEmpty(diana)).toBe(true);
    });

    test('a menu page that was about to open does not', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        const menu = await diana.openMenu(diana.form);
        await menu.locator('[data-content-key]').first().evaluate((item: HTMLElement) => {
            item.click();
            (window as unknown as HostWindow).widget.destroy();
        });
        await arrive(diana);
        expect(await isEmpty(diana)).toBe(true);
    });

    test('a lookup that was about to start does not', async ({ diana, page }) => {
        await diana.mount(activityConfig);
        await diana.origin.evaluate((input: HTMLInputElement) => {
            input.value = 'Hallein';
            input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            (window as unknown as HostWindow).widget.destroy();
        });
        await arrive(diana);
        expect(diana.requests).toEqual([]);
    });

    test('lets the next widget open the share link', async ({ diana, page }) => {
        await diana.mount(activityConfig, SHARED);
        await expect(diana.results).toBeVisible();
        await destroy(page);
        await create(diana, activityConfig, 'dianaWidgetContainer');
        await expect(diana.results).toBeVisible();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
    });
});

test.describe('several widgets on a page with a share link', () => {
    const second = (page: Page) => page.locator('#second');

    test('only the first one opens it', async ({ diana, page }) => {
        await diana.openPage(SHARED);
        await create(diana, activityConfig, 'first');
        await create(diana, { ...activityConfig, activityName: 'Another Activity' }, 'second');
        await expect(page.locator('#first').locator('#resultsPage')).toBeVisible();
        await expect(page.locator('#first').locator('#topSlider button[data-index]')).toHaveCount(3);
        await expect(second(page).locator('#formPage')).toBeVisible();
        await expect(second(page).locator('#formPage .widget-header-heading')).toHaveText('Another Activity');
        expect(diana.requests.filter(({ endpoint }) => endpoint === 'share')).toHaveLength(1);
    });

    for (const { name, config } of [
        { name: 'does not open share links', config: { ...activityConfig, allowShareView: false } },
        { name: 'is in journey mode', config: journeyConfig },
        { name: 'is outside its display period', config: { ...activityConfig, displayEndDate: '2027-01-01' } },
    ]) {
        test(`the second one opens it when the first one ${name}`, async ({ diana, page }) => {
            await diana.openPage(SHARED);
            await create(diana, config, 'first');
            await create(diana, activityConfig, 'second');
            await expect(second(page).locator('#resultsPage')).toBeVisible();
            await expect(second(page).locator('#topSlider button[data-index]')).toHaveCount(3);
        });
    }

    test('a widget whose container the page has removed no longer counts', async ({ diana, page }) => {
        await diana.openPage(SHARED);
        await create(diana, activityConfig, 'first');
        await expect(page.locator('#first').locator('#resultsPage')).toBeVisible();
        await page.evaluate(() => document.getElementById('first')!.remove());
        await create(diana, activityConfig, 'second');
        await expect(second(page).locator('#resultsPage')).toBeVisible();
    });
});
