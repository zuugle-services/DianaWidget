import { test as base, expect, type Locator, type Page, type Request, type Route } from '@playwright/test';
import {
    NOW, SHARE_ID, connectionsResponse, journeyResponse, shareResponse, suggestionsFor, TODAY, type WidgetOptions,
} from './fixtures';

export { expect };

export type Endpoint =
    | 'address-autocomplete' | 'reverse-geocode' | 'connections' | 'journey' | 'generate-ticketshop-link' | 'share' | 'share-create';

interface Reply {
    status?: number;
    /** JSON body; a string is sent as it is. */
    body?: unknown;
}

type Handler = (request: Request, url: URL, route: Route) => Reply | null | Promise<Reply | null>;

export interface MountOptions {
    /** Query string of the host page, e.g. "?diana-share=..." */
    query?: string;
    /** CSS for the host page. */
    css?: string;
}

function endpointOf(request: Request, url: URL): Endpoint | null {
    const path = url.pathname.replace('/api/', '');
    if (path === 'share/' && request.method() === 'POST') return 'share-create';
    if (/^share\/[^/]+\/$/.test(path)) return 'share';
    return ['address-autocomplete', 'reverse-geocode', 'connections', 'journey', 'generate-ticketshop-link'].includes(path)
        ? path as Endpoint
        : null;
}

/** The widget on the test page, with a mocked API and a fixed clock. */
export class DianaPage {
    readonly page: Page;
    /** Every API request so far, in order. */
    readonly requests: { endpoint: Endpoint; url: URL; request: Request }[] = [];
    private problems: string[] = [];
    private expectedErrors: RegExp[] = [];

    private handlers: Record<Endpoint, Handler> = {
        'address-autocomplete': (_request, url) => ({ body: suggestionsFor(url.searchParams.get('q') ?? '') }),
        'reverse-geocode': () => ({ body: suggestionsFor('Salzburg Hauptbahnhof') }),
        connections: (_request, url) => {
            const date = url.searchParams.get('date') ?? TODAY;
            const days = Number(url.searchParams.get('activity_duration_days') ?? 1);
            const end = days > 1 ? new Date(Date.parse(date) + (days - 1) * 86_400_000).toISOString().slice(0, 10) : null;
            return { body: connectionsResponse(date, end) };
        },
        journey: () => ({ body: journeyResponse(TODAY) }),
        'generate-ticketshop-link': () => ({ body: { ticketshop_url: 'https://tickets.example.org/shop', ticketshop_links: [] } }),
        share: () => ({ body: shareResponse(TODAY) }),
        'share-create': () => ({ status: 201, body: { shareId: SHARE_ID } }),
    };

    constructor(page: Page) {
        this.page = page;
    }

    /** The element customers put on their page. */
    get host(): Locator { return this.page.locator('#dianaWidgetContainer'); }
    get form(): Locator { return this.page.locator('#formPage'); }
    get results(): Locator { return this.page.locator('#resultsPage'); }
    get help(): Locator { return this.page.locator('#contentPage'); }
    get origin(): Locator { return this.page.locator('#originInput'); }
    get destination(): Locator { return this.page.locator('#destinationInput'); }
    get searchButton(): Locator { return this.page.locator('#searchBtn'); }
    get outbound(): Locator { return this.page.locator('#collapsibleToActivity'); }
    get inbound(): Locator { return this.page.locator('#collapsibleFromActivity'); }
    get calendar(): Locator { return this.page.locator('.calendar-dialog'); }
    get formError(): Locator { return this.page.locator('#formErrorContainer'); }
    get resultsError(): Locator { return this.page.locator('#resultsErrorContainer'); }

    async prepare(): Promise<void> {
        await this.page.clock.setFixedTime(new Date(NOW));
        this.page.on('pageerror', (error) => this.problems.push(`uncaught: ${error.message}`));
        this.page.on('console', (message) => {
            if (message.type() === 'error') this.problems.push(`console.error: ${message.text()}`);
        });
        await this.page.route(() => true, (route) => this.handle(route));
    }

    private async handle(route: Route): Promise<void> {
        const request = route.request();
        const url = new URL(request.url());
        if (url.hostname !== '127.0.0.1') {
            this.problems.push(`request outside the mock: ${request.url()}`);
            await route.abort();
            return;
        }
        if (!url.pathname.startsWith('/api/')) {
            await route.continue();
            return;
        }
        const endpoint = endpointOf(request, url);
        if (!endpoint) {
            this.problems.push(`unknown endpoint: ${request.method()} ${url.pathname}`);
            await route.fulfill({ status: 404, json: {} });
            return;
        }
        this.requests.push({ endpoint, url, request });
        const reply = await this.handlers[endpoint](request, url, route);
        if (!reply) return; // The handler dealt with the route itself.
        await route.fulfill({
            status: reply.status ?? 200,
            contentType: 'application/json',
            body: typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {}),
        }).catch(() => undefined); // The page may be gone by the time a delayed answer arrives.
    }

    /** Replaces the answer of one endpoint. */
    mock(endpoint: Endpoint, handler: Handler): void {
        this.handlers[endpoint] = handler;
    }

    /** Lets an endpoint fail like a lost connection. */
    mockNetworkFailure(endpoint: Endpoint): void {
        this.mock(endpoint, async (_request, _url, route) => {
            await route.abort('connectionrefused');
            return null;
        });
    }

    /** Holds an endpoint's answers back until the returned function is called. */
    delay(endpoint: Endpoint): () => void {
        const original = this.handlers[endpoint];
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        this.mock(endpoint, async (...args) => {
            await gate;
            return original(...args);
        });
        return release;
    }

    lastRequest(endpoint: Endpoint): URL {
        const match = this.requests.filter((entry) => entry.endpoint === endpoint).at(-1);
        if (!match) throw new Error(`No request to ${endpoint}`);
        return match.url;
    }

    /** Names the console errors a test provokes on purpose; anything else still fails it. */
    expectConsoleErrors(...patterns: RegExp[]): void {
        this.expectedErrors.push(...patterns);
    }

    unexpectedProblems(): string[] {
        return this.problems.filter((problem) => !this.expectedErrors.some((pattern) => pattern.test(problem)));
    }

    /** Opens the host page without the widget. */
    async openPage({ query = '', css }: MountOptions = {}): Promise<void> {
        await this.page.goto(`/${query}`);
        if (css) await this.page.addStyleTag({ content: css });
    }

    /** Opens the host page and creates the widget on it. */
    async mount(config: WidgetOptions, options: MountOptions = {}): Promise<void> {
        await this.openPage(options);
        await this.page.evaluate((widgetConfig) => {
            const host = window as unknown as { DianaWidget: new (config: unknown, id: string) => unknown; widget: unknown };
            host.widget = new host.DianaWidget(widgetConfig, 'dianaWidgetContainer');
        }, { apiToken: 'test-token', apiBaseUrl: `${new URL(this.page.url()).origin}/api`, ...config });
    }

    /** Types into a route field and picks the first suggestion. */
    async pickPlace(field: Locator, query: string): Promise<void> {
        await field.fill(query);
        const listId = await field.getAttribute('aria-controls');
        await this.page.locator(`#${listId} .suggestion-item`).first().click();
        await expect(field).toHaveAttribute('data-lat', /\d/);
    }

    /** Fills the form of either mode and waits for the results. */
    async search(): Promise<void> {
        await this.pickPlace(this.origin, 'Salzburg Haupt');
        if (await this.destination.count()) await this.pickPlace(this.destination, 'Hallstatt');
        await this.searchButton.click();
        await expect(this.results).toBeVisible();
    }

    async openMenu(page: Locator): Promise<Locator> {
        await page.locator('.menu-btn-dots').click();
        const menu = page.locator('.menu-dropdown');
        await expect(menu).toBeVisible();
        return menu;
    }

    async openCalendar(): Promise<void> {
        await this.page.locator('.day-btn-calendar').click();
        await expect(this.calendar).toBeVisible();
    }
}

export const test = base.extend<{ diana: DianaPage }>({
    diana: async ({ page }, use) => {
        const diana = new DianaPage(page);
        await diana.prepare();
        await use(diana);
        expect(diana.unexpectedProblems(), 'errors in the browser').toEqual([]);
    },
});
