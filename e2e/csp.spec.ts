import { readFileSync } from 'node:fs';
import { activityConfig } from './support/fixtures';
import { expect, test } from './support/widget';

/** The Content-Security-Policy headers printed in the documentation work with the setup they are printed for. */
const policies = [...readFileSync('docs/DOCUMENTATION.md', 'utf8').matchAll(/^Content-Security-Policy: (.+?)\r?$/gm)].map((match) => match[1]);

for (const { name, policy, nonce, inFile } of [
    { name: 'inline scripts with a nonce', policy: policies[0], nonce: ' nonce="RANDOM_VALUE"', inFile: false },
    { name: 'a script file', policy: policies[1], nonce: '', inFile: true },
]) {
    test(`the documented policy for ${name} lets the widget work`, async ({ diana, page }) => {
        const start = `new window.DianaWidget(${JSON.stringify({ ...activityConfig, apiToken: 'test-token', apiBaseUrl: '/api' })}, 'dianaWidgetContainer');`;
        await page.route('/start.js', (route) => route.fulfill({ contentType: 'text/javascript', body: start }));
        await page.route('/', (route) => route.fulfill({
            contentType: 'text/html; charset=utf-8',
            headers: { 'Content-Security-Policy': policy },
            body: `<!doctype html><title>Host page</title><div id="dianaWidgetContainer"></div>
                <script src="/dist/DianaWidget.bundle.js"></script>
                ${inFile ? '<script src="/start.js"></script>' : `<script${nonce}>${start}</script>`}`,
        }));
        await diana.openPage();
        await diana.search();
        await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
    });
}
