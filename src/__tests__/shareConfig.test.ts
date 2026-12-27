import {
    applySharedActivityToConfig,
    absoluteShareUrlPrefix,
    buildShareUrl,
    findSharedConnectionIndex,
    isValidShareId,
    resolveShareOrigin
} from '../core/shareConfig';
import { convertLocalTimeToUTC } from '../datetimeUtils';
import { validateConfig } from '../core/Validator';
import { DEFAULT_CONFIG } from '../constants/defaults';
import type { ActivityObject, Connection, ShareDataResponse } from '../types/api';
import type { WidgetConfig } from '../types/config';

const UUID = 'a1b2c3d4-e5f6-7890-1234-567890abcdef';

/** A config as a host page would supply it, deliberately different from the shares below. */
function hostConfig(overrides: Partial<WidgetConfig> = {}): WidgetConfig {
    return {
        ...DEFAULT_CONFIG,
        activityName: 'Host Page Activity',
        activityStartLocation: '13.745, 100.535',
        activityStartLocationType: 'coordinates',
        activityStartLocationDisplayName: 'Host Start',
        activityEndLocation: '13.745, 100.535',
        activityEndLocationType: 'coordinates',
        activityEndLocationDisplayName: 'Host End',
        activityEarliestStartTime: '10:00:00',
        activityLatestStartTime: '19:00:00',
        activityEarliestEndTime: '12:00:00',
        activityLatestEndTime: '21:00:00',
        activityDurationMinutes: 180,
        timezone: 'Asia/Bangkok',
        language: 'EN',
        ...overrides,
    } as WidgetConfig;
}

function share(overrides: Partial<ShareDataResponse> = {}): ShareDataResponse {
    return {
        origin: 'Salzburg Hbf',
        date: '2026-08-24',
        dateEnd: null,
        ...overrides,
    } as ShareDataResponse;
}

/** A single-day activity in Europe/Vienna, times expressed as UTC datetimes like the API. */
function viennaActivity(overrides: Partial<ActivityObject> = {}): ActivityObject {
    return {
        name: 'Marktschellenberger Eishöhle',
        start_location: '47.72620173410345,13.042174020936743',
        start_location_type: 'coordinates',
        start_location_display_name: 'Untersbergbahn Talstation',
        end_location: '47.70487271915757,13.038710343883247',
        end_location_type: 'coordinates',
        end_location_display_name: 'Eishöhle, Marktschellenberg',
        timezone: 'Europe/Vienna',
        date: '2026-08-24',
        date_end: null,
        duration_minutes: 180,
        duration_days: null,
        // 2026-08-24 is CEST (UTC+2): 06:00Z == 08:00 local, 18:00Z == 20:00 local
        earliest_start_time: '2026-08-24T06:00:00Z',
        latest_start_time: '2026-08-24T12:00:00Z',
        earliest_end_time: '2026-08-24T08:00:00Z',
        latest_end_time: '2026-08-24T18:00:00Z',
        start_time_label: 'Beginn Tour',
        end_time_label: 'Ende Tour',
        ...overrides,
    } as ActivityObject;
}

describe('isValidShareId', () => {
    it('accepts a canonical UUID in either case', () => {
        expect(isValidShareId(UUID)).toBe(true);
        expect(isValidShareId(UUID.toUpperCase())).toBe(true);
    });

    it('rejects anything that is not a UUID', () => {
        expect(isValidShareId('abc')).toBe(false);
        expect(isValidShareId('')).toBe(false);
        expect(isValidShareId(null)).toBe(false);
        // Missing a block
        expect(isValidShareId('a1b2c3d4-e5f6-7890-1234')).toBe(false);
    });
});

describe('buildShareUrl', () => {
    it('adds diana-share to an absolute URL', () => {
        expect(buildShareUrl('https://example.com/tour', UUID))
            .toBe(`https://example.com/tour?diana-share=${UUID}`);
    });

    it('preserves existing query params and hash', () => {
        const url = buildShareUrl('https://example.com/p?a=1#eishoehle', UUID);
        expect(url).toContain('a=1');
        expect(url).toContain(`diana-share=${UUID}`);
        expect(url).toContain('#eishoehle');
    });

    it('replaces an existing diana-share rather than appending a second one', () => {
        const url = buildShareUrl(`https://example.com/p?diana-share=${UUID}`, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
        expect(url.match(/diana-share/g)).toHaveLength(1);
        expect(url).toContain('ffffffff-ffff-ffff-ffff-ffffffffffff');
    });
});

describe('absoluteShareUrlPrefix', () => {
    const PAGE = 'https://example.com/region/page?a=1';

    it('leaves a complete URL as it was written', () => {
        expect(absoluteShareUrlPrefix('https://planner.example.org', PAGE)).toBe('https://planner.example.org');
    });

    it.each(['/tour', 'tour', '/tour?lang=en#map'])('names the page the link opens for "%s"', (prefix) => {
        const link = new URL(buildShareUrl(prefix, UUID), PAGE);
        link.searchParams.delete('diana-share');
        expect(absoluteShareUrlPrefix(prefix, PAGE)).toBe(link.toString());
        expect(link.origin).toBe('https://example.com');
    });
});

describe('applySharedActivityToConfig', () => {
    it('overwrites the host config with the shared activity', () => {
        const config = hostConfig();
        applySharedActivityToConfig(viennaActivity(), share(), config);

        expect(config.activityName).toBe('Marktschellenberger Eishöhle');
        expect(config.timezone).toBe('Europe/Vienna');
        expect(config.activityStartLocation).toBe('47.72620173410345,13.042174020936743');
        expect(config.activityStartLocationDisplayName).toBe('Untersbergbahn Talstation');
        expect(config.activityEndLocationDisplayName).toBe('Eishöhle, Marktschellenberg');
        expect(config.activityDurationMinutes).toBe(180);
        expect(config.activityStartTimeLabel).toBe('Beginn Tour');
        expect(config.activityEndTimeLabel).toBe('Ende Tour');
    });

    it('converts the four UTC activity datetimes to local times', () => {
        const config = hostConfig();
        applySharedActivityToConfig(viennaActivity(), share(), config);

        // CEST is UTC+2
        expect(config.activityEarliestStartTime).toBe('08:00');
        expect(config.activityLatestStartTime).toBe('14:00');
        expect(config.activityEarliestEndTime).toBe('10:00');
        expect(config.activityLatestEndTime).toBe('20:00');
    });

    it('converts correctly for a non-European timezone', () => {
        const config = hostConfig({ timezone: 'Europe/Vienna' });
        const activity = viennaActivity({
            timezone: 'Asia/Bangkok', // UTC+7, no DST
            earliest_start_time: '2026-08-24T03:00:00Z',
            latest_start_time: '2026-08-24T12:00:00Z',
            earliest_end_time: '2026-08-24T05:00:00Z',
            latest_end_time: '2026-08-24T14:00:00Z',
        });
        applySharedActivityToConfig(activity, share(), config);

        expect(config.timezone).toBe('Asia/Bangkok');
        expect(config.activityEarliestStartTime).toBe('10:00');
        expect(config.activityLatestStartTime).toBe('19:00');
        expect(config.activityEarliestEndTime).toBe('12:00');
        expect(config.activityLatestEndTime).toBe('21:00');
    });

    it('converts using the shared timezone, not the host page timezone', () => {
        // Host is Bangkok (UTC+7); if the timezone were not applied first, 06:00Z would
        // wrongly become 13:00 instead of 08:00.
        const config = hostConfig({ timezone: 'Asia/Bangkok' });
        applySharedActivityToConfig(viennaActivity(), share(), config);
        expect(config.activityEarliestStartTime).toBe('08:00');
    });

    it('handles a winter (CET, UTC+1) date', () => {
        const config = hostConfig();
        const activity = viennaActivity({
            date: '2026-01-15',
            earliest_start_time: '2026-01-15T07:00:00Z', // 08:00 CET
            latest_start_time: '2026-01-15T13:00:00Z',   // 14:00 CET
            earliest_end_time: '2026-01-15T09:00:00Z',
            latest_end_time: '2026-01-15T19:00:00Z',
        });
        applySharedActivityToConfig(activity, share({ date: '2026-01-15' }), config);

        expect(config.activityEarliestStartTime).toBe('08:00');
        expect(config.activityLatestStartTime).toBe('14:00');
    });

    it('round-trips local times back to the original UTC times', () => {
        const config = hostConfig();
        applySharedActivityToConfig(viennaActivity(), share(), config);

        // Mirrors what _buildActivityParams() sends back to /connections.
        const date = new Date(Date.UTC(2026, 7, 24));
        expect(convertLocalTimeToUTC(config.activityEarliestStartTime!, date, config.timezone)).toBe('06:00:00');
        expect(convertLocalTimeToUTC(config.activityLatestStartTime!, date, config.timezone)).toBe('12:00:00');
        expect(convertLocalTimeToUTC(config.activityEarliestEndTime!, date, config.timezone)).toBe('08:00:00');
        expect(convertLocalTimeToUTC(config.activityLatestEndTime!, date, config.timezone)).toBe('18:00:00');
    });

    describe('duration_days', () => {
        it('null means a single-day activity', () => {
            const config = hostConfig({ multiday: true, activityDurationDaysFixed: 2 });
            applySharedActivityToConfig(viennaActivity({ duration_days: null }), share(), config);

            expect(config.multiday).toBe(false);
            // Must not inherit the host page's fixed duration.
            expect(config.activityDurationDaysFixed).toBeNull();
        });

        it('greater than 1 turns on multiday with a fixed duration', () => {
            const config = hostConfig();
            const activity = viennaActivity({ duration_days: 2, date_end: '2026-08-25' });
            applySharedActivityToConfig(activity, share({ dateEnd: '2026-08-25' }), config);

            expect(config.multiday).toBe(true);
            expect(config.activityDurationDaysFixed).toBe(2);
            expect(config.overrideActivityEndDate).toBe('2026-08-25');
        });

        it.each([0, -2, 1.5, 366, 1e9, NaN, '3'])('%p is no sane number of days and is ignored', (duration_days) => {
            const config = hostConfig();
            applySharedActivityToConfig(viennaActivity({ duration_days: duration_days as number }), share(), config);
            expect(config.multiday).toBe(false);
            expect(config.activityDurationDaysFixed).toBeNull();
        });

        it('one day without a duration comes from a tour of several days', () => {
            const config = hostConfig({ apiToken: 'token' });
            applySharedActivityToConfig(viennaActivity({ duration_minutes: 0 }), share({ dateEnd: '2026-08-24' }), config);
            expect(config.multiday).toBe(true);
            expect(config.activityDurationDaysFixed).toBe(1);
            expect(validateConfig(config).errors).toEqual([]);
        });
    });

    it('a share without a name is still valid, as the API takes the name from the share', () => {
        const config = hostConfig({ apiToken: 'token' });
        applySharedActivityToConfig(viennaActivity({ name: '' }), share(), config);
        expect(validateConfig(config).errors).toEqual([]);
    });

    describe('date overrides', () => {
        it('locks the dates and reveals them as read-only', () => {
            const config = hostConfig();
            applySharedActivityToConfig(viennaActivity(), share(), config);

            expect(config.overrideActivityStartDate).toBe('2026-08-24');
            expect(config.overrideActivityEndDate).toBeNull();
            // false makes formPageTemplate render the disabled, read-only date display.
            expect(config.hideOverriddenActivityStartDate).toBe(false);
        });

        it('falls back to the share date when the activity has none', () => {
            const config = hostConfig();
            applySharedActivityToConfig(viennaActivity({ date: undefined }), share({ date: '2026-09-01' }), config);
            expect(config.overrideActivityStartDate).toBe('2026-09-01');
        });

        it('clears destinationInputName so the shared activity name is shown', () => {
            const config = hostConfig({ destinationInputName: 'Host Destination' });
            applySharedActivityToConfig(viennaActivity(), share(), config);
            expect(config.destinationInputName).toBeNull();
        });
    });

    describe('robustness', () => {
        it('keeps the existing timezone when the shared one is invalid', () => {
            const config = hostConfig({ timezone: 'Europe/Vienna' });
            applySharedActivityToConfig(viennaActivity({ timezone: 'Not/AZone' }), share(), config);
            expect(config.timezone).toBe('Europe/Vienna');
        });

        it('leaves fields absent from the activity untouched', () => {
            const config = hostConfig();
            const original = config.activityName;
            applySharedActivityToConfig({ timezone: 'Europe/Vienna' } as ActivityObject, share(), config);
            expect(config.activityName).toBe(original);
        });

        it('leaves the host name alone when the share explicitly carries none', () => {
            const config = hostConfig();
            applySharedActivityToConfig(viennaActivity({ name: undefined }), share(), config);
            expect(config.activityName).toBe('Host Page Activity');
        });

        it('treats a blank shared activity name as no name at all', () => {
            const config = hostConfig();
            applySharedActivityToConfig(viennaActivity({ name: '   ' }), share(), config);
            expect(config.activityName).toBeNull();
        });

        it('trims the shared activity name', () => {
            const config = hostConfig();
            applySharedActivityToConfig(viennaActivity({ name: '  Eishöhle  ' }), share(), config);
            expect(config.activityName).toBe('Eishöhle');
        });

        it('does not overwrite the host page language', () => {
            const config = hostConfig({ language: 'DE' });
            applySharedActivityToConfig(viennaActivity(), share(), config);
            expect(config.language).toBe('DE');
        });
    });
});

describe('findSharedConnectionIndex', () => {
    /** Minimal connection: only the two timestamps matter for matching. */
    function conn(id: number, start: string, end: string): Connection {
        return {
            connection_id: id,
            connection_start_timestamp: start,
            connection_end_timestamp: end,
        } as Connection;
    }

    // The reported case: a share created from Graz, opened by someone leaving from Wien.
    // Nothing departs when the creator did, but one connection reaches the meeting point
    // at exactly the shared arrival time.
    const SHARED_TO_START = '2026-10-24T03:36:00Z';
    const SHARED_TO_END = '2026-10-24T07:56:00Z';

    describe('to-activity (anchored on the arrival at the meeting point)', () => {
        it('finds the connection arriving at the shared meeting time after an origin change', () => {
            const connections = [
                conn(0, '2026-10-24T02:52:00Z', '2026-10-24T05:37:00Z'),
                conn(1, '2026-10-24T04:52:00Z', '2026-10-24T06:56:00Z'),
                conn(2, '2026-10-24T05:52:00Z', '2026-10-24T07:56:00Z'),
            ];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(2);
        });

        it('still finds the creator\'s own connection when the origin is unchanged', () => {
            const connections = [
                conn(0, SHARED_TO_START, SHARED_TO_END),
                conn(1, '2026-10-24T04:52:00Z', '2026-10-24T06:56:00Z'),
            ];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(0);
        });

        it('breaks a tie on the arrival using the departure', () => {
            const connections = [
                conn(0, '2026-10-24T05:52:00Z', SHARED_TO_END),
                conn(1, SHARED_TO_START, SHARED_TO_END),
            ];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(1);
        });

        it('tolerates realtime drift within two minutes', () => {
            const connections = [conn(0, '2026-10-24T05:52:00Z', '2026-10-24T07:57:00Z')];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(0);
        });

        it('rejects a connection arriving well outside the tolerance', () => {
            const connections = [conn(0, '2026-10-24T05:52:00Z', '2026-10-24T08:10:00Z')];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(-1);
        });

        it('prefers the closest arrival when several are inside the tolerance', () => {
            const connections = [
                conn(0, '2026-10-24T05:50:00Z', '2026-10-24T07:55:00Z'),
                conn(1, '2026-10-24T05:52:00Z', SHARED_TO_END),
            ];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(1);
        });

        it('falls back to the departure for a share that stored no arrival', () => {
            const connections = [
                conn(0, '2026-10-24T02:52:00Z', '2026-10-24T05:37:00Z'),
                conn(1, SHARED_TO_START, SHARED_TO_END),
            ];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, null)).toBe(1);
        });
    });

    describe('from-activity (anchored on the departure from the activity)', () => {
        const SHARED_FROM_START = '2026-10-24T14:11:00Z';
        const SHARED_FROM_END = '2026-10-24T18:19:00Z';

        it('matches on the departure even when the journey home differs', () => {
            const connections = [
                conn(0, SHARED_FROM_START, '2026-10-24T16:08:00Z'),
                conn(1, '2026-10-24T16:11:00Z', '2026-10-24T18:08:00Z'),
            ];
            expect(findSharedConnectionIndex(connections, 'from', SHARED_FROM_START, SHARED_FROM_END)).toBe(0);
        });

        it('does not match on the arrival home alone', () => {
            const connections = [conn(0, '2026-10-24T09:00:00Z', SHARED_FROM_END)];
            expect(findSharedConnectionIndex(connections, 'from', SHARED_FROM_START, SHARED_FROM_END)).toBe(-1);
        });
    });

    describe('robustness', () => {
        it('returns -1 when the share stored no timestamps at all', () => {
            expect(findSharedConnectionIndex([conn(0, SHARED_TO_START, SHARED_TO_END)], 'to', null, null)).toBe(-1);
        });

        it('returns -1 for an empty connection list', () => {
            expect(findSharedConnectionIndex([], 'to', SHARED_TO_START, SHARED_TO_END)).toBe(-1);
        });

        it('skips connections with unparseable timestamps', () => {
            const connections = [
                conn(0, 'not-a-timestamp', 'not-a-timestamp'),
                conn(1, '2026-10-24T05:52:00Z', SHARED_TO_END),
            ];
            expect(findSharedConnectionIndex(connections, 'to', SHARED_TO_START, SHARED_TO_END)).toBe(1);
        });
    });
});

describe('resolveShareOrigin', () => {
    const ctx = {origin: 'Salzburg Hbf', originLat: 47.813, originLon: 13.045};

    it("prefers the recipient's own saved start location over the share's origin", () => {
        expect(resolveShareOrigin({value: 'Wien Hbf', lat: '48.185', lon: '16.377'}, ctx)).toEqual({
            value: 'Wien Hbf', lat: '48.185', lon: '16.377', fromCache: true,
        });
    });

    it('trims the cached value and carries a coordinate-less entry through', () => {
        expect(resolveShareOrigin({value: '  Wien Hbf  ', lat: null, lon: null}, ctx)).toEqual({
            value: 'Wien Hbf', lat: null, lon: null, fromCache: true,
        });
    });

    it("falls back to the share's origin when there is no cache entry", () => {
        const expected = {value: 'Salzburg Hbf', lat: 47.813, lon: 13.045, fromCache: false};
        expect(resolveShareOrigin(null, ctx)).toEqual(expected);
        expect(resolveShareOrigin(undefined, ctx)).toEqual(expected);
    });

    it("falls back when the cached value is blank - an empty origin would fail the search", () => {
        const expected = {value: 'Salzburg Hbf', lat: 47.813, lon: 13.045, fromCache: false};
        expect(resolveShareOrigin({value: ''}, ctx)).toEqual(expected);
        expect(resolveShareOrigin({value: '   '}, ctx)).toEqual(expected);
        expect(resolveShareOrigin({value: null}, ctx)).toEqual(expected);
        expect(resolveShareOrigin({}, ctx)).toEqual(expected);
    });

    it('reports coordinates as absent when the cache holds none', () => {
        expect(resolveShareOrigin({value: 'Wien Hbf'}, ctx)).toEqual({
            value: 'Wien Hbf', lat: null, lon: null, fromCache: true,
        });
    });
});
