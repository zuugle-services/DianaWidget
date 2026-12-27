/**
 * Config validation: values that a host page may reasonably write in another notation, or get
 * wrong, without losing the whole widget.
 */
import { readFileSync } from 'node:fs';
import { validateConfig, warnAboutUnknownOptions } from '../core/Validator';
import { resolveEndpointPrefill, endpointRequestParams } from '../core/journeyMode';
import { DEFAULT_CONFIG } from '../constants';
import type { WidgetConfig } from '../types';

function hostConfig(overrides: Partial<WidgetConfig> = {}): WidgetConfig {
    return {
        ...DEFAULT_CONFIG,
        activityName: 'Ice Cave Hike',
        activityStartLocation: '47.7262, 13.0421',
        activityStartLocationType: 'coordinates',
        activityEndLocation: '47.7048, 13.0387',
        activityEndLocationType: 'coordinates',
        activityEarliestStartTime: '09:00',
        activityLatestStartTime: '12:00',
        activityEarliestEndTime: '15:00',
        activityLatestEndTime: '18:00',
        activityDurationMinutes: 240,
        apiToken: 'token',
        ...overrides,
    } as WidgetConfig;
}

let warn: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

describe('overrideUserStartLocation with coordinates', () => {
    const withOrigin = (overrideUserStartLocation: string, extra: Partial<WidgetConfig> = {}) =>
        validateConfig(hostConfig({overrideUserStartLocation, overrideUserStartLocationType: 'coordinates', ...extra}));

    it.each(['47.7262, 13.0421', ' 47.7262 , 13.0421 '])('accepts %j and keeps it without spaces', (value) => {
        const { errors, config } = withOrigin(value);
        expect(errors).toEqual([]);
        expect(config.overrideUserStartLocation).toBe('47.7262,13.0421');
    });

    it('is sent without spaces in journey mode', () => {
        const { errors, config } = withOrigin('47.7262, 13.0421', {mode: 'journey'});
        expect(errors).toEqual([]);
        expect(endpointRequestParams(resolveEndpointPrefill(config, 'origin', null)))
            .toEqual({location: '47.7262,13.0421', type: 'coordinates'});
    });

    it('leaves the compact notation as it is', () => {
        const { errors, config } = withOrigin('-47.7262,13');
        expect(errors).toEqual([]);
        expect(config.overrideUserStartLocation).toBe('-47.7262,13');
    });

    it.each(['47.7262', '47.7262 13.0421', '47. 7262,13.0421', '47.7262,13.0421,5', 'Salzburg'])('still rejects %j', (value) => {
        expect(withOrigin(value).errors).toEqual([expect.stringContaining('Expected "lat,lon"')]);
    });

    it('does not touch the spaces of a station name', () => {
        const { errors, config } = withOrigin('Linz Hbf', {overrideUserStartLocationType: 'station'});
        expect(errors).toEqual([]);
        expect(config.overrideUserStartLocation).toBe('Linz Hbf');
    });

    it('reports a value that is not a string', () => {
        const { errors } = withOrigin([47.7262, 13.0421] as unknown as string);
        expect(errors).toEqual([expect.stringContaining('Must be a string or null')]);
    });
});

describe('activityName', () => {
    it.each([undefined, null, '', '   '])('is reported when it is %j', (activityName) => {
        expect(validateConfig(hostConfig({activityName})).errors).toEqual(['Missing required configuration: activityName']);
    });

    it('is not needed in journey mode', () => {
        expect(validateConfig(hostConfig({activityName: undefined, mode: 'journey'})).errors).toEqual([]);
    });
});

describe('timezone', () => {
    it('falls back to Europe/Vienna with a warning when it is unknown', () => {
        const { errors, config } = validateConfig(hostConfig({timezone: 'Europe/Wien'}));
        expect(errors).toEqual([]);
        expect(config.timezone).toBe('Europe/Vienna');
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("'Europe/Wien'"));
    });

    it('keeps a valid one without a warning', () => {
        const { errors, config } = validateConfig(hostConfig({timezone: 'America/New_York'}));
        expect(errors).toEqual([]);
        expect(config.timezone).toBe('America/New_York');
        expect(warn).not.toHaveBeenCalled();
    });
});

describe('options the widget does not know', () => {
    it('are named in one warning', () => {
        warnAboutUnknownOptions({langauge: 'DE', activityName: 'Hike', onAPITokenExpired: () => undefined});
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith("DianaWidget: Unknown option(s) ignored: langauge, onAPITokenExpired. Option names are case-sensitive.");
    });

    it('do not include any documented option', () => {
        const docs = readFileSync('docs/DOCUMENTATION.md', 'utf8');
        const tables = docs.slice(docs.indexOf('**Required Fields**'), docs.indexOf('### Dynamic Cache Control'));
        const options = [...tables.matchAll(/^\| `(\w+)`/gm)].map(match => match[1]);
        expect(options.length).toBeGreaterThan(50);
        warnAboutUnknownOptions({...DEFAULT_CONFIG, ...Object.fromEntries(options.map(name => [name, null]))});
        expect(warn).not.toHaveBeenCalled();
    });

    it('do not include options without documentation that are in use', () => {
        warnAboutUnknownOptions({shareMode: null, userStartLocationDefault: 'Linz', shareId: undefined, readOnly: false, requiredFields: []});
        expect(warn).not.toHaveBeenCalled();
    });
});
