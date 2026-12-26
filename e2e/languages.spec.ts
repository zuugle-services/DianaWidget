import type { Page } from '@playwright/test';
import { activityConfig, journeyConfig, multidayConfig } from './support/fixtures';
import { expect, test } from './support/widget';

/** Texts and labels in the widget that look like a missing key, an unfilled placeholder or a leaked value. */
function brokenTexts(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const root = document.getElementById('dianaWidgetContainer')!.shadowRoot!;
        const texts: string[] = [];
        root.querySelectorAll('*').forEach((element) => {
            if (element.tagName === 'STYLE') return;
            element.childNodes.forEach((node) => { if (node.nodeType === Node.TEXT_NODE) texts.push(node.textContent ?? ''); });
            ['aria-label', 'placeholder', 'title', 'alt'].forEach((name) => texts.push(element.getAttribute(name) ?? ''));
        });
        return texts.map((text) => text.trim()).filter((text) => /\[[a-zA-Z]+(\.\w+)*\]|\{\w+\}|\bundefined\b|\bnull\b|\bNaN\b|Invalid DateTime/.test(text));
    });
}

const SEARCH = {
    EN: 'Search connections', DE: 'Verbindungen suchen', FR: 'Rechercher', IT: 'Cerca', ES: 'Buscar', TH: 'ค้นหา',
};

for (const [language, search] of Object.entries(SEARCH)) {
    test(`${language}: every page is translated`, async ({ diana, page }) => {
        await diana.mount({ ...activityConfig, language });
        await expect(diana.searchButton).toContainText(search);
        await diana.openCalendar();
        expect(await brokenTexts(page), 'form and calendar').toEqual([]);
        await page.keyboard.press('Escape');

        await diana.search();
        await diana.outbound.click();
        await diana.inbound.click();
        expect(await brokenTexts(page), 'results and details').toEqual([]);

        const menu = await diana.openMenu(diana.results);
        await menu.locator('[data-content-key="help"]').click();
        await expect(diana.help).toBeVisible();
        expect(await brokenTexts(page), 'help').toEqual([]);

        await diana.mount({ ...journeyConfig, language, cacheUserStartLocation: false });
        await diana.search();
        expect(await brokenTexts(page), 'journey mode').toEqual([]);

        await diana.mount({ ...multidayConfig, language });
        await diana.openCalendar();
        expect(await brokenTexts(page), 'multi-day form').toEqual([]);
    });
}

test('a language code in lower case works, an unknown one falls back to English', async ({ diana }) => {
    await diana.mount({ ...activityConfig, language: 'de' });
    await expect(diana.searchButton).toContainText('Verbindungen suchen');
    await diana.mount({ ...activityConfig, language: 'xx' });
    await expect(diana.searchButton).toContainText('Search connections');
});
