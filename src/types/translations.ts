/**
 * Translation types for DianaWidget
 */

import type { Language } from './config';

/**
 * Menu translations
 */
export interface MenuTranslations {
    helpAndSupport: string;
    helpAndSupportSubtitle: string;
    imprint: string;
}

/**
 * Info message translations
 */
export interface InfoTranslations {
    originRequired: string;
    dateRequired: string;
    endDateRequired: string;
    fetchingLocation: string;
    fetchingAddress: string;
    endDateAfterStartDate: string;
    sharedDateInPast: string;
    sharedDateDurationMismatch: string;
    shareLinkInvalid: string;
}

/**
 * API error translations
 */
export interface ApiErrorTranslations {
    internalError: string;
    queryParamMissing: string;
    invalidLimitParam: string;
    networkError: string;
    apiUnreachable: string;
    invalidUserStartCoordinates: string;
    geocodeUserStartFailed: string;
    unsupportedUserStartType: string;
    invalidActivityStartCoordinates: string;
    geocodeActivityStartFailed: string;
    unsupportedActivityStartType: string;
    invalidActivityEndCoordinates: string;
    geocodeActivityEndFailed: string;
    unsupportedActivityEndType: string;
    noToConnectionsFound: string;
    noFromConnectionsFound: string;
    noFromConnectionsFoundFallback: string;
    noFromConnectionsFoundFallbackNotToday: string;
    toConnectionsNoScore: string;
    fromConnectionsNoScore: string;
    noToConnectionsMergingMightFail: string;
    noFromConnectionsMergingMightFail: string;
    noToConnectionsMergingFailed: string;
    noFromConnectionsMergingFailed: string;
    noToConnectionsTimeWindow: string;
    noFromConnectionsTimeWindow: string;
    noToConnectionsAfterCurrentTime: string;
    noToConnectionsFilteredByDuration: string;
    noFromConnectionsFilteredByDuration: string;
    noReturnConnectionMatchingIncoming: string;
    reverseGeocodeParameterMissing: string;
    sharedLinkInvalid: string;
    monthlyQuotaExceeded: string;
    yearlyQuotaExceeded: string;
    noConnectionsFound: string;
    invalidDataReceived: string;
    unknown: string;
}

/**
 * Error translations
 */
export interface ErrorTranslations {
    sessionExpired: string;
    connectionError: string;
    suggestionError: string;
    activityTimeError: string;
    geolocationError: string;
    geolocationNotSupported: string;
    geolocationPermissionDenied: string;
    geolocationPositionUnavailable: string;
    geolocationTimeout: string;
    reverseGeocodeNoResults: string;
    shareLinkInvalidExpired: string;
    shareLinkCreateFailed: string;
    shareLinkErrorTitle: string;
    shareOriginSearchFailed: string;
    shareOriginNoConnections: string;
    shareNoActivityData: string;
    widgetLoadErrorTitle: string;
    api: ApiErrorTranslations;
}

/**
 * Debug translations
 */
export interface DebugTranslations {
    showDetails: string;
    hideDetails: string;
}

/**
 * ARIA label translations
 */
export interface AriaLabelTranslations {
    topSlider: string;
    bottomSlider: string;
    searchButton: string;
    backButton: string;
    previousMonthButton: string;
    nextMonthButton: string;
    menuButton: string;
    menuHeading: string;
    closeButton: string;
    shareButton: string;
    loadEarlier: string;
    loadLater: string;
}

/**
 * On-demand transit (Bedarfsverkehr) toggle on the form page.
 */
export interface UseFlexTranslations {
    /** Label next to the switch */
    label: string;
    /** One-line explanation under the label */
    help: string;
}

/**
 * Waiting translations
 */
export interface WaitingTranslations {
    beforeActivity: string;
    afterActivity: string;
    title: string;
}

/**
 * Vehicle type translations
 */
export interface VehicleTranslations {
    '1': string;
    '2': string;
    '3': string;
    '4': string;
    '5': string;
    '6': string;
    '7': string;
    '8': string;
    '9': string;
    '10': string;
    '20': string;
    '30': string;
    '31': string;
    '32': string;
    '33': string;
    'WALK': string;
    'TRSF': string;
}

/**
 * Share info banner translations
 */
export interface ShareInfoTranslations {
    meetingPoint: string;
    meetingPointChangedOrigin: string;
    tourEnd: string;
}

/**
 * Dialog that lets a share recipient swap the shared departure point for their own.
 */
export interface ShareOriginDialogTranslations {
    /** Dialog heading */
    title: string;
    /** Explanatory line above the search field; uses {origin} */
    hint: string;
    /** Label of the button in the share info banner that opens the dialog */
    change: string;
}

/**
 * Alert translations
 */
export interface AlertTranslations {
    /** Generic label for a service notice */
    label: string;
    /** Labels per display severity */
    severity: {
        info: string;
        warning: string;
        severe: string;
    };
    /** Accessible name of the list of notices under a leg */
    listLabel: string;
    /** Context for stop-scoped alerts; {stop} is the stop name */
    atStop: string;
    showMore: string;
    showLess: string;
    moreInfo: string;
    /** Validity of an alert; {date} / {start} / {end} are formatted dates */
    validFrom: string;
    validUntil: string;
    validBetween: string;
    /** Summary indicator; {count} is the number of notices */
    summaryOne: string;
    summaryMany: string;
}

/**
 * Booking (GTFS-Flex booking rules) translations
 */
export interface BookingTranslations {
    /** Accessible name of the booking section */
    sectionLabel: string;
    title: string;
    pickup: string;
    dropOff: string;
    bookOnline: string;
    /** {number} is the phone number */
    call: string;
    info: string;
    /** {datetime} is a formatted date and time */
    deadline: string;
    deadlineRealTime: string;
    opensAt: string;
    expired: string;
    summary: string;
    summaryExpired: string;
    /** {minutes} is the minimum notice in minutes */
    advance: string;
}

/**
 * On-demand (GTFS-Flex) service translations
 */
export interface FlexTranslations {
    label: string;
    /** {start} / {end} are formatted times */
    availability: string;
    bookingHint: string;
}

/**
 * Live data (delays, platform changes, cancellations) translations
 */
export interface RealtimeTranslations {
    /** Label of the live-data marker on a leg */
    liveData: string;
    /** Screen-reader suffix for a realtime time that is on schedule */
    onTime: string;
    /** {scheduled} / {actual} are formatted times */
    timeChanged: string;
    /** {scheduled} / {actual} are platform names */
    platformChanged: string;
    /** {minutes} is a positive number */
    departureLate: string;
    departureEarly: string;
    arrivalLate: string;
    arrivalEarly: string;
    cancelled: string;
    cancelledText: string;
    additionalService: string;
}

/**
 * Connection details timeline translations
 */
export interface JourneyTranslations {
    /** Screen-reader text for the direction arrow; {direction} is the vehicle's destination */
    towards: string;
    /** Transfer between two platforms; {from} / {to} are platform names */
    platformFromTo: string;
    platformFrom: string;
    platformTo: string;
    /** Button of a ticket covering part of the trip; {stop} is where that ticket ends */
    ticketUntil: string;
    /** Note on a part of the trip no ticketshop sells */
    noOnlineTicket: string;
}

/**
 * Complete translation object for a single language
 */
export interface LanguageTranslations {
    origin: string;
    enterOrigin: string;
    destination: string;
    activityDate: string;
    activityStartDateLabel: string;
    activityEndDateLabel: string;
    search: string;
    selectDate: string;
    datePickerTitle: string;
    apply: string;
    cancel: string;
    back: string;
    reloadPage: string;
    journeyToActivity: string;
    journeyFromActivity: string;
    selectTimeSlotForSummary: string;
    loadingConnectionsI: string;
    loadingConnectionsO: string;
    loadingStateSearching: string;
    loadingStateToActivity: string;
    loadingStateFromActivity: string;
    noConnections: string;
    anytime: string;
    anytimeLeaveBy: string;
    anytimeWalkTo: string;
    transfers: string;
    transferSg: string;
    stopSg: string;
    stopPl: string;
    daySg: string;
    dayPl: string;
    nightSg: string;
    nightPl: string;
    durationHoursShort: string;
    durationHoursLong: string;
    durationMinutesShort: string;
    durationMinutesLong: string;
    durationTransferTime: string;
    activityStart: string;
    activityEnd: string;
    activityDuration: string;
    /** Label for the activity's configured duration in the activity box. */
    plannedDuration: string;
    /** Label for the time actually available between the two selected connections. */
    availableTime: string;
    dateRangeLabel: string;
    noConnectionDetails: string;
    /** Tag on a time slot whose connection has already left (today's search) */
    departed: string;
    noConnectionElements: string;
    selectTimeSlot: string;
    useCurrentLocation: string;
    noPlacesFound: string;
    tripDates: string;
    tripDatesHint: string;
    moreDates: string;
    calendarRangeHint: string;
    pickLastDay: string;
    /** "{n} days"; {n} is replaced with the count. */
    daysCount: string;
    recentOrigins: string;
    chooseOriginFromList: string;
    originNotFound: string;
    clearInput: string;
    selectDateRange: string;
    today: string;
    tomorrow: string;
    otherDate: string;
    share: string;
    shareUrlCopied: string;
    shareUrlCopyFailed: string;
    platform: string;
    direction: string;
    buyTicket: string;
    menu: MenuTranslations;
    infos: InfoTranslations;
    errors: ErrorTranslations;
    debug: DebugTranslations;
    months: string[];
    shortDays: string[];
    ariaLabels: AriaLabelTranslations;
    useFlex: UseFlexTranslations;
    waiting: WaitingTranslations;
    vehicles: VehicleTranslations;
    alert: AlertTranslations;
    booking: BookingTranslations;
    flex: FlexTranslations;
    realtime: RealtimeTranslations;
    journey: JourneyTranslations;
    /** Accessible hint appended to links that open a new tab */
    opensInNewTab: string;
    shareInfo: ShareInfoTranslations;
    shareOriginDialog: ShareOriginDialogTranslations;
    /** A-to-B journey mode (mode: 'journey') */
    journeyMode: JourneyModeTranslations;
}

/**
 * Journey mode (plain A-to-B search) translations
 */
export interface JourneyModeTranslations {
    title: string;
    destination: string;
    enterDestination: string;
    swap: string;
    date: string;
    datePickerTitle: string;
    time: string;
    timeRequired: string;
    timeMode: string;
    depart: string;
    arrive: string;
    destinationRequired: string;
    sameEndpoints: string;
    chooseDestinationFromList: string;
    arrivalInPast: string;
    summaryDepart: string;
    summaryArrive: string;
    connectionsSlider: string;
    errors: {
        fromNotFound: string;
        toNotFound: string;
        invalidCoordinates: string;
        noConnections: string;
        noFutureConnections: string;
    };
}

/**
 * Full translations object with all languages
 */
export type Translations = Record<Language, LanguageTranslations>;

/**
 * Translation function type
 */
export type TranslationFunction = (keyPath: string, replacements?: Record<string, string>) => string | string[];
