/**
 * API Service for DianaWidget
 * 
 * Handles all HTTP communication with the backend API.
 */

import type { 
    WidgetConfig,
    ConnectionSearchResponse,
    JourneySearchResponse,
    ShareDataResponse,
    CreateShareResponse,
    Suggestion
} from '../types';

/**
 * Extended Error interface for API errors
 */
export interface ApiError extends Error {
    isSessionExpired?: boolean;
    /** The request never got a (complete) answer: offline, API unreachable, blocked, cut off. */
    isNetworkFailure?: boolean;
    response?: Response;
    body?: unknown;
}

/**
 * Options for fetch API calls
 */
export interface FetchOptions extends RequestInit {
    headers?: Record<string, string>;
}

/**
 * Callback type for handling session expiration
 */
export type SessionExpiredHandler = () => void;

/**
 * Callback type for token refresh
 */
export type TokenRefreshCallback = () => Promise<string | void>;

/**
 * Response type for address autocomplete endpoint
 */
export interface AddressSuggestionsResponse {
    /** List of suggestions as GeoJSON Features */
    readonly features: readonly Suggestion[];
}

/**
 * Response type for reverse geocode endpoint (same GeoJSON FeatureCollection as autocomplete)
 */
export interface ReverseGeocodeResponse {
    /** GeoJSON features array — contains exactly one result */
    readonly features?: readonly import('../types').Suggestion[];
}

/**
 * Response type for ticketshop link generation
 */
export interface TicketshopLinkResponse {
    /** The generated ticketshop URL */
    readonly url?: string;
    /** Error message if generation failed */
    readonly error?: string;
};

/**
 * API Service class for handling HTTP requests
 */
export class ApiService {
    private config: Pick<WidgetConfig, 'apiToken' | 'apiBaseUrl' | 'onApiTokenExpired'>;
    private onSessionExpired: SessionExpiredHandler;
    private getErrorMessage: (key: string) => string;

    /**
     * Creates an instance of ApiService
     * @param config - Widget configuration containing API settings
     * @param onSessionExpired - Callback when session expires
     * @param getErrorMessage - Function to get translated error messages
     */
    constructor(
        config: Pick<WidgetConfig, 'apiToken' | 'apiBaseUrl' | 'onApiTokenExpired'>,
        onSessionExpired: SessionExpiredHandler,
        getErrorMessage: (key: string) => string
    ) {
        this.config = config;
        this.onSessionExpired = onSessionExpired;
        this.getErrorMessage = getErrorMessage;
    }

    /**
     * Updates the API token
     * @param token - New API token
     */
    setApiToken(token: string): void {
        this.config.apiToken = token;
    }

    /**
     * Gets the base URL for API calls
     */
    get baseUrl(): string {
        return this.config.apiBaseUrl;
    }

    /**
     * Makes an authenticated API request
     * @param url - URL to fetch
     * @param options - Fetch options
     * @param isRetry - Whether this is a retry after token refresh
     * @returns Promise resolving to the Response
     * @throws ApiError on failure
     */
    async fetch(url: string, options: FetchOptions = {}, isRetry: boolean = false): Promise<Response> {
        const fetchOptions: FetchOptions = {
            ...options,
            headers: {
                ...options.headers,
                'Authorization': `Bearer ${this.config.apiToken}`
            }
        };

        let response: Response;
        try {
            response = await fetch(url, fetchOptions);
        } catch (error) {
            throw markNetworkFailure(error);
        }

        if (response.ok) {
            // The connection can still be lost while the caller reads the body.
            const readJson = response.json.bind(response);
            response.json = () => readJson().catch((error) => { throw markNetworkFailure(error); });
            return response;
        }

        // Handle 401 Unauthorized
        if (response.status === 401 && !isRetry) {
            return this.handleUnauthorized(url, options);
        }

        // Create and throw API error
        const error: ApiError = new Error(`API Error: ${response.status} ${response.statusText}`);
        error.response = response;
        const text = await response.clone().text().catch((lost) => { throw markNetworkFailure(lost); });
        try {
            error.body = JSON.parse(text);
        } catch (_e) {
            error.body = text;
        }
        throw error;
    }

    /**
     * Handles 401 Unauthorized response
     */
    private async handleUnauthorized(url: string, options: FetchOptions): Promise<Response> {
        if (typeof this.config.onApiTokenExpired === 'function') {
            try {
                const newToken = await this.config.onApiTokenExpired();
                if (typeof newToken === 'string' && newToken) {
                    this.config.apiToken = newToken;
                    return this.fetch(url, options, true);
                }
                throw new Error("onApiTokenExpired callback did not return a valid string token.");
            } catch (error) {
                console.error("Token refresh via onApiTokenExpired failed:", error);
                this.onSessionExpired();
                const sessionError: ApiError = new Error(this.getErrorMessage('errors.sessionExpired'));
                sessionError.isSessionExpired = true;
                throw sessionError;
            }
        } else {
            console.error("DianaWidget: The API answered 401: `apiToken` is invalid or expired. Provide an `onApiTokenExpired` callback to refresh it.");
            this.onSessionExpired();
            const sessionError: ApiError = new Error(this.getErrorMessage('errors.sessionExpired'));
            sessionError.isSessionExpired = true;
            throw sessionError;
        }
    }

    /**
     * Fetches address autocomplete suggestions
     * @param query - Search query
     * @returns Promise resolving to suggestion data
     */
    async fetchAddressSuggestions(query: string): Promise<AddressSuggestionsResponse> {
        const fetchLang = navigator.language.split("-")[0];
        const response = await this.fetch(
            `${this.config.apiBaseUrl}/address-autocomplete?q=${encodeURIComponent(query)}&lang=${fetchLang}`
        );
        return await response.json();
    }

    /**
     * Fetches reverse geocode data for coordinates
     * @param latitude - Latitude coordinate
     * @param longitude - Longitude coordinate
     * @returns Promise resolving to geocode data
     */
    async fetchReverseGeocode(latitude: number, longitude: number): Promise<ReverseGeocodeResponse> {
        const response = await this.fetch(
            `${this.config.apiBaseUrl}/reverse-geocode?lat=${latitude}&lon=${longitude}`
        );
        return await response.json();
    }

    /**
     * Fetches connection data
     * @param params - Query parameters for the connections endpoint
     * @returns Promise resolving to connection data
     */
    async fetchConnections(params: Record<string, string | number | undefined>): Promise<ConnectionSearchResponse> {
        // Filter out undefined values and convert numbers to strings
        const cleanParams: Record<string, string> = {};
        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined) {
                cleanParams[key] = String(value);
            }
        }
        const queryString = new URLSearchParams(cleanParams);
        const response = await this.fetch(
            `${this.config.apiBaseUrl}/connections?${queryString}`
        );
        return await response.json();
    }

    /**
     * Fetches plain A-to-B connections (journey mode).
     * @param params - Query parameters for `GET /journey` (see buildJourneyParams)
     * @returns Promise resolving to the journey response
     */
    async fetchJourney(params: Record<string, string>): Promise<JourneySearchResponse> {
        const queryString = new URLSearchParams(params);
        const response = await this.fetch(`${this.config.apiBaseUrl}/journey?${queryString}`);
        return await response.json();
    }

    /**
     * Generates a ticketshop link
     * @param data - Data to send for link generation
     * @returns Promise resolving to the ticketshop link response
     */
    async generateTicketshopLink(data: unknown): Promise<TicketshopLinkResponse> {
        const response = await this.fetch(`${this.config.apiBaseUrl}/generate-ticketshop-link`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        return await response.json();
    }

    /**
     * Creates a share link
     * @param data - Data to share
     * @returns Promise resolving to the share response
     */
    async createShare(data: unknown): Promise<CreateShareResponse> {
        const response = await this.fetch(`${this.config.apiBaseUrl}/share/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        return await response.json();
    }

    /**
     * Fetches shared data by ID
     * @param shareId - ID of the shared data
     * @returns Promise resolving to the shared data
     */
    async fetchShare(shareId: string): Promise<ShareDataResponse> {
        const response = await this.fetch(`${this.config.apiBaseUrl}/share/${shareId}/`);
        return await response.json();
    }

    /**
     * Fetches bundled shared connection data by share ID
     * @param shareId - ID of the shared journey
     * @param extraParams - Additional query parameters to override stored share parameters
     * @returns Promise resolving to connection data
     */
    async fetchSharedConnections(shareId: string, extraParams?: Record<string, string>): Promise<ConnectionSearchResponse> {
        const queryParams = new URLSearchParams({ share_id: shareId, ...(extraParams || {}) });
        const response = await this.fetch(
            `${this.config.apiBaseUrl}/connections?${queryParams}`
        );
        return await response.json();
    }
}

/**
 * Interface for API error body with code
 */
interface ApiErrorBody {
    code?: string;
    error?: string;
}

/**
 * Type guard to check if error body has a code property
 */
function hasErrorCode(body: unknown): body is ApiErrorBody {
    return typeof body === 'object' && body !== null && 'code' in body && typeof (body as ApiErrorBody).code === 'string';
}

/** Every browser words the TypeError of a lost connection differently, so it is marked where it happens. */
function markNetworkFailure(error: unknown): unknown {
    if (error instanceof TypeError) (error as ApiError).isNetworkFailure = true;
    return error;
}

/** Whether the connection to the API was lost, before an answer came or while its body was being read. */
export function isNetworkFailure(error: ApiError): boolean {
    return error.isNetworkFailure === true;
}

/**
 * Helper function to determine error message from API error
 * @param error - The error object
 * @param getErrorMessage - Translation function
 * @returns Translated error message
 */
export function getApiErrorMessage(
    error: ApiError,
    getErrorMessage: (key: string) => string,
    getApiErrorTranslationKey: (code: string) => string
): string {
    if (error.body && hasErrorCode(error.body) && error.body.code) {
        return getErrorMessage(getApiErrorTranslationKey(error.body.code));
    } else if (isNetworkFailure(error)) {
        return !window.navigator.onLine 
            ? getErrorMessage('errors.api.networkError') 
            : getErrorMessage('errors.api.apiUnreachable');
    }
    return getErrorMessage('errors.api.unknown');
}
