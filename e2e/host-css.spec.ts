import { activityConfig, journeyConfig, SHARE_ID } from './support/fixtures';
import { expect, test, type DianaPage } from './support/widget';

/** Text styles of the host page are inherited into the shadow root; the widget must not take them over. */
const HOSTILE = `
    body, #dianaWidgetContainer {
        text-align: center; line-height: 3; letter-spacing: 4px; word-spacing: 12px; text-transform: uppercase;
        text-indent: 40px; white-space: pre; font-style: italic; font-variant: small-caps; font-weight: 700;
        text-shadow: 2px 2px 2px red; word-break: break-all; cursor: crosshair; list-style: square; direction: ltr;
    }`;

const PROPERTIES = [
    'textAlign', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textTransform', 'textIndent', 'whiteSpace', 'fontStyle',
    'fontVariantCaps', 'fontWeight', 'textShadow', 'wordBreak', 'cursor', 'listStyleType',
];

/** The text styles of every element in the widget. */
const textStyles = (diana: DianaPage) => diana.host.evaluate((host, properties) =>
    Array.from(host.shadowRoot!.querySelectorAll('.diana-container, .diana-container *')).map((element) => {
        const style = getComputedStyle(element);
        const name = `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}`;
        return `${name} ${properties.map((property) => `${property}=${style[property as 'cursor']}`).join(' ')}`;
    }), PROPERTIES);

for (const { name, config, query, search } of [
    { name: 'the form and the results', config: activityConfig, query: '', search: true },
    { name: 'journey mode', config: journeyConfig, query: '', search: true },
    { name: 'a shared journey', config: activityConfig, query: `?diana-share=${SHARE_ID}`, search: false },
]) {
    test(`text styles of the host page do not reach ${name}`, async ({ diana, page }) => {
        const styles: string[][] = [];
        for (const css of [undefined, HOSTILE]) {
            await diana.mount(config, { query, css });
            if (search) await diana.search();
            await expect(page.locator('#topSlider button[data-index]')).toHaveCount(3);
            await page.mouse.move(0, 0);
            styles.push(await textStyles(diana));
        }
        expect(styles[1]).toEqual(styles[0]);
    });
}
