/**
 * Configurations and API responses for the browser tests. The shapes follow src/types/api.ts and the public
 * API documentation; all names, ids and links are made up.
 */
import type {
    ActivityObject, Connection, ConnectionElement, JourneySearchResponse, ShareDataResponse, Suggestion,
} from '../../src/types/api';

/** The browser's clock in every test: Wednesday, 10 March 2027, 07:00 in Vienna (UTC+1). */
export const NOW = '2027-03-10T06:00:00Z';
export const TODAY = '2027-03-10';
export const TOMORROW = '2027-03-11';

export const SHARE_ID = '3f2b8c1e-5d47-4a6b-9c0d-1e2f3a4b5c6d';

export type WidgetOptions = Record<string, unknown>;

export const activityConfig: WidgetOptions = {
    activityName: 'Ice Cave Hike',
    activityStartLocation: '47.7262,13.0422',
    activityStartLocationType: 'coordinates',
    activityStartLocationDisplayName: 'Untersberg Valley Station',
    activityEndLocation: '47.7049,13.0387',
    activityEndLocationType: 'coordinates',
    activityEndLocationDisplayName: 'Ice Cave, Marktschellenberg',
    activityEarliestStartTime: '09:00',
    activityLatestStartTime: '11:00',
    activityEarliestEndTime: '15:00',
    activityLatestEndTime: '18:00',
    activityDurationMinutes: 240,
    timezone: 'Europe/Vienna',
    language: 'EN',
};

export const journeyConfig: WidgetOptions = {
    mode: 'journey',
    timezone: 'Europe/Vienna',
    language: 'EN',
};

export const multidayConfig: WidgetOptions = { ...activityConfig, activityName: 'Hut to Hut Trek', multiday: true };

const suggestion = (name: string, type: 'station' | 'address', lat: number, lon: number): Suggestion => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    diana_properties: { display_name: name, location_type: type },
});

const PLACES = [
    suggestion('Salzburg Hauptbahnhof', 'station', 47.8131, 13.0457),
    suggestion('Salzburger Straße 12, Hallein', 'address', 47.6833, 13.0969),
    suggestion('Hallstatt Markt', 'address', 47.5622, 13.6487),
    suggestion('Hallein Bahnhof', 'station', 47.6857, 13.0947),
];

/** Places whose name contains the query, like the geocoder would return them. */
export function suggestionsFor(query: string): { features: Suggestion[] } {
    return { features: PLACES.filter((place) => place.diana_properties.display_name.toLowerCase().includes(query.toLowerCase())) };
}

/** vehicle_type is an integer in responses, although the type says string. */
const vehicle = (id: number) => id as unknown as string;

const at = (date: string, time: string) => `${date}T${time}:00Z`;

const addMinutes = (iso: string, minutes: number) =>
    new Date(Date.parse(iso) + minutes * 60_000).toISOString().replace('.000Z', 'Z');

interface TripOptions {
    id: number;
    /** Departure, UTC */
    start: string;
    from: string;
    to: string;
    extra?: Partial<Connection>;
    train?: Partial<ConnectionElement>;
    bus?: Partial<ConnectionElement>;
}

/** Walk, train, transfer, bus, walk: 95 minutes in total. */
export function trip({ id, start, from, to, extra, train, bus }: TripOptions): Connection {
    const t = (minutes: number) => addMinutes(start, minutes);
    return {
        connection_id: id,
        connection_start_timestamp: start,
        connection_end_timestamp: t(95),
        connection_transfers: 1,
        connection_anytime: false,
        connection_score: 0.8,
        connection_elements: [
            { type: 'WALK', from_location: from, to_location: 'Central Station', departure_time: start, arrival_time: t(8), duration: 8, realtime: false },
            {
                type: 'JNY', vehicle_type: vehicle(1), vehicle_name: 'S3', direction: 'Golling-Abtenau', n_intermediate_stops: 4,
                from_location: 'Central Station', to_location: 'Hallein Bahnhof', platform_orig: '4', platform_dest: '2',
                departure_time: t(8), arrival_time: t(38), duration: 30, realtime: false, ...train,
            },
            { type: 'TRSF', from_location: 'Hallein Bahnhof', to_location: 'Hallein Bahnhof', departure_time: t(38), arrival_time: t(45), duration: 7, realtime: false },
            {
                type: 'JNY', vehicle_type: vehicle(2), vehicle_name: 'Bus 41', direction: 'Berchtesgaden', n_intermediate_stops: 7,
                from_location: 'Hallein Bahnhof', to_location: 'Valley Station', platform_orig: 'B',
                departure_time: t(45), arrival_time: t(85), duration: 40, realtime: false, ...bus,
            },
            { type: 'WALK', from_location: 'Valley Station', to_location: to, departure_time: t(85), arrival_time: t(95), duration: 10, realtime: false },
        ],
        ...extra,
    };
}

const OEBB_WHOLE_TRIP: Partial<Connection> = {
    connection_ticketshop_provider: 'OEBB',
    connection_ticketshop_segments: [{ leg_from: 0, leg_to: 4, provider: 'OEBB' }],
};

const TICKET_PER_SEGMENT: Partial<Connection> = {
    connection_ticketshop_provider: 'OEBB',
    connection_ticketshop_segments: [
        { leg_from: 1, leg_to: 1, provider: 'OEBB' },
        { leg_from: 3, leg_to: 3, provider: 'Postbus', url: 'https://tickets.example.org/bus?trip=41' },
    ],
};

/** A late train with a changed platform, and a bus with an alert and booking rules. */
const liveTrain = (start: string): Partial<ConnectionElement> => ({
    realtime: true,
    departure_time_scheduled: addMinutes(start, 4),
    arrival_time_scheduled: addMinutes(start, 34),
    departure_delay: 4,
    arrival_delay: 4,
    platform_orig_scheduled: '3',
});

const noticeBus = (start: string): Partial<ConnectionElement> => ({
    alerts: [{
        cause: 'CONSTRUCTION', effect: 'DETOUR', severity: 'warning', scope: 'trip',
        header_text: 'Diversion in Hallein',
        description_text: 'The bus does not serve the stop Hallein Pernerinsel until further notice because of construction work on the bridge. Please use the stop Hallein Bahnhof instead and allow a few extra minutes for the walk.',
        url: 'https://notices.example.org/41',
    }],
    booking: {
        pickup: {
            booking_type: 'same_day', message: 'Please book your seat in advance.', phone_number: '+43 1 234567',
            booking_url: 'https://booking.example.org/41', latest_booking_time: addMinutes(start, 15), prior_notice_duration_min: 30,
        },
    },
});

export interface ConnectionsBody {
    connections: {
        to_activity: Connection[];
        from_activity: Connection[];
        recommended_to_activity_connection: number | null;
        recommended_from_activity_connection: number | null;
        has_more_before_to_activity: boolean | null;
        has_more_after_to_activity: boolean | null;
        has_more_before_from_activity: boolean | null;
        has_more_after_from_activity: boolean | null;
    };
    activity: ActivityObject;
}

export function activityObject(date: string, dateEnd: string | null = null): ActivityObject {
    const end = dateEnd ?? date;
    return {
        name: 'Ice Cave Hike',
        start_location: '47.7262,13.0422', start_location_type: 'coordinates', start_location_display_name: 'Untersberg Valley Station',
        end_location: '47.7049,13.0387', end_location_type: 'coordinates', end_location_display_name: 'Ice Cave, Marktschellenberg',
        timezone: 'Europe/Vienna', date, date_end: dateEnd, duration_minutes: 240, duration_days: null,
        earliest_start_time: at(date, '08:00'), latest_start_time: at(date, '10:00'),
        earliest_end_time: at(end, '14:00'), latest_end_time: at(end, '17:00'),
        start_time_label: null, end_time_label: null,
    };
}

/** Three trips each way. Recommended: 08:10-09:45 there, 15:20-16:55 back (Vienna time). */
export function connectionsResponse(date: string, dateEnd: string | null = null): ConnectionsBody {
    const end = dateEnd ?? date;
    const there = { from: 'Salzburg Hauptbahnhof', to: 'Untersberg Valley Station' };
    const back = { from: 'Ice Cave, Marktschellenberg', to: 'Salzburg Hauptbahnhof' };
    const recommended = at(date, '07:10');
    return {
        connections: {
            to_activity: [
                trip({ id: 1, start: at(date, '06:10'), ...there, extra: OEBB_WHOLE_TRIP }),
                trip({ id: 2, start: recommended, ...there, extra: OEBB_WHOLE_TRIP, train: liveTrain(recommended), bus: noticeBus(recommended) }),
                trip({ id: 3, start: at(date, '08:10'), ...there }),
            ],
            from_activity: [
                trip({ id: 11, start: at(end, '14:20'), ...back, extra: TICKET_PER_SEGMENT }),
                trip({ id: 12, start: at(end, '15:20'), ...back }),
                trip({ id: 13, start: at(end, '16:20'), ...back }),
            ],
            recommended_to_activity_connection: 2,
            recommended_from_activity_connection: 11,
            has_more_before_to_activity: true,
            has_more_after_to_activity: false,
            has_more_before_from_activity: false,
            has_more_after_from_activity: true,
        },
        activity: activityObject(date, dateEnd),
    };
}

export function noConnectionsResponse(date: string): ConnectionsBody {
    const body = connectionsResponse(date);
    body.connections.to_activity = [];
    body.connections.from_activity = [];
    return body;
}

export function journeyResponse(date: string): JourneySearchResponse {
    const ends = { from: 'Salzburg Hauptbahnhof', to: 'Hallstatt Markt' };
    const second = at(date, '07:10');
    return {
        journey_request: {},
        connections: [
            trip({ id: 1, start: at(date, '06:10'), ...ends, extra: OEBB_WHOLE_TRIP }),
            trip({ id: 2, start: second, ...ends, extra: OEBB_WHOLE_TRIP, train: liveTrain(second), bus: noticeBus(second) }),
            trip({ id: 3, start: at(date, '08:10'), ...ends }),
        ],
        recommended_connection_id: 2,
    };
}

export function shareResponse(date: string, overrides: Partial<ShareDataResponse> = {}): ShareDataResponse {
    return {
        origin: 'Salzburg Hauptbahnhof', origin_display_name: 'Salzburg Hauptbahnhof', origin_lat: 47.8131, origin_lon: 13.0457,
        date, dateEnd: null,
        to_connection_start_time: at(date, '07:10'), to_connection_end_time: at(date, '08:45'),
        from_connection_start_time: at(date, '15:20'), from_connection_end_time: at(date, '16:55'),
        activity: activityObject(date), payload: null, use_flex: false,
        ...overrides,
    };
}
