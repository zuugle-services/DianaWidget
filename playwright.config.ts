import { defineConfig } from '@playwright/test';

const PORT = 41739;
const BASE_URL = `http://127.0.0.1:${PORT}`;

/** Browser tests of the production bundle (dist/) against a mocked API. See e2e/README.md. */
export default defineConfig({
    testDir: './e2e',
    outputDir: './test-results',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: 0,
    workers: 4,
    reporter: [['list']],
    // Generous: closing a browser context can take long on a busy machine.
    timeout: 45_000,
    expect: { timeout: 5_000 },
    use: {
        baseURL: BASE_URL,
        viewport: { width: 768, height: 1024 },
        locale: 'en-GB',
        timezoneId: 'Europe/Vienna',
        contextOptions: { reducedMotion: 'reduce' },
        trace: 'retain-on-failure',
    },
    projects: [
        { name: 'chromium', use: { browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL || undefined } },
        { name: 'firefox', use: { browserName: 'firefox' } },
        { name: 'webkit', use: { browserName: 'webkit' } },
    ],
    webServer: {
        command: `node e2e/server.mjs ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: false,
    },
});
