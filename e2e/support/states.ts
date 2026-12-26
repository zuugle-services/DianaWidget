import { activityConfig, journeyConfig, multidayConfig, SHARE_ID, type WidgetOptions } from './fixtures';
import { expect, type DianaPage } from './widget';

export interface WidgetView {
    name: string;
    config: WidgetOptions;
    /** Brings the widget into this view. */
    open(diana: DianaPage, config: WidgetOptions): Promise<void>;
    /** Console errors that belong to the view. */
    errors?: RegExp[];
}

const mounted = async (diana: DianaPage, config: WidgetOptions) => { await diana.mount(config); };

const searched = async (diana: DianaPage, config: WidgetOptions) => {
    await diana.mount(config);
    await diana.search();
};

const bothDetails = async (diana: DianaPage, config: WidgetOptions) => {
    await searched(diana, config);
    await diana.outbound.click();
    await diana.inbound.click();
    await expect(diana.page.locator('#responseBox')).toBeVisible();
    await expect(diana.page.locator('#responseBox-bottom')).toBeVisible();
};

const failedSearch = async (diana: DianaPage, config: WidgetOptions) => {
    diana.mock('connections', () => ({ status: 500, body: { code: '3001' } }));
    await diana.mount(config);
    await diana.pickPlace(diana.origin, 'Salzburg Haupt');
    await diana.searchButton.click();
    await expect(diana.formError).toBeVisible();
};

/** Everything a guest can have in front of them, for the layout and accessibility checks. */
export const VIEWS: WidgetView[] = [
    { name: 'activity form', config: activityConfig, open: mounted },
    { name: 'journey form', config: journeyConfig, open: mounted },
    { name: 'multi-day form', config: multidayConfig, open: mounted },
    { name: 'date dropdown', config: { ...activityConfig, dateList: [{ date: '2027-03-13', opens: '15:00', closes: '21:00' }] }, open: mounted },
    {
        name: 'suggestions', config: activityConfig, open: async (diana, config) => {
            await diana.mount(config);
            await diana.origin.fill('Salz');
            await expect(diana.page.locator('#suggestions .suggestion-item')).toHaveCount(2);
        },
    },
    {
        name: 'calendar', config: activityConfig, open: async (diana, config) => {
            await diana.mount(config);
            await diana.openCalendar();
        },
    },
    {
        name: 'multi-day calendar', config: multidayConfig, open: async (diana, config) => {
            await diana.mount(config);
            await diana.openCalendar();
        },
    },
    {
        name: 'menu', config: activityConfig, open: async (diana, config) => {
            await diana.mount(config);
            await diana.openMenu(diana.form);
        },
    },
    {
        name: 'help', config: activityConfig, open: async (diana, config) => {
            await diana.mount(config);
            await (await diana.openMenu(diana.form)).locator('[data-content-key="help"]').click();
            await expect(diana.help).toBeVisible();
        },
    },
    { name: 'activity results', config: activityConfig, open: searched },
    { name: 'activity details', config: activityConfig, open: bothDetails },
    { name: 'journey results', config: journeyConfig, open: searched },
    {
        name: 'shared journey', config: activityConfig, open: async (diana, config) => {
            await diana.mount(config, { query: `?diana-share=${SHARE_ID}` });
            await expect(diana.page.locator('#shareInfoBanner')).toBeVisible();
            await expect(diana.page.locator('#resultsSkeleton')).toBeHidden();
        },
    },
    {
        name: 'departure point dialog', config: activityConfig, open: async (diana, config) => {
            await diana.mount(config, { query: `?diana-share=${SHARE_ID}` });
            await diana.page.getByRole('button', { name: 'Change' }).click();
            await expect(diana.page.locator('#shareOriginOverlay')).toBeVisible();
        },
    },
    { name: 'error', config: activityConfig, open: failedSearch, errors: [/Search error/, /Widget Error/, /Failed to load resource/] },
];
