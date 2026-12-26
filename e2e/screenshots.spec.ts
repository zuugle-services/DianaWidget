import { activityConfig, journeyConfig } from './support/fixtures';
import { expect, test } from './support/widget';

// Pictures for a look by eye, not compared with anything: test-results/screenshots/.
for (const width of [320, 768]) {
    for (const [mode, config] of [['activity', activityConfig], ['journey', journeyConfig]] as const) {
        test(`screenshots: ${mode} mode at ${width}px`, async ({ diana, page }) => {
            const shoot = (name: string) => page.screenshot({ path: `test-results/screenshots/${mode}-${name}-${width}.png` });
            await page.setViewportSize({ width, height: width === 320 ? 568 : 1024 });
            await diana.mount(config);
            await expect(diana.form).toBeVisible();
            await shoot('form');
            await diana.search();
            await shoot('results');
            if (mode === 'activity') await diana.outbound.click();
            await page.locator('#responseBox').scrollIntoViewIfNeeded();
            await expect(page.locator('#responseBox')).toBeVisible();
            await shoot('details');
        });
    }
}
