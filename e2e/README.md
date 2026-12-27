# Browser tests

Playwright tests of the **production bundle** (`dist/DianaWidget.bundle.js`) in Chromium, Firefox and WebKit (Safari's
engine). The API is mocked in the browser (`support/widget.ts`), so nothing leaves the machine and no token is needed.

```sh
npx playwright install            # once, and after a Playwright update
npm run build                     # the tests load dist/, so build after every change in src/
npm run test:e2e
npm run test:e2e -- activity      # only files matching "activity"
npm run test:e2e -- --project=chromium   # one browser; CI runs all three
```

`PLAYWRIGHT_CHANNEL=chrome` (or `msedge`) uses an installed browser instead of the downloaded Chromium.

* `page.html`, `server.mjs`: the host page and the static server Playwright starts for it.
* `support/fixtures.ts`: configurations and API responses, typed with `src/types/api.ts`.
* `support/widget.ts`: the `diana` fixture (mocked API, fixed clock, mounting). It fails a test on any uncaught
  error, `console.error` or request outside the mock; a test that provokes an error names the messages it expects
  with `diana.expectConsoleErrors(...)`.
* The clock is fixed to Wednesday, 10 March 2027, 07:00 in Vienna.
* Screenshots go to `test-results/screenshots/` (not committed).

A known problem is kept as a test marked `test.fail()` with the reason; remove the marker with the fix.
