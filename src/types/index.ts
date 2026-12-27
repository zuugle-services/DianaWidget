/**
 * Type exports for DianaWidget
 */

// Configuration types
export type { 
    WidgetConfig, 
    PartialWidgetConfig, 
    LocationType, 
    Language,
    DateListEntry,
    DateListItem,
    OpeningHoursSpecification,
    UnavailableReason,
    WidgetMode
} from './config';

// State types
export type { 
    WidgetState, 
    ActivityTimes,
    ActivityWindow,
    DateSlot 
} from './state';

// API types
export type {
    Connection,
    ConnectionElement,
    ConnectionElementType,
    IntermediateStop,
    TransportAlert,
    AlertSeverity,
    AlertScope,
    AlertTimeRange,
    FlexInfo,
    BookingType,
    BookingRule,
    LegBooking,
    TicketshopSegment,
    TicketUrls,
    Suggestion,
    SuggestionProperties,
    SuggestionGeometry,
    ActivityObject,
    ConnectionLists,
    ConnectionSearchResponse,
    JourneySearchResponse,
    AutocompleteResponse,
    ShareDataResponse,
    CreateShareResponse,
    ApiErrorResponse
} from './api';

// API type guards
export {
    isJourneyElement,
    isWalkElement,
    isTransferElement
} from './api';

// Translation types
export type { 
    Translations,
    LanguageTranslations,
    TranslationFunction,
    MenuTranslations,
    InfoTranslations,
    ErrorTranslations,
    ApiErrorTranslations,
    DebugTranslations,
    AriaLabelTranslations,
    WaitingTranslations,
    VehicleTranslations,
    AlertTranslations
} from './translations';
