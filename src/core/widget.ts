import styles from './styles/widget.scss';
import {DateTime} from 'luxon';
import translations from '../translations';
import {debounce, escapeHtml, firstNonBlank, formatDateForDisplay, getApiErrorTranslationKey, resolveActivityName, isBrowserDefaultFont} from '../utils';
import {
    addMinutesToDate,
    calculateDurationLocalWithDates,
    calculateInitialStartDate,
    calculateTimeDifference,
    convertConfigTimeToLocalTime,
    convertLocalTimeToUTC,
    convertLocalTimeToUTCDatetime,
    convertUTCToLocalTime,
    formatDatetime,
    formatLegDateForDisplay,
    getEarlierTime,
    getLaterTime,
    getTimeFormatFromMinutes
} from '../datetimeUtils';

import {PageManager} from '../components/PageManager';
import {UIManager} from '../components/UIManager';
import {DateField} from '../components/DateField';
import {addDaysIso, dateToIso, getDateFieldMode, isoToDate, type RangeValue} from './dateSelection';

import {helpContent} from '../templates/helpContent';
import {getShareOriginDialogHTML} from '../templates/partials/_shareOriginDialog';
import {getResultsSkeletonHTML} from '../templates/partials/_resultsSkeleton';
import {getLocationTypeIconHTML} from '../templates/partials/_locationIcons';

import {
    DEFAULT_CONFIG,
    DEFAULT_STATE,
    ADDRESS_INPUT_DEBOUNCE_MS,
    isCoordinateLocationType
} from '../constants';

import { validateConfig, warnAboutUnknownOptions } from './Validator';
import { ConnectionRenderer } from './ConnectionRenderer';
import { getTransportIcon } from './transportIcons';
import { safeHttpUrl } from './legInfo';
import {
    applySharedActivityToConfig,
    absoluteShareUrlPrefix,
    buildShareUrl,
    defaultShareUrlPrefix,
    findSharedConnectionIndex,
    isValidShareId,
    readShareIdFromUrl,
    resolveShareOrigin
} from './shareConfig';
import { isConnectionDeparted, shouldIncludePastConnections } from './pastConnections';
import { buildDateSlots, globalActivityWindow, usesDateDropdown } from './dateWindows';
import { initialJourneyDateTime, isJourneyMode, type JourneyEndpointRole } from './journeyMode';
import { JourneyController } from './journeyController';

import { ApiService, isNetworkFailure } from '../services';
import { FALLBACK_FONT_STACK, registerFallbackFont } from './fontFallback';
import type { ApiError, FetchOptions } from '../services';

import type {
    WidgetConfig,
    PartialWidgetConfig,
    WidgetState,
    Connection,
    ActivityWindow,
    DateSlot,
    UnavailableReason
} from '../types';
import type { ShareDataResponse } from '../types/api';
import type { ShareContext } from '../types/state';

/** API codes that mean "no (more) connections for this search" rather than a failure. */
const NO_CONNECTION_CODES = /^20(17|18|20|21|22|23|24)\b/;

/**
 * The departure point as it is held in the origin input: the text the user sees plus the
 * coordinates behind it, if the value came from a geocoded pick rather than free text.
 */
interface OriginValue {
    value: string;
    lat: string | null;
    lon: string | null;
}

/**
 * Everything `renderConnectionResults()` draws from. Captured before a re-plan so the
 * journey on screen can be put back when the re-plan turns out to be unusable.
 */
interface ConnectionSnapshot {
    toConnections: Connection[];
    fromConnections: Connection[];
    selectedToConnection: Connection | null;
    selectedFromConnection: Connection | null;
    recommendedToIndex: number;
    recommendedFromIndex: number;
    activity: WidgetState['activity'];
    sharedJourney: WidgetState['sharedJourney'];
    hasMoreBeforeToActivity: boolean | null;
    hasMoreAfterToActivity: boolean | null;
    hasMoreBeforeFromActivity: boolean | null;
    hasMoreAfterFromActivity: boolean | null;
}

/** 
 * Interface for cached DOM elements
 */
interface WidgetElements {
    modal: HTMLElement | null;
    innerContainer: HTMLElement | null;
    formPage: HTMLElement | null;
    resultsPage: HTMLElement | null;
    contentPage: HTMLElement | null;
    originInput: HTMLInputElement | null;
    suggestionsContainer: HTMLElement | null;
    searchBtn: HTMLButtonElement | null;
    backBtn: HTMLButtonElement | null;
    formErrorContainer: HTMLElement | null;
    formDebugContainer: HTMLElement | null;
    resultsErrorContainer: HTMLElement | null;
    resultsInfoContainer: HTMLElement | null;
    resultsDebugContainer: HTMLElement | null;
    infoContainer: HTMLElement | null;
    collapsibleToActivity: HTMLElement | null;
    collapsibleFromActivity: HTMLElement | null;
    responseBox: HTMLElement | null;
    responseBoxBottom: HTMLElement | null;
    topSlider: HTMLElement | null;
    bottomSlider: HTMLElement | null;
    activityTimeBox: HTMLElement | null;
    currentLocationBtn: HTMLButtonElement | null;
    clearInputBtn: HTMLButtonElement | null;
    originError: HTMLElement | null;
    originDot: HTMLElement | null;
    routeRail: HTMLElement | null;
    dateSection: HTMLElement | null;
    dateError: HTMLElement | null;
    toActivityDateDisplay: HTMLElement | null;
    fromActivityDateDisplay: HTMLElement | null;
    formPageMenuButton: HTMLButtonElement | null;
    resultsPageMenuButton: HTMLButtonElement | null;
    contentPageMenuButton: HTMLButtonElement | null;
    formMenuDropdown: HTMLElement | null;
    resultsMenuDropdown: HTMLElement | null;
    contentMenuDropdown: HTMLElement | null;
    contentPageBackBtn: HTMLButtonElement | null;
    contentPageTitle: HTMLElement | null;
    contentPageBody: HTMLElement | null;
    menuModalOverlay?: HTMLElement | null;
    dateSelect?: HTMLSelectElement | null;
    topEarlierBtn: HTMLButtonElement | null;
    topLaterBtn: HTMLButtonElement | null;
    bottomEarlierBtn: HTMLButtonElement | null;
    bottomLaterBtn: HTMLButtonElement | null;
    useFlexToggle: HTMLInputElement | null;
    shareInfoBanner: HTMLElement | null;
    shareOriginOverlay: HTMLElement | null;
    shareOriginText: HTMLElement | null;
    shareOriginInput: HTMLInputElement | null;
    shareOriginSuggestions: HTMLElement | null;
    shareOriginLocationBtn: HTMLElement | null;
    shareOriginStatus: HTMLElement | null;
    shareOriginCloseBtn: HTMLButtonElement | null;
    shareOriginCancelBtn: HTMLButtonElement | null;
    [key: string]: HTMLElement | null | undefined;
}

/** How many recently used starting points the origin field offers. */
const MAX_RECENT_START_LOCATIONS = 3;

/** Container of the widget that shows the page's share link; the others on the page ignore the link. */
let shareLinkContainer: HTMLElement | null = null;

export default class DianaWidget {
    /** Version of this bundle (package.json, set at build time; release-please bumps it). */
    static readonly version: string =
        typeof __DIANA_WIDGET_VERSION__ !== "undefined" ? __DIANA_WIDGET_VERSION__ : "dev";

    // Class property declarations
    defaultConfig: WidgetConfig;
    config: WidgetConfig;
    container: HTMLElement | null;
    shadowRoot: ShadowRoot | null;
    dianaWidgetRootContainer: HTMLElement | null;
    CACHE_KEY_USER_START_LOCATION: string;
    state: WidgetState;
    loadingTextTimeout1: ReturnType<typeof setTimeout> | null;
    /** The API token is no longer accepted; only reloading the page helps. */
    sessionExpired = false;
    loadingTextTimeout2: ReturnType<typeof setTimeout> | null;
    /** Aborted by destroy(): whatever must not outlive the widget is tied to this signal. */
    readonly teardown = new AbortController();
    dateField: DateField | null;
    pageManager: PageManager | null;
    uiManager: UIManager | null;
    elements: WidgetElements;
    debouncedHandleAddressInput: (query: string) => void;
    lastQuery: string;
    /** The newest text looked up for each address field, by the field's container. */
    private fieldLookups = new WeakMap<Element, string>();
    private apiService: ApiService | null;
    private connectionRenderer: ConnectionRenderer | null;

    /** Journey mode (`mode: 'journey'`): the A-to-B form and search. Null in activity mode. */
    journey: JourneyController | null;

    /**
     * Which route field the autocomplete and the current-location lookup work on. Always
     * 'origin' in activity mode; journey mode switches it as the user moves between fields.
     */
    _activeLocationField: JourneyEndpointRole;

    /**
     * Memoised share link, so re-opening the share sheet for an unchanged selection
     * does not POST a second /share/ record. Keyed by connection selection + origin.
     */
    private _shareUrlCache: { key: string; shareId: string } | null;

    /**
     * The origin the currently displayed journey was actually searched with. Used to roll
     * the input and the share banner back when a re-plan from a new departure point fails.
     */
    private _lastSearchedOrigin: OriginValue | null;

    /**
     * Counts the searches; going back to the form counts too. Whoever awaits an answer compares
     * the number from before with this one: a different number means the guest has moved on, and
     * the answer (or error) must not change state or page.
     */
    searchGeneration: number;

    constructor(config: PartialWidgetConfig = {}, containerId: string = "dianaWidgetContainer") {
        warnAboutUnknownOptions(config ?? {});

        // Initialize default config using imported constant
        this.defaultConfig = { ...DEFAULT_CONFIG };
        
        this.config = {...this.defaultConfig, ...config} as WidgetConfig;
        
        // Initialize properties that need default values
        this.shadowRoot = null;
        this.dianaWidgetRootContainer = null;
        this.CACHE_KEY_USER_START_LOCATION = '';
        this.loadingTextTimeout1 = null;
        this.loadingTextTimeout2 = null;
        this.dateField = null;
        this.pageManager = null;
        this.uiManager = null;
        this.elements = {} as WidgetElements;
        this.lastQuery = '';
        this.state = { ...DEFAULT_STATE };
        this.apiService = null;
        this.connectionRenderer = null;
        this._shareUrlCache = null;
        this._lastSearchedOrigin = null;
        this.searchGeneration = 0;
        this.journey = null;
        this._activeLocationField = 'origin';
        const lookUp = debounce((query: string, isCurrent: () => boolean) => this.handleAddressInput(query, isCurrent), ADDRESS_INPUT_DEBOUNCE_MS);
        this.debouncedHandleAddressInput = (query) => lookUp(query, this._typingCheck(query));
        this.teardown.signal.addEventListener('abort', () => lookUp.cancel());
        
        const validationResult = validateConfig(this.config);
        this.config = validationResult.config;
        const configErrors = validationResult.errors;

        // Initialize API service after config validation
        this.apiService = new ApiService(
            this.config,
            () => this._handleSessionExpired(),
            (key: string) => this.t(key)
        );

        if (isJourneyMode(this.config)) {
            this.journey = new JourneyController(this, this.apiService, containerId);
        }

        // Initialize connection renderer after config validation
        this.connectionRenderer = new ConnectionRenderer({
            config: this.config,
            t: (key: string, replacements?: Record<string, string>) => this.t(key, replacements),
            getTransportIcon: (type: string | number) => this.getTransportIcon(type),
            getTransportName: (type: string | number) => this.getTransportName(type)
        });

        this.container = document.getElementById(containerId);
        if (this.container?.shadowRoot) {
            this.shadowRoot = this.container.shadowRoot;
        } else if (this.container) {
            this.shadowRoot = this.container.attachShadow({mode: 'open'});
        }

        if (configErrors.length > 0) {
            this._handleConfigErrors(configErrors, containerId);
            return;
        }

        try {
            this._ignorePastActivityDates();

            // Share links replay an activity search, so journey mode does not open them.
            const shareId = this.journey ? null : readShareIdFromUrl();
            const isShareView = this.config.allowShareView !== false && !!shareId && this._claimShareLink();
            if (isShareView) this.config.shareId = shareId as string;
            this.config.readOnly = isShareView;
            if (this.config.shareURLPrefix === null) this.config.shareURLPrefix = defaultShareUrlPrefix(window.location.href);

            if (!this.container) {
                console.error(`Container with ID "${containerId}" not found.`);
                return;
            }

            if (this.config.displayStartDate || this.config.displayEndDate) {
                const now = DateTime.now().startOf('day');
                const startDate = this.config.displayStartDate ? DateTime.fromISO(this.config.displayStartDate).startOf('day') : null;
                const endDate = this.config.displayEndDate ? DateTime.fromISO(this.config.displayEndDate).startOf('day') : null;
                let shouldDisplay = true;
                if (startDate && now < startDate) shouldDisplay = false;
                if (endDate && now > endDate) shouldDisplay = false;
                if (!shouldDisplay) {
                    this._releaseShareLink();
                    if (this.container) this.container.innerHTML = '';
                    console.info(`DianaWidget: Current date is outside the display range. Widget will not be displayed.`);
                    this._notifyUnavailable('outsideDisplayRange');
                    return;
                }
            }

            if (!isShareView && this.config.hideWhenNoFutureDates && usesDateDropdown(this.config)) {
                const slots = buildDateSlots(this.config, this._todayIso());
                if (slots && slots.length === 0) {
                    this.container.innerHTML = '';
                    console.info(`DianaWidget: No date today or later in dateList/openingHours. Widget will not be displayed.`);
                    this._notifyUnavailable('noFutureDates');
                    return;
                }
            }

            this.CACHE_KEY_USER_START_LOCATION = containerId + '_userStartLocation';

            const style = document.createElement('style');
            style.textContent = `
              #${CSS.escape(containerId)} {
                max-height: var(--diana-max-height, 790px);
              }
            `;
            document.body.appendChild(style);
            this.teardown.signal.addEventListener('abort', () => style.remove());
            this._applySizeOptions();

            let initialSelectedStartDate: Date | null = null;
            let initialSelectedEndDate: Date | null = null;
            if (this.journey) {
                // Today, or the host's journeyDate preset.
                initialSelectedStartDate = isoToDate(initialJourneyDateTime(this.config).date);
            }
            if (this.config.multiday && this.config.activityDurationDaysFixed) {
                if (this.config.overrideActivityEndDate) {
                    const endDt = DateTime.fromISO(this.config.overrideActivityEndDate, {zone: 'utc'});
                    initialSelectedEndDate = endDt.toJSDate();
                    initialSelectedStartDate = endDt.minus({days: this.config.activityDurationDaysFixed - 1}).toJSDate();
                } else if (this.config.overrideActivityStartDate) {
                    const startDt = DateTime.fromISO(this.config.overrideActivityStartDate, {zone: 'utc'});
                    initialSelectedStartDate = startDt.toJSDate();
                    initialSelectedEndDate = startDt.plus({days: this.config.activityDurationDaysFixed - 1}).toJSDate();
                } else if (this.config.activityLatestEndTime && this.config.activityDurationMinutes !== undefined) {
                    initialSelectedStartDate = calculateInitialStartDate(this.config.timezone, this.config.activityLatestEndTime, this.config.activityDurationMinutes);
                    initialSelectedEndDate = DateTime.fromJSDate(initialSelectedStartDate, {zone: 'utc'}).plus({days: this.config.activityDurationDaysFixed - 1}).toJSDate();
                } else {
                    // Fallback: use today in widget timezone as start date when no other config is available
                    const todayInZone = DateTime.now().setZone(this.config.timezone).startOf('day');
                    initialSelectedStartDate = new Date(Date.UTC(todayInZone.year, todayInZone.month - 1, todayInZone.day));
                    initialSelectedEndDate = DateTime.fromJSDate(initialSelectedStartDate, {zone: 'utc'}).plus({days: this.config.activityDurationDaysFixed - 1}).toJSDate();
                }
            }

            if (!initialSelectedStartDate) {
                if (this.config.overrideActivityStartDate) {
                    initialSelectedStartDate = DateTime.fromISO(this.config.overrideActivityStartDate, {zone: 'utc'}).toJSDate();
                } else if (this.config.activityLatestEndTime && this.config.activityDurationMinutes !== undefined) {
                    initialSelectedStartDate = calculateInitialStartDate(this.config.timezone, this.config.activityLatestEndTime, this.config.activityDurationMinutes);
                } else if (this.config.multiday) {
                    // Fallback for multiday: use today in widget timezone as start date
                    const todayInZone = DateTime.now().setZone(this.config.timezone).startOf('day');
                    initialSelectedStartDate = new Date(Date.UTC(todayInZone.year, todayInZone.month - 1, todayInZone.day));
                }
            }
            if (this.config.multiday && !initialSelectedEndDate && initialSelectedStartDate) {
                initialSelectedEndDate = this.config.overrideActivityEndDate
                    ? DateTime.fromISO(this.config.overrideActivityEndDate, {zone: 'utc'}).toJSDate()
                    : DateTime.fromJSDate(initialSelectedStartDate, {zone: 'utc'}).plus({days: this.config.activityDurationDaysFixed || 1}).toJSDate();
            }
            if (this.config.multiday && initialSelectedStartDate && initialSelectedEndDate && DateTime.fromJSDate(initialSelectedEndDate, {zone: 'utc'}) < DateTime.fromJSDate(initialSelectedStartDate, {zone: 'utc'})) {
                initialSelectedEndDate = new Date(initialSelectedStartDate.valueOf());
            }

            // Update state with calculated dates
            this.state.selectedDate = initialSelectedStartDate;
            this.state.selectedEndDate = initialSelectedEndDate;

            // The main initialization logic is now split.
            if (isShareView) {
                // A share ID is present: fetch the share and overwrite the local config with
                // its activity data *before* the DOM is built, because the templates bake the
                // config into HTML strings exactly once.
                this._showBootSkeleton();
                this._loadFromShareID(shareId as string).catch(error => {
                    console.error("Error during shared journey initialization:", error);
                    this._showFatalError(this.t('errors.shareLinkErrorTitle'), error.message, "info", true);
                });
            } else {
                // Otherwise, initialize the DOM for the interactive mode.
                this.initDOM().catch(error => {
                    console.error("Error during async DOM initialization:", error);
                    this._showFatalError(this.t('errors.widgetLoadErrorTitle'), error.message);
                });
            }
        } catch (error) {
            console.error("Failed to initialize Diana GreenConnect Widget:", error);
            const fallbackContainer = document.getElementById(containerId);
            if (fallbackContainer) {
                this._showFallbackUI();
            }
        }
    }

    /**
     * Removes the widget: everything it put on the page, its listeners and timers. Answers of
     * requests that are still under way are dropped. The container stays and can hold a new widget.
     */
    destroy(): void {
        if (this.destroyed) return;
        this.teardown.abort();
        this.searchGeneration++;
        this.state.loading = false;
        [this.loadingTextTimeout1, this.loadingTextTimeout2].forEach(timeout => { if (timeout) clearTimeout(timeout); });
        this._releaseShareLink();
        this.elements = {} as WidgetElements;
        this.dateField = null;
        this.pageManager = null;
        if (this.config.maxWidth) this.container?.style.removeProperty('--diana-max-width');
        if (this.config.maxHeight) this.container?.style.removeProperty('--diana-max-height');
        this.container?.replaceChildren();
        this.shadowRoot?.replaceChildren();
        this.dianaWidgetRootContainer = null;
    }

    get destroyed(): boolean {
        return this.teardown.signal.aborted;
    }

    /**
     * Whether this widget opens the page's share link. With several widgets on a page that is the
     * first one: the link does not tell which activity it belongs to before it is loaded.
     */
    _claimShareLink(): boolean {
        const taken = shareLinkContainer?.isConnected && shareLinkContainer !== this.container;
        if (taken || !this.container) return false;
        shareLinkContainer = this.container;
        return true;
    }

    _releaseShareLink(): void {
        if (shareLinkContainer === this.container) shareLinkContainer = null;
    }

    /**
     * A start date in the past has no connections any more, so the visitor picks the date instead.
     * A tour of several days that has started but not ended keeps its dates.
     */
    _ignorePastActivityDates(): void {
        const {overrideActivityStartDate: start, overrideActivityEndDate, activityDurationDaysFixed: days} = this.config;
        const today = this._todayIso();
        if (!start || start >= today) return;
        if (this.config.multiday) {
            const end = overrideActivityEndDate ?? (days ? addDaysIso(start, Number(days) - 1) : start);
            if (end >= today) return;
        }
        console.warn(`DianaWidget: overrideActivityStartDate '${start}' is in the past and is ignored. The visitor can pick the date.`);
        this.config.overrideActivityStartDate = null;
        this.config.overrideActivityEndDate = null;
    }

    /** maxWidth / maxHeight options -> --diana-max-width / --diana-max-height on the container
     *  (validated in Validator.ts). Without them the CSS defaults (470px / 790px) apply, and the
     *  host page can set the variables itself. */
    _applySizeOptions() {
        if (!this.container) return;
        if (this.config.maxWidth) this.container.style.setProperty('--diana-max-width', String(this.config.maxWidth));
        if (this.config.maxHeight) this.container.style.setProperty('--diana-max-height', String(this.config.maxHeight));
    }

    _applyExternalStyles() {
        // List of CSS custom properties that can be themed from the outside.
        const themableProperties = [
            '--primary-color', '--secondary-color', '--success-color', '--warning-color', '--error-color',
            '--wait-color', '--text-primary', '--text-secondary', '--text-tertiary', '--text-muted',
            '--text-disabled', '--text-error', '--text-info', '--text-warning', '--icon-input-color',
            '--bg-primary', '--bg-secondary', '--bg-tertiary', '--bg-hover', '--bg-error', '--bg-info',
            '--bg-transparent', '--bg-waiting-block', '--border-primary', '--border-secondary',
            '--border-tertiary', '--border-error', '--border-info', '--shadow-verylight', '--shadow-light',
            '--shadow-medium', '--shadow-dark', '--shadow-gray', '--font-family'
        ];

        if (!this.container || !this.dianaWidgetRootContainer) {
            return;
        }

        const hostStyles = getComputedStyle(this.container);

        themableProperties.forEach(prop => {
            const value = hostStyles.getPropertyValue(prop).trim();
            if (value && this.dianaWidgetRootContainer) {
                this.dianaWidgetRootContainer.style.setProperty(prop, value);
            }
        });

        // Font: the page's own font by default; the fontFamily option (or a --font-family set
        // by the host) overrides it; Inter is the fallback when the page set no font at all.
        if (typeof this.config.fontFamily === 'string' && this.config.fontFamily.trim()) {
            this.dianaWidgetRootContainer.style.setProperty('--font-family', this.config.fontFamily.trim());
        } else if (!hostStyles.getPropertyValue('--font-family').trim() && isBrowserDefaultFont(hostStyles.fontFamily)) {
            registerFallbackFont();
            this.dianaWidgetRootContainer.style.setProperty('--font-family', FALLBACK_FONT_STACK);
        }
    }

    _handleConfigErrors(errors, containerId) {
        const container = document.getElementById(containerId);
        if (!container) {
            console.error(`Container with ID "${containerId}" not found.`);
            return;
        }

        if (this.config.dev) {
            const errorMsg = `Configuration Errors:\n- ${errors.join('\n- ')}`;
            console.error("Diana GreenConnect Widget: " + errorMsg);
            const details = document.createElement('pre');
            details.style.cssText = 'text-align: left; white-space: pre-wrap;';
            details.textContent = errorMsg;
            this._showFatalError("Widget Configuration Error", details);
        } else {
            console.error(`Diana GreenConnect Widget: Configuration errors found. Showing fallback. Details: ${errors.join(', ')}`);
            this._showFallbackUI();
        }
    }

    _showFallbackUI(): void {
        this._showFatalError(this.t('errors.widgetLoadErrorTitle'), this.t('errors.api.internalError'));
    }

    t(keyPath: string, replacements: Record<string, string> = {}): string {
        const keys = keyPath.split('.');
        let result: unknown = translations[this.config.language];
        for (const key of keys) {
            result = (result as Record<string, unknown>)?.[key];
            if (!result) break;
        }
        if (!result && this.config.language !== 'EN') {
            let fallbackResult: unknown = translations.EN;
            for (const key of keys) {
                fallbackResult = (fallbackResult as Record<string, unknown>)?.[key];
                if (!fallbackResult) break;
            }
            result = fallbackResult;
        }

        let text: string = (result as string) || `[${keyPath}]`;

        for (const placeholder in replacements) {
            if (Object.hasOwnProperty.call(replacements, placeholder)) {
                const regex = new RegExp(`{${placeholder}}`, 'g');
                text = text.replace(regex, replacements[placeholder]);
            }
        }

        return text;
    }

    async initDOM() {
        this.uiManager = new UIManager();
        const dianaWidgetRootContainer = document.createElement('div');
        dianaWidgetRootContainer.className = 'diana-container';
        if (!this.shadowRoot) return;
        this.shadowRoot.innerHTML = '';

        const styleTag = document.createElement('style');
        styleTag.textContent = styles;
        this.shadowRoot.appendChild(styleTag);

        this.shadowRoot.appendChild(dianaWidgetRootContainer);
        this.dianaWidgetRootContainer = dianaWidgetRootContainer;

        this._applyExternalStyles();

        const templateArgs = {
            config: this.config,
            t: (key) => this.t(key),
            state: this.state,
            formatDateForDisplay,
            formatDatetime,
            getTransportIcon: (type) => this.getTransportIcon(type)
        };

        const formPageHTML = await this.uiManager.loadTemplate(this.journey ? 'journeyFormPageTemplate' : 'formPageTemplate', templateArgs);
        const resultsPageHTML = await this.uiManager.loadTemplate('resultsPageTemplate', templateArgs);
        const contentPageHTML = await this.uiManager.loadTemplate('contentPageTemplate', templateArgs);

        if (this.destroyed) return;

        // Sibling of the modal rather than a child: `.diana-container` is the positioned,
        // non-scrolling box, so the overlay covers the widget instead of scrolling away
        // with `.modal-content`.
        this.dianaWidgetRootContainer.innerHTML = `
          <div id="activityModal" class="modal visible">
            <div id="innerContainer" class="modal-content">
              ${formPageHTML}
              ${resultsPageHTML}
              ${contentPageHTML}
            </div>
          </div>
          ${getShareOriginDialogHTML({t: (key) => this.t(key)})}
        `;

        this.cacheDOMElements();
        this.pageManager = new PageManager(
            this.elements.formPage,
            this.elements.resultsPage,
            this.elements.innerContainer,
            this.elements.contentPage
        );

        this.setupAccessibility();
        this.setupEventListeners();
        this._initDateField();
        if (this.journey) this.journey.init();
        else this._initializeOriginInputWithOverridesAndCache();
    }

    _setupDateInput(): void {
        if (!usesDateDropdown(this.config)) return;

        const slots = buildDateSlots(this.config, this._todayIso()) ?? [];
        this.state.dateSlots = slots;
        this.state.selectedDateSlot = null;
        // Store availableDates as DateTime[] on state (one per distinct date)
        this.state.availableDates = [...new Set(slots.map(slot => slot.date))]
            .map(d => DateTime.fromISO(d, {zone: 'utc'}).startOf('day'));

        if (slots.length === 0) return;
        const dateContainer = this.elements.dateSection;
        if (!dateContainer) return;

        dateContainer.innerHTML = '';
        dateContainer.className = 'date-select-container';

        const label = document.createElement('label');
        label.htmlFor = 'diana-date-select';
        label.textContent = this.t('activityDate');
        label.className = 'form-label';
        dateContainer.appendChild(label);

        const select = document.createElement('select');
        select.id = 'diana-date-select';
        slots.forEach((slot, index) => {
            const option = document.createElement('option');
            option.value = String(index);
            option.dataset.date = slot.date;
            option.textContent = this.formatDateSlotLabel(slot);
            select.appendChild(option);
        });
        dateContainer.appendChild(select);
        this.elements.dateSelect = select;

        this._selectDateSlot(0);

        select.addEventListener('change', (e) => {
            this._selectDateSlot(parseInt((e.target as HTMLSelectElement).value, 10));
        });
    }

    /** Selects a dropdown option: its window becomes the active one, its date the selected date. */
    _selectDateSlot(index: number): void {
        const slot = this.state.dateSlots?.[index];
        if (!slot) return;
        this.state.selectedDateSlot = slot;
        this.onDateSelectedByButton(DateTime.fromISO(slot.date, {zone: 'utc'}).toJSDate());
    }

    /** "Fr, 18. Dez 2026", plus " · 15:00–21:00" when the date has its own time window. */
    formatDateSlotLabel(slot: DateSlot): string {
        const dateLabel = this.formatDateForSelect(DateTime.fromISO(slot.date, {zone: 'utc'}));
        return slot.rangeLabel ? `${dateLabel} · ${slot.rangeLabel}` : dateLabel;
    }

    /** Today's date (YYYY-MM-DD) in the widget's timezone. */
    _todayIso(): string {
        return DateTime.now().setZone(this.config.timezone).toISODate() as string;
    }

    /**
     * The activity time window that applies to the current selection: the selected dropdown
     * option's own window (dateList / openingHours), otherwise the global activity* options.
     */
    _getActivityWindow(): ActivityWindow {
        return this.state.selectedDateSlot?.window ?? globalActivityWindow(this.config);
    }

    /** Tells the host page that the widget decided not to render. */
    _notifyUnavailable(reason: UnavailableReason): void {
        if (typeof this.config.onUnavailable !== 'function') return;
        try {
            this.config.onUnavailable(reason);
        } catch (e) {
            console.error("Error executing onUnavailable callback:", e);
        }
    }

    formatDateForSelect(luxonDate: DateTime): string {
        const localeMap = {EN: 'en-GB', DE: 'de-DE', FR: 'fr-FR', IT: 'it-IT', TH: 'th-TH', ES: 'es-ES'};
        const locale = localeMap[this.config.language] || (this.config.language ? `${this.config.language.toLowerCase()}-${this.config.language.toUpperCase()}` : 'en-GB');
        return luxonDate.setLocale(locale).toFormat('ccc, dd. MMM yyyy');
    }

    /**
     * Sets the selected activity date from outside the widget.
     * @param {string} dateString - The date to set, in 'YYYY-MM-DD' format.
     */
    setSelectedDate(dateString) {
        if (this.destroyed) return;
        try {
            const newDateDt = DateTime.fromISO(dateString, {zone: 'utc'}).startOf('day');
            if (!newDateDt.isValid) {
                console.error(`DianaWidget.setSelectedDate: Invalid date string provided: "${dateString}"`);
                return;
            }

            const today = DateTime.now().setZone(this.config.timezone).startOf('day');
            if (newDateDt < today) {
                console.warn(`DianaWidget.setSelectedDate: Past date provided: "${dateString}". Date not set.`);
                return;
            }

            const newDate = newDateDt.toJSDate();

            if (this.elements.dateSelect) { // The dropdown is active
                const isoDate = newDateDt.toISODate();
                // A date with several opening blocks selects its first block.
                const index = (this.state.dateSlots ?? []).findIndex(slot => slot.date === isoDate);
                if (index >= 0) {
                    this.elements.dateSelect.value = String(index);
                    this._selectDateSlot(index);
                } else {
                    console.warn(`DianaWidget.setSelectedDate: Date "${dateString}" is not in the provided dateList.`);
                }
            } else { // The standard date picker is active
                this.onDateSelectedByButton(newDate);
            }
        } catch (error) {
            console.error(`DianaWidget.setSelectedDate: Error setting date.`, error);
        }
    }


    _initializeOriginInputWithOverridesAndCache() {
        if (!this.elements || !this.elements.originInput) return;
        const originInput = this.elements.originInput;
        if (this.config.overrideUserStartLocation) {
            originInput.value = this.config.overrideUserStartLocation;
            if (isCoordinateLocationType(this.config.overrideUserStartLocationType)) {
                const parts = this.config.overrideUserStartLocation.split(',');
                if (parts.length === 2) {
                    originInput.setAttribute('data-lat', parts[0].trim());
                    originInput.setAttribute('data-lon', parts[1].trim());
                }
            } else {
                originInput.setAttribute('data-location-type', this.config.overrideUserStartLocationType ?? 'address');
            }
            // A display name only changes what the field shows; the search keeps sending the
            // override itself (with its type) until the user types something else.
            const displayName = firstNonBlank(this.config.overrideUserStartLocationDisplayName);
            if (displayName) {
                originInput.value = displayName;
                if (!isCoordinateLocationType(this.config.overrideUserStartLocationType)) {
                    originInput.setAttribute('data-location-value', this.config.overrideUserStartLocation);
                }
            }

            // Only disable the field if disableUserStartLocationField is true
            if (this.config.disableUserStartLocationField) {
                originInput.disabled = true;
                originInput.classList.add('disabled');
            }
            this._syncOriginInputButtons();
            return;
        }
        const cachedLocation = this._getCachedStartLocation();
        if (cachedLocation) {
            originInput.value = cachedLocation.value;
            if (cachedLocation.lat && cachedLocation.lon) {
                originInput.setAttribute('data-lat', cachedLocation.lat);
                originInput.setAttribute('data-lon', cachedLocation.lon);
            }
        }

        this._syncOriginInputButtons();
    }

    /**
     * Shows the clear button while the origin field has text, the current-location button
     * otherwise, and marks the route as resolved once the origin has coordinates.
     */
    _syncOriginInputButtons(): void {
        const {originInput, clearInputBtn, currentLocationBtn} = this.elements;
        if (this.journey) {
            this.journey.syncFieldButtons('origin');
            this.journey.syncRouteState();
            return;
        }
        if (!originInput || !clearInputBtn || !currentLocationBtn) return;
        const locked = originInput.classList.contains('disabled');
        const hasValue = !!originInput.value.trim();
        clearInputBtn.hidden = locked || !hasValue;
        currentLocationBtn.hidden = locked || hasValue;
        // A place matched to coordinates fills the origin dot and makes the route line solid.
        const resolved = originInput.hasAttribute('data-lat');
        this.elements.originDot?.classList.toggle('is-resolved', resolved);
        this.elements.routeRail?.classList.toggle('is-resolved', resolved);
    }

    /**
     * Flags the origin field as needing attention (or clears the flag). An optional message
     * is shown directly under the field, where the user is looking.
     */
    _markOriginInvalid(invalid: boolean, message: string | null = null): void {
        const input = this.elements.originInput;
        if (!input) return;
        if (invalid) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
        const errorEl = this.elements.originError;
        if (errorEl) {
            errorEl.textContent = invalid && message ? message : '';
            errorEl.hidden = !(invalid && message);
        }
    }

    _shouldCacheUserStartLocation() {
        const cacheConfig = this.config.cacheUserStartLocation;
        if (typeof cacheConfig === 'function') {
            try {
                return !!cacheConfig();
            } catch (error) {
                console.error("Error executing cacheUserStartLocation callback:", error);
                return false;
            }
        }
        return !!cacheConfig;
    }

    _getCachedStartLocation() {
        if (!this._shouldCacheUserStartLocation()) return null;
        try {
            const cachedItem = localStorage.getItem(this.CACHE_KEY_USER_START_LOCATION);
            if (!cachedItem) return null;
            const data = JSON.parse(cachedItem);
            const now = Date.now();
            const ttlMilliseconds = this.config.userStartLocationCacheTTLMinutes * 60 * 1000;
            if (now < data.timestamp + ttlMilliseconds) {
                return data;
            } else {
                localStorage.removeItem(this.CACHE_KEY_USER_START_LOCATION);
                return null;
            }
        } catch (error) {
            console.error("Error retrieving cached start location:", error);
            return null;
        }
    }

    _setCachedStartLocation(value, lat, lon) {
        if (!this._shouldCacheUserStartLocation()) return;
        try {
            const locationData = {
                value: value, lat: lat ? lat.toString() : null, lon: lon ? lon.toString() : null, timestamp: Date.now()
            };
            localStorage.setItem(this.CACHE_KEY_USER_START_LOCATION, JSON.stringify(locationData));
            if (locationData.lat && locationData.lon) {
                const others = this._getRecentStartLocations().filter(entry => entry.value !== value);
                localStorage.setItem(this._recentStartLocationsKey(), JSON.stringify([locationData, ...others].slice(0, MAX_RECENT_START_LOCATIONS)));
            }
        } catch (error) {
            console.error("Error saving start location to cache:", error);
        }
    }

    _recentStartLocationsKey(): string {
        return `${this.CACHE_KEY_USER_START_LOCATION}_recent`;
    }

    /** Places the user picked before (newest first), within the same TTL as the cached start location. */
    _getRecentStartLocations(): Array<{value: string; lat: string; lon: string; timestamp: number}> {
        if (!this._shouldCacheUserStartLocation()) return [];
        try {
            const entries = JSON.parse(localStorage.getItem(this._recentStartLocationsKey()) || '[]');
            const ttlMilliseconds = this.config.userStartLocationCacheTTLMinutes * 60 * 1000;
            return Array.isArray(entries)
                ? entries.filter(entry => entry && entry.value && entry.lat && entry.lon && Date.now() < entry.timestamp + ttlMilliseconds)
                : [];
        } catch {
            return [];
        }
    }

    /** Offers recent starting points while the origin field is empty and focused. */
    _showRecentOrigins(): void {
        const recent = this._getRecentStartLocations();
        this.state.suggestions = recent.map(entry => ({
            type: 'Feature',
            geometry: {type: 'Point', coordinates: [Number(entry.lon), Number(entry.lat)]},
            properties: {},
            diana_properties: {display_name: entry.value, location_type: 'recent'},
        })) as unknown as typeof this.state.suggestions;
        this.renderSuggestions(recent.length > 0 ? {text: this.t('recentOrigins'), isHeading: true} : null);
    }

    cacheDOMElements() {
        if (!this.shadowRoot) {
            this.elements = {} as WidgetElements;
            return;
        }
        this.elements = {
            modal: this.shadowRoot.querySelector("#activityModal"),
            innerContainer: this.shadowRoot.querySelector("#innerContainer"),
            formPage: this.shadowRoot.querySelector("#formPage"),
            resultsPage: this.shadowRoot.querySelector("#resultsPage"),
            contentPage: this.shadowRoot.querySelector("#contentPage"),
            originInput: this.shadowRoot.querySelector("#originInput"),
            destinationInput: this.shadowRoot.querySelector<HTMLInputElement>("#destinationInput"),
            suggestionsContainer: this.shadowRoot.querySelector("#suggestions"),
            searchBtn: this.shadowRoot.querySelector("#searchBtn"),
            backBtn: this.shadowRoot.querySelector("#backBtn"),
            formErrorContainer: this.shadowRoot.querySelector("#formErrorContainer"),
            formDebugContainer: this.shadowRoot.querySelector("#formDebugContainer"),
            resultsErrorContainer: this.shadowRoot.querySelector("#resultsErrorContainer"),
            resultsInfoContainer: this.shadowRoot.querySelector("#resultsInfoContainer"),
            resultsDebugContainer: this.shadowRoot.querySelector("#resultsDebugContainer"),
            infoContainer: this.shadowRoot.querySelector("#infoContainer"),

            collapsibleToActivity: this.shadowRoot.querySelector("#collapsibleToActivity"),
            collapsibleFromActivity: this.shadowRoot.querySelector("#collapsibleFromActivity"),
            responseBox: this.shadowRoot.querySelector("#responseBox"),
            responseBoxBottom: this.shadowRoot.querySelector("#responseBox-bottom"),

            topSlider: this.shadowRoot.querySelector("#topSlider"),
            bottomSlider: this.shadowRoot.querySelector("#bottomSlider"),
            activityTimeBox: this.shadowRoot.querySelector("#activity-time"),
            currentLocationBtn: this.shadowRoot.querySelector("#currentLocationBtn"),
            clearInputBtn: this.shadowRoot.querySelector("#clearInputBtn"),
            originError: this.shadowRoot.querySelector("#originError"),
            originDot: this.shadowRoot.querySelector("#originDot"),
            routeRail: this.shadowRoot.querySelector("#routeRail"),
            dateSection: this.shadowRoot.querySelector("#dateSection"),
            dateError: this.shadowRoot.querySelector("#dateError"),
            toActivityDateDisplay: this.shadowRoot.querySelector("#toActivityDateDisplay"),
            fromActivityDateDisplay: this.shadowRoot.querySelector("#fromActivityDateDisplay"),

            // Menu elements
            formPageMenuButton: this.shadowRoot.querySelector("#formPage .menu-btn-dots"),
            resultsPageMenuButton: this.shadowRoot.querySelector("#resultsPage .menu-btn-dots"),
            contentPageMenuButton: this.shadowRoot.querySelector("#contentPage .menu-btn-dots"),
            formMenuDropdown: this.shadowRoot.querySelector("#formMenuDropdown"),
            resultsMenuDropdown: this.shadowRoot.querySelector("#resultsMenuDropdown"),
            contentMenuDropdown: this.shadowRoot.querySelector("#contentMenuDropdown"),

            // Page-specific elements
            contentPageBackBtn: this.shadowRoot.querySelector("#contentPageBackBtn"),
            contentPageTitle: this.shadowRoot.querySelector("#contentPageTitle"),
            contentPageBody: this.shadowRoot.querySelector("#contentPageBody"),

            // Scroll buttons
            topEarlierBtn: this.shadowRoot.querySelector("#topEarlierBtn"),
            topLaterBtn: this.shadowRoot.querySelector("#topLaterBtn"),
            bottomEarlierBtn: this.shadowRoot.querySelector("#bottomEarlierBtn"),
            bottomLaterBtn: this.shadowRoot.querySelector("#bottomLaterBtn"),

            // On-demand transit (Bedarfsverkehr) toggle
            useFlexToggle: this.shadowRoot.querySelector("#useFlexToggle"),

            // Share mode UI
            shareInfoBanner: this.shadowRoot.querySelector("#shareInfoBanner"),
            shareOriginOverlay: this.shadowRoot.querySelector("#shareOriginOverlay"),
            shareOriginText: this.shadowRoot.querySelector("#shareOriginText"),
            shareOriginInput: this.shadowRoot.querySelector("#shareOriginInput"),
            shareOriginSuggestions: this.shadowRoot.querySelector("#shareOriginSuggestions"),
            shareOriginLocationBtn: this.shadowRoot.querySelector("#shareOriginLocationBtn"),
            shareOriginStatus: this.shadowRoot.querySelector("#shareOriginStatus"),
            shareOriginCloseBtn: this.shadowRoot.querySelector("#shareOriginCloseBtn"),
            shareOriginCancelBtn: this.shadowRoot.querySelector("#shareOriginCancelBtn"),
        };
    }

    setupAccessibility() {
        if (!this.elements) return; // Guard against elements not being cached yet

        if (this.elements.originInput) {
            this.elements.originInput.setAttribute('aria-autocomplete', 'list');
            this.elements.originInput.setAttribute('aria-controls', 'suggestions');
            this.elements.originInput.setAttribute('aria-expanded', 'false');
        }


        if (this.elements.backBtn) this.elements.backBtn.setAttribute('aria-label', this.t('ariaLabels.backButton'));
        if (this.elements.contentPageBackBtn) this.elements.contentPageBackBtn.setAttribute('aria-label', this.t('ariaLabels.backButton'));

        if (this.elements.currentLocationBtn) {
            this.elements.currentLocationBtn.setAttribute('aria-label', this.t('useCurrentLocation'));
        }
        if (this.elements.clearInputBtn) {
            this.elements.clearInputBtn.setAttribute('aria-label', this.t('clearInput'));
        }
        if (this.elements.responseBox) this.elements.responseBox.setAttribute('aria-busy', 'false');
        if (this.elements.responseBoxBottom) this.elements.responseBoxBottom.setAttribute('aria-busy', 'false');

        if (this.elements.formPageMenuButton) this.elements.formPageMenuButton.setAttribute('aria-label', this.t('ariaLabels.menuButton'));
        if (this.elements.resultsPageMenuButton) this.elements.resultsPageMenuButton.setAttribute('aria-label', this.t('ariaLabels.menuButton'));
        if (this.elements.contentPageMenuButton) this.elements.contentPageMenuButton.setAttribute('aria-label', this.t('ariaLabels.menuButton'));
    }

    setupEventListeners() {
        if (!this.elements) return;

        // Allow event listeners if either no override is set, or override is set but field is not disabled
        const shouldEnableOriginInput = !this.config.overrideUserStartLocation || 
                                       (this.config.overrideUserStartLocation && !this.config.disableUserStartLocationField);
        
        if (shouldEnableOriginInput && this.elements.originInput) {
            this.elements.originInput.addEventListener('input', (e) => {
                this.elements.originInput!.removeAttribute("data-lat");
                this.elements.originInput!.removeAttribute("data-lon");
                this.elements.originInput!.removeAttribute("data-location-value");
                this.elements.originInput!.removeAttribute("data-location-type");
                this.clearMessages();
                const target = e.target as HTMLInputElement;
                this._markOriginInvalid(false);
                this.debouncedHandleAddressInput(target.value.trim());
                this._syncOriginInputButtons();
            });
            if (this.elements.suggestionsContainer) {
                this.elements.suggestionsContainer.addEventListener('click', (e) => {
                    const target = e.target as HTMLElement;
                    // closest(): the row now wraps an icon and a text span, so the click
                    // target is usually a child rather than .suggestion-item itself.
                    const item = target.closest('.suggestion-item') as HTMLElement | null;
                    if (item) this.handleSuggestionSelect(item.dataset.value, item.dataset.lat, item.dataset.lon);
                });
            }

            this.elements.originInput.addEventListener('keydown', (e) => this._handleOriginInputKeydown(e));
            this.elements.originInput.addEventListener('focus', () => {
                if (!this.elements.originInput?.value.trim()) this._showRecentOrigins();
            });
            if (this.elements.currentLocationBtn) this.elements.currentLocationBtn.addEventListener('click', () => this.handleCurrentLocation());

            if (this.elements.clearInputBtn) this.elements.clearInputBtn.addEventListener('click', () => {
                if (!this.elements.originInput) return;
                this.elements.originInput.value = '';
                this.elements.originInput.removeAttribute("data-lat");
                this.elements.originInput.removeAttribute("data-lon");
                this.elements.originInput.removeAttribute("data-location-value");
                this.elements.originInput.removeAttribute("data-location-type");
                this._syncOriginInputButtons();
                this.elements.originInput.focus();
                this._showRecentOrigins();
            });
        }
        if (this.elements.searchBtn) this.elements.searchBtn.addEventListener('click', (e) => {
            e.preventDefault();
            this.handleSearch();
        });

        if (this.elements.useFlexToggle) {
            this.elements.useFlexToggle.addEventListener('change', (e) => {
                this.state.useFlex = (e.target as HTMLInputElement).checked;
                // A different set of connections is a different journey, so any share link
                // we already minted no longer describes what the user would share.
                this._shareUrlCache = null;
            });
        }

        // Delegated: the banner's inner HTML is rebuilt on every results render.
        if (this.elements.shareInfoBanner) {
            this.elements.shareInfoBanner.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                if (target.closest('[data-action="change-share-origin"]')) {
                    this._showShareOriginDialog();
                }
            });
        }

        this._setupShareOriginDialogListeners();

        if (this.elements.backBtn) this.elements.backBtn.addEventListener('click', () => this.navigateToForm());
        if (this.elements.contentPageBackBtn) this.elements.contentPageBackBtn.addEventListener('click', () => this.closeMenuOrContentPage());

        this.elements.collapsibleToActivity?.addEventListener('click', () => this.toggleCollapsible('to'));
        this.elements.collapsibleFromActivity?.addEventListener('click', () => this.toggleCollapsible('from'));
        this._setupCollapsibleAccessibility('to');
        this._setupCollapsibleAccessibility('from');

        if (this.elements.responseBox) {
            this.elements.responseBox.addEventListener('click', (e) => {
                this.handleBuyTicketClick(e);
                this.handleLegInfoClick(e);
            });
        }
        if (this.elements.responseBoxBottom) {
            this.elements.responseBoxBottom.addEventListener('click', (e) => {
                this.handleBuyTicketClick(e);
                this.handleLegInfoClick(e);
            });
        }


        // --- Generic Menu Handling ---
        const menuButtons = [this.elements.formPageMenuButton, this.elements.resultsPageMenuButton, this.elements.contentPageMenuButton];
        const menuDropdowns = [this.elements.formMenuDropdown, this.elements.resultsMenuDropdown, this.elements.contentMenuDropdown];

        menuButtons.forEach((button, index) => {
            if (button) {
                button.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const dropdown = menuDropdowns[index];
                    if (!dropdown) return;

                    const isVisible = dropdown.style.display === 'block';
                    // Close all dropdowns first
                    this._closeMenus();
                    // Toggle the clicked one
                    if (!isVisible) {
                        dropdown.style.display = 'block';
                        button.setAttribute('aria-expanded', 'true');
                    }
                });
                button.parentElement?.addEventListener('keydown', (e) => {
                    if (e.key !== 'Escape' || menuDropdowns[index]?.style.display !== 'block') return;
                    e.stopPropagation();
                    this._closeMenus();
                    button.focus();
                });
            }
        });

        menuDropdowns.forEach(dropdown => {
            if (dropdown) {
                dropdown.addEventListener('click', (e) => {
                    const target = e.target as HTMLElement;
                    const menuItem = target.closest('.menu-dropdown-item') as HTMLElement | null;
                    if (menuItem) {
                        if (menuItem.classList.contains('disabled')) {
                            e.preventDefault();
                            return; // Do nothing if disabled
                        }
                        if (menuItem.dataset.action === 'share') {
                            e.preventDefault();
                            this.handleShare();
                        } else if (menuItem.dataset.contentKey) {
                            e.preventDefault();
                            this.navigateToContentPage(menuItem.dataset.contentKey);
                        }
                        // For external links (like imprint), don't prevent default - let them navigate normally
                        // Close all dropdowns
                        this._closeMenus();
                    }
                });
            }
        });

        document.addEventListener("click", (e) => {
            const target = e.target as Node;
            // Inside the shadow root e.target is the host element, so check the composed path.
            // The origin field's container (input, clear and location buttons) counts as inside.
            const path = e.composedPath();
            const originField = this.elements.originInput?.parentElement;
            const clickedInOriginField = (this.elements.suggestionsContainer && path.includes(this.elements.suggestionsContainer))
                || (originField && path.includes(originField));
            // Journey mode closes each field's list itself (JourneyController).
            if (!this.journey && this.elements.suggestionsContainer?.style.display === 'block' && !clickedInOriginField) {
                this.state.suggestions = [];
                this.renderSuggestions();
            }
            // Close menu dropdowns if click is outside
            const clickedInsideMenu = menuButtons.some(b => b && b.contains(target)) || menuDropdowns.some(d => d && d.style.display === 'block' && d.contains(target));
            if (!clickedInsideMenu) this._closeMenus();
        }, {signal: this.teardown.signal});
    }

    _closeMenus(): void {
        [this.elements.formMenuDropdown, this.elements.resultsMenuDropdown, this.elements.contentMenuDropdown].forEach(dropdown => {
            if (dropdown) dropdown.style.display = 'none';
        });
        [this.elements.formPageMenuButton, this.elements.resultsPageMenuButton, this.elements.contentPageMenuButton].forEach(button => {
            button?.setAttribute('aria-expanded', 'false');
        });
    }

    /**
     * Toggles the collapsible state of a journey box, if it has content.
     * @param {string} type - 'to' or 'from'.
     */
    /**
     * Makes a journey summary header operable as a disclosure button for keyboard and
     * screen-reader users. The container's classes are changed from many places, so the
     * ARIA state is kept in sync by observing them instead of updating every call site.
     */
    _setupCollapsibleAccessibility(type: 'to' | 'from'): void {
        const container = type === 'to' ? this.elements.collapsibleToActivity : this.elements.collapsibleFromActivity;
        const header = container?.querySelector('.collapsible-header') as HTMLElement | null;
        const content = type === 'to' ? this.elements.responseBox : this.elements.responseBoxBottom;
        if (!container || !header) return;

        header.setAttribute('role', 'button');
        if (content?.id) header.setAttribute('aria-controls', content.id);

        const sync = () => {
            const enabled = container.classList.contains('has-summary');
            header.tabIndex = enabled ? 0 : -1;
            header.setAttribute('aria-disabled', String(!enabled));
            header.setAttribute('aria-expanded', String(enabled && container.classList.contains('expanded')));
        };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(container, {attributes: true, attributeFilter: ['class']});
        this.teardown.signal.addEventListener('abort', () => observer.disconnect());

        header.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                this.toggleCollapsible(type);
            }
        });
    }

    toggleCollapsible(type: string): void {
        const container = type === 'to'
            ? this.elements.collapsibleToActivity
            : this.elements.collapsibleFromActivity;

        if (container && container.classList.contains('has-summary')) {
            container.classList.toggle('expanded');
        }
    }

    _handleSessionExpired(): void {
        if (this.destroyed) return;
        this.sessionExpired = true;
        // Disable UI elements to prevent further interaction
        const elementsToDisable = [
            this.elements.originInput,
            this.elements.destinationInput as HTMLInputElement | null | undefined,
            this.elements.searchBtn,
            this.elements.currentLocationBtn,
            this.elements.clearInputBtn,
            this.elements.dateSelect
        ];
        this.dateField?.setDisabled(true);

        elementsToDisable.forEach(el => {
            if (el) {
                el.disabled = true;
                el.style.pointerEvents = 'none';
                el.classList.add('disabled-by-session-expiry');
            }
        });

        // Shown on both pages: the session can expire on either, and the guest can still go back.
        const containers = [this.elements.formErrorContainer, this.elements.resultsErrorContainer];
        containers.forEach(container => {
            if (!container) return;
            container.replaceChildren(this._createSessionExpiredMessage());
            container.style.display = 'block';
            container.setAttribute('role', 'alert');
        });

        // While a shared journey is still loading there are no pages yet, only the skeleton.
        if (!containers.some(Boolean)) {
            this._showFatalError(this.t('errors.shareLinkErrorTitle'), this._createSessionExpiredMessage());
        }
    }

    _createSessionExpiredMessage(): HTMLElement {
        const message = document.createElement('div');
        message.className = 'session-expired-message';

        const text = document.createElement('span');
        text.textContent = this.t('errors.sessionExpired');
        message.appendChild(text);

        const reloadButton = document.createElement('button');
        reloadButton.type = 'button';
        reloadButton.textContent = this.t('reloadPage');
        reloadButton.className = 'reload-button';
        reloadButton.onclick = () => window.location.reload();
        message.appendChild(reloadButton);
        return message;
    }

    /**
     * Makes an authenticated API request using the ApiService
     * @param url - URL to fetch
     * @param options - Fetch options
     * @param isRetry - Whether this is a retry (used internally by ApiService)
     * @returns Promise resolving to the Response
     * @throws ApiError on failure
     */
    async _fetchApi(url: string, options: FetchOptions = {}, isRetry: boolean = false): Promise<Response> {
        if (!this.apiService) {
            throw new Error('ApiService not initialized');
        }
        return this.apiService.fetch(url, options, isRetry);
    }


    async handleCurrentLocation(): Promise<void> {
        this.clearMessages();
        this._markOriginInvalid(false);
        if (!navigator.geolocation) {
            this._showOriginLookupError(this.t('errors.geolocationNotSupported'));
            return;
        }
        const locationBtn = this._isShareOriginDialogOpen()
            ? this.elements.shareOriginLocationBtn
            : this.journey
                ? this.journey.field(this._activeLocationField).locateBtn
                : this.elements.currentLocationBtn;
        if (locationBtn) {
            (locationBtn as HTMLButtonElement).disabled = true;
            locationBtn.setAttribute('aria-busy', 'true');
        }
        const activeInput = this._originSearchTarget().input;
        if (activeInput) activeInput.disabled = true;

        this._setOriginLookupStatus(this.t('infos.fetchingLocation'));
        try {
            const position = await new Promise<GeolocationPosition>((resolve, reject) => {
                navigator.geolocation.getCurrentPosition(resolve, reject, {
                    enableHighAccuracy: true, timeout: 10000, maximumAge: 0
                });
            });
            if (this.destroyed) return;
            const {latitude, longitude} = position.coords;
            await this.fetchReverseGeocode(latitude, longitude);
        } catch (error) {
            if (this.destroyed) return;
            let errorMsg = this.t('errors.geolocationError');
            const geoError = error as GeolocationPositionError;
            if (geoError.code) {
                switch (geoError.code) {
                    case geoError.PERMISSION_DENIED:
                        errorMsg = this.t('errors.geolocationPermissionDenied');
                        break;
                    case geoError.POSITION_UNAVAILABLE:
                        errorMsg = this.t('errors.geolocationPositionUnavailable');
                        break;
                    case geoError.TIMEOUT:
                        errorMsg = this.t('errors.geolocationTimeout');
                        break;
                }
            }
            this._showOriginLookupError(errorMsg);
        } finally {
            if (locationBtn) {
                (locationBtn as HTMLButtonElement).disabled = false;
                locationBtn.removeAttribute('aria-busy');
            }
            if (activeInput) activeInput.disabled = false;
            this._setOriginLookupStatus(null);
        }
    }

    /**
     * Shows what a location lookup is doing inside the origin field (as its placeholder, while
     * the field is empty and disabled), so nothing above the form appears and pushes it down.
     * The change-origin dialog keeps its own status line.
     */
    _setOriginLookupStatus(message: string | null): void {
        if (this._isShareOriginDialogOpen()) {
            if (message) this.showInfo(message);
            else if (this.state.info) this.showInfo(null);
            return;
        }
        const input = this._originSearchTarget().input;
        if (!input) return;
        if (message) {
            if (input.dataset.defaultPlaceholder === undefined) input.dataset.defaultPlaceholder = input.placeholder;
            input.placeholder = message;
        } else if (input.dataset.defaultPlaceholder !== undefined) {
            input.placeholder = input.dataset.defaultPlaceholder;
            delete input.dataset.defaultPlaceholder;
        }
    }

    /** A failed location lookup, shown under the origin field (or in the change-origin dialog). */
    _showOriginLookupError(message: string): void {
        if (this._isShareOriginDialogOpen()) {
            this.showError(message, 'form');
            return;
        }
        if (this.journey) {
            this.journey.markInvalid(this._activeLocationField, true, message);
            return;
        }
        this._markOriginInvalid(true, message);
    }

    async fetchReverseGeocode(latitude: number, longitude: number): Promise<void> {
        this._setOriginLookupStatus(this.t('infos.fetchingAddress'));
        try {
            const response = await this._fetchApi(
                `${this.config.apiBaseUrl}/reverse-geocode?lat=${latitude}&lon=${longitude}`,
                {
                    method: 'GET',
                    headers: {'Content-Type': 'application/json'}
                });

            const data = await response.json();
            if (this.destroyed) return;
            if (data.features && data.features.length > 0 && data.features[0].diana_properties && data.features[0].diana_properties.display_name) {
                const displayName = data.features[0].diana_properties.display_name;
                const fromDialog = this._isShareOriginDialogOpen();

                this.state.suggestions = [];
                this.renderSuggestions();

                if (this.journey && this._activeLocationField === 'destination') {
                    this.journey.applyPickedDestination(displayName, latitude, longitude);
                    this.clearMessages();
                    return;
                }

                this._setOriginInputValue(displayName, latitude, longitude);
                this.clearMessages();
                if (!this.state.shareContext) this._setCachedStartLocation(displayName, latitude, longitude);
                this._shareUrlCache = null;

                if (fromDialog) this._hideShareOriginDialog();

                void this._handleOriginChangedInShareMode();
            } else {
                const userMessage = this.t('errors.reverseGeocodeNoResults');
                throw Object.assign(new Error(userMessage), {userMessage});
            }
        } catch (error) {
            if (error.isSessionExpired || this.destroyed) return;

            console.error("Reverse geocode error:", error);
            let errorMessage;
            if (error.body && typeof error.body === 'object' && error.body.code) {
                errorMessage = this.t(getApiErrorTranslationKey(error.body.code));
            } else if (isNetworkFailure(error)) {
                errorMessage = !window.navigator.onLine ? this.t('errors.api.networkError') : this.t('errors.api.apiUnreachable');
            } else {
                errorMessage = error.userMessage ?? this.t('errors.api.unknown');
            }
            this._showOriginLookupError(errorMessage);
        } finally {
            this._setOriginLookupStatus(null);
        }
    }

    /** Whether a field still holds this text, not yet matched to a place. */
    _isStillTyped(input: HTMLInputElement | null, query: string): boolean {
        return !!input && !input.hasAttribute('data-lat') && input.value.trim() === query;
    }

    /**
     * Remembers what the visitor is typing and where. The returned check turns false once they
     * have picked a place, changed or cleared the text, gone to another field or started a search.
     */
    _typingCheck(query: string): () => boolean {
        const {input} = this._originSearchTarget();
        const generation = this.searchGeneration;
        return () => generation === this.searchGeneration
            && this._originSearchTarget().input === input
            && this._isStillTyped(input, query);
    }

    async handleAddressInput(query: string, isCurrent: () => boolean = this._typingCheck(query)): Promise<void> {
        if (!isCurrent()) return;
        const fieldContainer = this._originSearchTarget().input?.closest('.input-container');
        if (query.length < 2) {
            this.lastQuery = query;
            fieldContainer?.classList.remove('is-loading');
            if (!query) {
                if (this.journey) this.journey.showRecent(this._activeLocationField);
                else this._showRecentOrigins();
                return;
            }
            this.state.suggestions = [];
            this.renderSuggestions();
            return;
        }
        this.lastQuery = query;
        fieldContainer?.classList.add('is-loading');
        if (fieldContainer) this.fieldLookups.set(fieldContainer, query);
        try {
            const results = await this.fetchSuggestions(query);
            if (query === this.lastQuery && isCurrent()) {
                this.state.suggestions = (!results || !results.features || results.features.length === 0) ? [] : results.features;
                // While a search is blocked on an unmatched origin, keep the "choose from the list" hint.
                const hint = this._originSearchTarget().input?.getAttribute('aria-invalid') === 'true'
                    ? {text: this.journey ? this.journey.chooseFromListHint() : this.t('chooseOriginFromList')}
                    : null;
                this.renderSuggestions(this.state.suggestions.length > 0 ? hint : {text: this.t('noPlacesFound')});
            }
        } catch (error) {
            if (query === this.lastQuery && isCurrent() && !error.isSessionExpired) {
                const errorMessage = error.userMessage ?? this.t('errors.suggestionError');
                // Shown inside the dropdown, where the user is looking, rather than as a form banner.
                this.state.suggestions = [];
                this.renderSuggestions({text: errorMessage, isError: true});
            }
        } finally {
            // Per field: typing in the other field must not leave this one loading.
            if (fieldContainer && this.fieldLookups.get(fieldContainer) === query) fieldContainer.classList.remove('is-loading');
        }
    }

    handleSuggestionSelect(value, lat, lon) {
        if (!this.elements.originInput) return;

        // #originInput stays the canonical origin even when the pick came from the dialog,
        // because _buildActivityParams and _buildSharePayload both read it.
        const fromDialog = this._isShareOriginDialogOpen();

        this.state.suggestions = [];
        this.renderSuggestions();

        if (this.journey && this._activeLocationField === 'destination') {
            this.journey.applyPickedDestination(value, lat, lon);
            this.clearMessages();
            (this.elements.destinationInput as HTMLInputElement | null | undefined)?.focus();
            return;
        }

        this._setOriginInputValue(value, lat, lon);
        this.clearMessages();
        // On a shared journey only once the search from there has worked.
        if (!this.state.shareContext) this._setCachedStartLocation(value, lat, lon);
        this._shareUrlCache = null;

        if (fromDialog) {
            this._hideShareOriginDialog();
        } else {
            this.elements.originInput.focus();
        }

        // In share mode a new origin re-plans the journey from here, under the same share id.
        void this._handleOriginChangedInShareMode();
    }

    /** Keyboard handling for the origin combobox (main form and change-origin dialog). */
    _handleOriginInputKeydown(e: KeyboardEvent): void {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            this.handleSuggestionNavigation(e);
        } else if (e.key === 'Enter') {
            this.handleSuggestionEnter(e);
        } else if (e.key === 'Escape') {
            const {suggestions} = this._originSearchTarget();
            if (suggestions?.style.display === 'block') {
                // Close the list only; a second Escape may then close the surrounding dialog.
                e.preventDefault();
                e.stopPropagation();
                this.state.suggestions = [];
                this.renderSuggestions();
            }
        } else if (e.key === 'Tab') {
            // Tab accepts the highlighted place and lets focus move on as usual.
            const active = this._originSearchTarget().suggestions?.querySelector('.suggestion-item.active-suggestion') as HTMLElement | null;
            if (active) this.handleSuggestionSelect(active.dataset.value ?? '', active.dataset.lat ?? '', active.dataset.lon ?? '');
        }
    }

    handleSuggestionNavigation(e) {
        const {input, suggestions} = this._originSearchTarget();
        if (!suggestions || this.state.suggestions.length === 0) return;
        e.preventDefault(); // Prevent cursor movement in input

        const items = Array.from(suggestions.querySelectorAll('.suggestion-item')) as HTMLElement[];
        if (items.length === 0) return;

        let currentIndex = items.findIndex(item => item.classList.contains('active-suggestion'));
        if (e.key === 'ArrowDown') {
            currentIndex = (currentIndex + 1) % items.length;
        } else {
            currentIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
        }

        items.forEach((item, index) => {
            const isActive = index === currentIndex;
            item.classList.toggle('active-suggestion', isActive);
            item.setAttribute('aria-selected', String(isActive));
        });
        const item = items[currentIndex];
        // Focus stays in the input (combobox pattern), so typing keeps working;
        // aria-activedescendant tells assistive tech which option is current.
        item.scrollIntoView({block: 'nearest', inline: 'nearest'});
        input?.setAttribute('aria-activedescendant', item.id);
    }

    handleSuggestionEnter(e: KeyboardEvent): void {
        const {input, suggestions} = this._originSearchTarget();
        if (!suggestions || this.state.suggestions.length === 0) return;

        if (suggestions.style.display !== 'block' || (input?.value.trim().length ?? 0) < 2) return;

        // Enter takes the highlighted place, or the top match when nothing is highlighted,
        // instead of submitting text that was never matched to a place.
        const item = (suggestions.querySelector('.suggestion-item.active-suggestion')
            ?? suggestions.querySelector('.suggestion-item')) as HTMLElement | null;
        if (!item) return;
        e.preventDefault(); // Prevent form submission
        this.handleSuggestionSelect(item.dataset.value ?? '', item.dataset.lat ?? '', item.dataset.lon ?? '');
    }

    /**
     * Typed text that was never matched to a place would be sent as a free-text address,
     * which the backend may resolve to somewhere unexpected. Offer the matching places instead.
     * If the lookup itself fails, the search goes ahead with the free text as before.
     * @returns true when the search can go ahead.
     */
    async _ensureOriginResolved(): Promise<boolean> {
        const input = this.elements.originInput;
        if (!input || input.hasAttribute('data-lat')) return true;
        const query = input.value.trim();
        // A host-provided default origin (the field's initial value attribute) is trusted as-is.
        if (input.defaultValue.trim() && query === input.defaultValue.trim()) return true;

        const generation = this.searchGeneration;
        let features;
        try {
            const results = await this.fetchSuggestions(query);
            features = results?.features ?? [];
        } catch (error) {
            return !error?.isSessionExpired;
        }
        if (generation !== this.searchGeneration || !this._isStillTyped(input, query)) return false;

        this.lastQuery = query;
        this.state.suggestions = features;
        this.renderSuggestions(features.length > 0
            ? {text: this.t('chooseOriginFromList')}
            : {text: this.t('originNotFound'), isError: true});
        this._markOriginInvalid(true);
        input.focus();
        return false;
    }

    /** Makes every search and "load earlier/later" still under way outdated, and frees the form it had locked. */
    _supersedeSearches(): number {
        if (this.state.loading) this.setLoadingState(false);
        return ++this.searchGeneration;
    }

    async handleSearch(): Promise<void> {
        const generation = this._supersedeSearches();
        if (this.loadingTextTimeout1) clearTimeout(this.loadingTextTimeout1);
        if (this.loadingTextTimeout2) clearTimeout(this.loadingTextTimeout2);
        this.loadingTextTimeout1 = null;
        this.loadingTextTimeout2 = null;
        this.clearMessages();

        // Ensure boxes are collapsed before a new search
        this.elements.collapsibleToActivity?.classList.remove('expanded');
        this.elements.collapsibleFromActivity?.classList.remove('expanded');

        if (this.journey) {
            if (!(await this.journey.validateBeforeSearch())) return;
        } else {
            // A preset origin counts only as long as the visitor has not emptied the field.
            if (this.elements.originInput && !this.elements.originInput.value.trim()) {
                // Shown at the field itself rather than as a banner above the form.
                this._markOriginInvalid(true, this.t('infos.originRequired'));
                this.elements.originInput.focus();
                return;
            }

            if (!this.config.overrideUserStartLocation && !(await this._ensureOriginResolved())) {
                return;
            }
        }
        if (generation !== this.searchGeneration) return;

        if (!this._validateDates()) return;

        if (this.config.multiday && this.state.selectedDate && this.state.selectedEndDate && DateTime.fromJSDate(this.state.selectedDate).startOf('day') > DateTime.fromJSDate(this.state.selectedEndDate).startOf('day')) {
            this.showInfo(this.t('infos.endDateAfterStartDate'));
            return;
        }

        this.setLoadingState(true);

        try {
            if (this.journey) {
                await this.journey.search();
                // No connections: renderResults() already sent the user back to the form.
                if (this.state.toConnections.length === 0) return;
            } else {
                await this.fetchActivityData();
                // No connections: renderConnectionResults() already chose the page and put the message there.
                if (this.state.toConnections.length === 0 && this.state.fromConnections.length === 0) return;
            }
            if (generation !== this.searchGeneration) return;
            this.navigateToResults();
            this.slideToRecommendedConnections();
        } catch (error) {
            if (generation !== this.searchGeneration) return;
            if (error.isSessionExpired) {
                this.setLoadingState(false);
                return;
            }
            console.error("Search error:", error);
            // preserveContent: a failed re-plan in share mode must not wipe the journey
            // that is still on screen - _handleOriginChangedInShareMode() restores it.
            this.showError(this._searchErrorMessage(error), this._activeMessagePage(), true, error.body);
        } finally {
            // An outdated search was already released; the loading state now belongs to the newer one.
            if (generation === this.searchGeneration) this.setLoadingState(false);
        }
    }

    /** What the guest reads when a search or "earlier / later" fails. */
    _searchErrorMessage(error: ApiError): string {
        if (isNetworkFailure(error)) {
            return !window.navigator.onLine ? this.t('errors.api.networkError') : this.t('errors.api.apiUnreachable');
        }
        if (error.body !== undefined) {
            const code = (error.body as {code?: string | number} | null)?.code;
            return this.t(code ? getApiErrorTranslationKey(code) : 'errors.api.unknown');
        }
        // The answer was not JSON; the parser's own message is nothing for a guest. By name, because
        // Safari throws a DOMException here.
        if (error.name === 'SyntaxError') return this.t('errors.api.invalidDataReceived');
        return error.message || this.t('errors.api.unknown');
    }

    async fetchSuggestions(query) {
        try {
            const fetchLang = navigator.language.split("-")[0];
            const response = await this._fetchApi(
                `${this.config.apiBaseUrl}/address-autocomplete?q=${encodeURIComponent(query)}&lang=${fetchLang}`
            );
            return await response.json();
        } catch (error) {
            if (error.isSessionExpired) {
                return {features: []};
            }
            console.error("Suggestions error:", error);
            let errorMessage = this.t('errors.suggestionError');
            if (error.body && typeof error.body === 'object' && error.body.code) {
                errorMessage = this.t(getApiErrorTranslationKey(error.body.code));
            } else if (isNetworkFailure(error)) {
                errorMessage = !window.navigator.onLine ? this.t('errors.api.networkError') : this.t('errors.api.apiUnreachable');
            }
            // The caller shows this inside the suggestion list, next to the field.
            throw Object.assign(new Error(errorMessage), {userMessage: errorMessage});
        }
    }

    _buildActivityParams(): Record<string, string | number | undefined> {
        const activityStartDate = this.state.selectedDate;
        if (!activityStartDate) throw new Error("Activity start date is not available.");

        const referenceDateForEndTimes = this.config.multiday && this.state.selectedEndDate
            ? this.state.selectedEndDate
            : activityStartDate;

        const activityWindow = this._getActivityWindow();
        const utcEarliestStart = convertLocalTimeToUTC(activityWindow.earliestStartTime ?? '00:00', activityStartDate, this.config.timezone);
        const utcLatestStart = convertLocalTimeToUTC(activityWindow.latestStartTime ?? '23:59', activityStartDate, this.config.timezone);
        const utcEarliestEnd = convertLocalTimeToUTC(activityWindow.earliestEndTime ?? '00:00', referenceDateForEndTimes, this.config.timezone);
        const utcLatestEnd = convertLocalTimeToUTC(activityWindow.latestEndTime ?? '23:59', referenceDateForEndTimes, this.config.timezone);

        const params: Record<string, string | number | undefined> = {
            date: formatDatetime(activityStartDate),
            activity_start_location: this.config.activityStartLocation,
            activity_start_location_type: this.config.activityStartLocationType,
            activity_end_location: this.config.activityEndLocation,
            activity_end_location_type: this.config.activityEndLocationType,
            activity_earliest_start_time: utcEarliestStart,
            activity_latest_start_time: utcLatestStart,
            activity_earliest_end_time: utcEarliestEnd,
            activity_latest_end_time: utcLatestEnd,
            activity_duration_minutes: activityWindow.durationMinutes,
            // Alerts and booking information are returned in this language when the feed has it.
            lang: this.config.language?.toLowerCase()
        };

        if (this.config.multiday && this.state.selectedEndDate) {
            const startDateLuxon = DateTime.fromJSDate(activityStartDate).startOf('day');
            const endDateLuxon = DateTime.fromJSDate(this.state.selectedEndDate).startOf('day');
            const diffDays = endDateLuxon.diff(startDateLuxon, 'days').days;
            params.activity_duration_days = Math.max(1, diffDays + 1);
            if (!activityWindow.durationMinutes) {
                params.activity_duration_minutes = 0;
            }
        }

        params["timezone"] = this.config.timezone;

        if (this.elements.originInput?.attributes["data-lat"] && this.elements.originInput?.attributes["data-lon"]) {
            params["user_start_location"] = `${(this.elements.originInput.attributes as NamedNodeMap).getNamedItem('data-lat')?.value},${(this.elements.originInput.attributes as NamedNodeMap).getNamedItem('data-lon')?.value}`;
            params["user_start_location_type"] = "coordinates";
            params["user_start_location_display_name"] = this.elements.originInput.value;
        } else if (this.elements.originInput) {
            // A host override shown under its display name still sends the override itself.
            params["user_start_location"] = this.elements.originInput.getAttribute('data-location-value') ?? this.elements.originInput.value;
            params["user_start_location_type"] = this.elements.originInput.getAttribute('data-location-type') ?? "address";
        }

        // Omitted rather than sent empty: params go through URLSearchParams, which would turn
        // a missing name into the literal string "undefined".
        const activityName = resolveActivityName(this.config);
        if (activityName) params.activity_name = activityName;

        if (this.config.activityStartLocationDisplayName) params.activity_start_location_display_name = this.config.activityStartLocationDisplayName;
        if (this.config.activityEndLocationDisplayName) params.activity_end_location_display_name = this.config.activityEndLocationDisplayName;
        if (this.config.activityStartTimeLabel) params.activity_start_time_label = this.config.activityStartTimeLabel;
        if (this.config.activityEndTimeLabel) params.activity_end_time_label = this.config.activityEndTimeLabel;

        // Bundled mode: when viewing a shared journey, every /connections request carries the
        // share id. The backend derives its parameters from the stored share, and any param we
        // send alongside overrides the stored value — which is exactly how the recipient's own
        // `user_start_location` (read from the DOM above) takes effect while the backend still
        // uses the *stored* arrival time as the consumer-mode arrive-by target.
        // Only shares that carry an activity object are replayable; without one the backend
        // rejects the request with code 5004, so those fall back to a plain search.
        const isBundledShare = !!(this.state.shareContext?.shareId && this.state.shareContext.activity);
        if (isBundledShare) {
            params.share_id = this.state.shareContext!.shareId;
            if (this.config.shareMode) params.share_mode = this.config.shareMode;
        }

        // In bundled mode the backend falls back to the `use_flex` stored on the share, so
        // the param has to be sent in both directions — otherwise switching the toggle off
        // on a share created with `use_flex: true` would silently keep the stored `true`.
        if (this.state.useFlex) {
            params.use_flex = 'true';
        } else if (isBundledShare) {
            params.use_flex = 'false';
        }

        // For today, ask the backend to keep connections that have already left, so the
        // whole day can be browsed with "load earlier". They are greyed out in the slider.
        if (shouldIncludePastConnections(this.config.showPastConnections, params.date as string, this.config.timezone)) {
            params.include_past = 'true';
        }

        return params;
    }

    _markConnectionElements(connections: Connection[]): void {
        connections.forEach((conn) => {
            if (conn.connection_elements && conn.connection_elements.length > 0) {
                conn.connection_elements[0].isOriginalFirst = true;
                conn.connection_elements[conn.connection_elements.length - 1].isOriginalLast = true;
            }
        });
    }

    async fetchActivityData(): Promise<void> {
        const generation = this.searchGeneration;
        const params = this._buildActivityParams();

        // Type assertion needed as URLSearchParams expects Record<string, string> but params has mixed types
        const queryString = new URLSearchParams(params as Record<string, string>);
        const response = await this._fetchApi(
            `${this.config.apiBaseUrl}/connections?${queryString}`
        );

        const result = await response.json();
        if (generation !== this.searchGeneration) return;
        if (!result?.connections?.from_activity || !result?.connections?.to_activity) {
            console.error("API response missing expected connection data:", result);
            const apiError: ApiError = new Error(this.t('errors.api.invalidDataReceived'));
            apiError.body = {error: "Invalid connection data", code: "APP_INVALID_DATA"};
            throw apiError;
        }
        this.state.toConnections = result.connections.to_activity;
        this.state.fromConnections = result.connections.from_activity;

        this.state.activity = result.activity ?? null;
        this.state.sharedJourney = result.shared_journey ?? null;

        this._markConnectionElements(this.state.toConnections);
        this._markConnectionElements(this.state.fromConnections);

        const toIndex = result.connections.recommended_to_activity_connection;
        const fromIndex = result.connections.recommended_from_activity_connection;
        this.state.recommendedToIndex = (typeof toIndex === 'number') ? toIndex : 0;
        this.state.recommendedFromIndex = (typeof fromIndex === 'number') ? fromIndex : 0;

        this.state.hasMoreBeforeToActivity = result.connections.has_more_before_to_activity ?? null;
        this.state.hasMoreAfterToActivity = result.connections.has_more_after_to_activity ?? null;
        this.state.hasMoreBeforeFromActivity = result.connections.has_more_before_from_activity ?? null;
        this.state.hasMoreAfterFromActivity = result.connections.has_more_after_from_activity ?? null;

        if (this.state.toConnections.length === 0 && this.state.fromConnections.length === 0) console.warn("No connections received.");
        else if (this.state.toConnections.length === 0) console.warn("No 'to_activity' connections received.");
        else if (this.state.fromConnections.length === 0) console.warn("No 'from_activity' connections received.");

        this.renderConnectionResults();
    }

    updateScrollButtons(): void {
        const show = (btn: HTMLButtonElement | null, visible: boolean) => {
            if (!btn) return;
            btn.hidden = !visible;
        };
        show(this.elements.topEarlierBtn as HTMLButtonElement, this.state.hasMoreBeforeToActivity === true);
        show(this.elements.topLaterBtn as HTMLButtonElement, this.state.hasMoreAfterToActivity === true);
        show(this.elements.bottomEarlierBtn as HTMLButtonElement, this.state.hasMoreBeforeFromActivity === true);
        show(this.elements.bottomLaterBtn as HTMLButtonElement, this.state.hasMoreAfterFromActivity === true);
    }

    async fetchScrollConnections(direction: 'to' | 'from', scrollType: 'before' | 'after'): Promise<void> {
        if (this.journey) {
            await this.journey.loadMore(scrollType);
            return;
        }
        const currentConnections = direction === 'to' ? this.state.toConnections : this.state.fromConnections;
        if (!currentConnections.length) return;
        const generation = this.searchGeneration;

        const scrollBtn = direction === 'to'
            ? (scrollType === 'before' ? this.elements.topEarlierBtn : this.elements.topLaterBtn)
            : (scrollType === 'before' ? this.elements.bottomEarlierBtn : this.elements.bottomLaterBtn);

        this.clearMessages();
        if (scrollBtn) {
            (scrollBtn as HTMLButtonElement).disabled = true;
            scrollBtn.classList.add('loading');
        }

        try {
            // `use_flex` follows the form-page toggle, so an earlier/later batch is drawn
            // from the same pool of services as the results the user is already looking at.
            const params = this._buildActivityParams();

            // A walk that is possible at any time is shown at a time of our choosing
            // (calculateAnytimeConnections), which says nothing about where the list ends.
            const timed = currentConnections.filter(conn => !conn.connection_anytime);
            const listed = timed.length > 0 ? timed : currentConnections;
            const anchor = listed[scrollType === 'before' ? 0 : listed.length - 1].connection_start_timestamp;
            // The API returns that walk with every batch.
            const isNew = (conn: Connection) => !conn.connection_anytime || timed.length === currentConnections.length;

            if (direction === 'to') {
                params[scrollType === 'before' ? 'to_connections_before' : 'to_connections_after'] = anchor;
            } else {
                params[scrollType === 'before' ? 'from_connections_before' : 'from_connections_after'] = anchor;
            }

            const queryString = new URLSearchParams(params as Record<string, string>);
            const response = await this._fetchApi(`${this.config.apiBaseUrl}/connections?${queryString}`);
            const result = await response.json();

            if (generation !== this.searchGeneration || !result?.connections) return;

            if (direction === 'to' && Array.isArray(result.connections.to_activity)) {
                const newConns: Connection[] = result.connections.to_activity.filter(isNew);

                if (newConns.length === 0) {
                    if (scrollType === 'before') this.state.hasMoreBeforeToActivity = false;
                    else this.state.hasMoreAfterToActivity = false;
                    this.updateScrollButtons();
                    return;
                }

                this._markConnectionElements(newConns);

                if (scrollType === 'before') {
                    const prependCount = newConns.length;
                    this.state.toConnections = [...newConns, ...this.state.toConnections];
                    this.state.recommendedToIndex += prependCount;
                } else {
                    this.state.toConnections = [...this.state.toConnections, ...newConns];
                }

                if (result.connections.has_more_before_to_activity !== null) {
                    this.state.hasMoreBeforeToActivity = result.connections.has_more_before_to_activity;
                }
                if (result.connections.has_more_after_to_activity !== null) {
                    this.state.hasMoreAfterToActivity = result.connections.has_more_after_to_activity;
                }

                this.calculateAnytimeConnections(this.state.toConnections, 'to');
                this.renderTimeSlots('topSlider', this.state.toConnections, 'to');
                this.addSwipeBehavior('topSlider');

                // Re-apply the active selection styling after re-render
                const selectedConn = this.state.selectedToConnection;
                if (selectedConn) {
                    const newIdx = this.state.toConnections.indexOf(selectedConn);
                    if (newIdx !== -1) {
                        this.elements.topSlider?.querySelectorAll('button').forEach(btn => btn.classList.remove('active-time'));
                        this.elements.topSlider?.querySelector(`button[data-index="${newIdx}"]`)?.classList.add('active-time');
                        this.state.recommendedToIndex = newIdx;
                    }
                }

                // Re-apply disabled state driven by the selected from-connection
                this._updateOppositeSlider('from');
            } else if (direction === 'from' && Array.isArray(result.connections.from_activity)) {
                const newConns: Connection[] = result.connections.from_activity.filter(isNew);

                if (newConns.length === 0) {
                    if (scrollType === 'before') this.state.hasMoreBeforeFromActivity = false;
                    else this.state.hasMoreAfterFromActivity = false;
                    this.updateScrollButtons();
                    return;
                }

                this._markConnectionElements(newConns);

                if (scrollType === 'before') {
                    const prependCount = newConns.length;
                    this.state.fromConnections = [...newConns, ...this.state.fromConnections];
                    this.state.recommendedFromIndex += prependCount;
                } else {
                    this.state.fromConnections = [...this.state.fromConnections, ...newConns];
                }

                if (result.connections.has_more_before_from_activity !== null) {
                    this.state.hasMoreBeforeFromActivity = result.connections.has_more_before_from_activity;
                }
                if (result.connections.has_more_after_from_activity !== null) {
                    this.state.hasMoreAfterFromActivity = result.connections.has_more_after_from_activity;
                }

                this.calculateAnytimeConnections(this.state.fromConnections, 'from');
                this.renderTimeSlots('bottomSlider', this.state.fromConnections, 'from');
                this.addSwipeBehavior('bottomSlider');

                // Re-apply the active selection styling after re-render
                const selectedConn = this.state.selectedFromConnection;
                if (selectedConn) {
                    const newIdx = this.state.fromConnections.indexOf(selectedConn);
                    if (newIdx !== -1) {
                        this.elements.bottomSlider?.querySelectorAll('button').forEach(btn => btn.classList.remove('active-time'));
                        this.elements.bottomSlider?.querySelector(`button[data-index="${newIdx}"]`)?.classList.add('active-time');
                        this.state.recommendedFromIndex = newIdx;
                    }
                }

                // Re-apply disabled state driven by the selected to-connection
                this._updateOppositeSlider('to');
            }

            this.updateScrollButtons();
        } catch (error) {
            if (generation !== this.searchGeneration || error.isSessionExpired) return;
            // The button stays, so the guest can try again, unless the API says there is nothing more.
            if (!NO_CONNECTION_CODES.test(String(error.body?.code))) {
                console.error("Scroll fetch error:", error);
                this.showError(this._searchErrorMessage(error), 'results', true, error.body);
                return;
            }
            if (direction === 'to') {
                if (scrollType === 'before') this.state.hasMoreBeforeToActivity = false;
                else this.state.hasMoreAfterToActivity = false;
            } else {
                if (scrollType === 'before') this.state.hasMoreBeforeFromActivity = false;
                else this.state.hasMoreAfterFromActivity = false;
            }
            this.updateScrollButtons();
        } finally {
            if (scrollBtn) {
                (scrollBtn as HTMLButtonElement).disabled = false;
                scrollBtn.classList.remove('loading');
            }
        }
    }

    /**
     * The input/suggestion pair the autocomplete currently drives. The change-departure-point
     * dialog reuses the whole autocomplete flow, so while it is open it owns these surfaces.
     */
    _originSearchTarget(): { input: HTMLInputElement | null; suggestions: HTMLElement | null } {
        if (this._isShareOriginDialogOpen()) {
            return {input: this.elements.shareOriginInput, suggestions: this.elements.shareOriginSuggestions};
        }
        if (this.journey && this._activeLocationField === 'destination') {
            const {input, suggestions} = this.journey.field('destination');
            return {input, suggestions};
        }
        return {input: this.elements.originInput, suggestions: this.elements.suggestionsContainer};
    }

    /**
     * Renders the autocomplete list. An optional message row (no results, load error, hint)
     * is shown above the places, inside the list where the user is looking.
     */
    renderSuggestions(message: {text: string; isError?: boolean; isHeading?: boolean} | null = null): void {
        const {input, suggestions} = this._originSearchTarget();
        if (!suggestions || !input) return;
        const idPrefix = suggestions.id || 'suggestions';
        let messageHTML = '';
        if (message?.isHeading) {
            messageHTML = `<div class="suggestion-heading" role="presentation">${escapeHtml(message.text)}</div>`;
        } else if (message) {
            messageHTML = `<div class="suggestion-message${message.isError ? ' is-error' : ''}" role="option" aria-disabled="true">${escapeHtml(message.text)}</div>`;
        }
        suggestions.innerHTML = messageHTML + this.state.suggestions
            .map((feature, index) => {
                const props = feature.diana_properties;
                const displayName = escapeHtml(props.display_name ?? '');
                return `
        <div class="suggestion-item" role="option" id="${idPrefix}-option-${index}" aria-selected="false"
             data-value="${displayName}"
             data-location_type="${escapeHtml(props.location_type ?? '')}"
             data-lat="${escapeHtml(String(feature.geometry.coordinates[1]))}" data-lon="${escapeHtml(String(feature.geometry.coordinates[0]))}">
          <span class="suggestion-icon" aria-hidden="true">${getLocationTypeIconHTML(props.location_type)}</span>
          <span class="suggestion-text">${displayName}</span>
        </div>`;
            }).join('');
        const isOpen = this.state.suggestions.length > 0 || !!message;
        suggestions.style.display = isOpen ? 'block' : 'none';
        input.setAttribute('aria-expanded', String(isOpen));
        input.removeAttribute('aria-activedescendant');
    }

    /**
     * Resets a collapsible summary element to its placeholder state
     */
    _resetCollapsibleSummary(collapsible: HTMLElement | null | undefined): void {
        if (!collapsible) return;
        const wrapper = collapsible.querySelector('.summary-content-wrapper');
        if (wrapper) {
            wrapper.innerHTML = `<span class="summary-placeholder">${this.t('selectTimeSlotForSummary')}</span>`;
        }
        collapsible.classList.remove('has-summary', 'expanded');
    }

    renderConnectionResults(): void {
        if (this.journey) {
            this.journey.renderResults();
            return;
        }
        this.showError(null, 'results');
        if (this.elements.topSlider) this.elements.topSlider.innerHTML = '';
        if (this.elements.bottomSlider) this.elements.bottomSlider.innerHTML = '';

        this._resetCollapsibleSummary(this.elements.collapsibleToActivity);
        this._resetCollapsibleSummary(this.elements.collapsibleFromActivity);

        if (this.elements.activityTimeBox) this.elements.activityTimeBox.innerHTML = '';


        if (this.state.toConnections.length === 0 && this.state.fromConnections.length === 0) {
            if (this.state.shareContext) {
                // Navigating away would drop the recipient on a form they were never meant
                // to see and clear the shared journey outright. Report it here instead and
                // let _handleOriginChangedInShareMode() put the previous journey back.
                this.showError(this.t('errors.api.noConnectionsFound'), 'results', true);
                return;
            }
            this.showError(this.t('errors.api.noConnectionsFound'), 'results');
            this.navigateToForm();
            this.showError(this.t('errors.api.noConnectionsFound'), 'form');
            return;
        }
        // Resolve recommended connection IDs to array indices before rendering slots
        if (this.state.toConnections.length > 0) {
            const toIdx = this.state.toConnections.findIndex(c => c.connection_id === this.state.recommendedToIndex);
            this.state.recommendedToIndex = toIdx !== -1 ? toIdx : 0;
        } else {
            this.state.recommendedToIndex = 0;
        }
        if (this.state.fromConnections.length > 0) {
            const fromIdx = this.state.fromConnections.findIndex(c => c.connection_id === this.state.recommendedFromIndex);
            this.state.recommendedFromIndex = fromIdx !== -1 ? fromIdx : 0;
        } else {
            this.state.recommendedFromIndex = 0;
        }

        // In share mode the creator's connections outrank whatever the API recommended:
        // the recipient opened this link to reach that meeting point at that time.
        // Applied here, before the sliders are drawn, so the highlighted badge, the
        // selection and the activity times all end up describing the same connection.
        this._applySharedRecommendation();

        if (this.state.toConnections.length === 0) {
            if (this.elements.responseBox) this.elements.responseBox.innerHTML = this.t('errors.api.noToConnectionsFound');
            const toSummary = this.elements.collapsibleToActivity?.querySelector('.summary-content-wrapper');
            if (toSummary) toSummary.innerHTML = `<span class="summary-placeholder">${this.t('errors.api.noToConnectionsFound')}</span>`;
        } else {
            this.calculateAnytimeConnections(this.state.toConnections, "to");
            this.renderTimeSlots('topSlider', this.state.toConnections, 'to');
        }
        if (this.state.fromConnections.length === 0) {
            if (this.elements.responseBoxBottom) this.elements.responseBoxBottom.innerHTML = this.t('errors.api.noFromConnectionsFound');
            const fromSummary = this.elements.collapsibleFromActivity?.querySelector('.summary-content-wrapper');
            if (fromSummary) fromSummary.innerHTML = `<span class="summary-placeholder">${this.t('errors.api.noFromConnectionsFound')}</span>`;
        } else {
            this.calculateAnytimeConnections(this.state.fromConnections, "from");
            this.renderTimeSlots('bottomSlider', this.state.fromConnections, 'from');
        }

        if (this.state.toConnections.length > 0) {
            this.selectConnectionByIndex('to', this.state.recommendedToIndex);
        }
        if (this.state.fromConnections.length > 0) {
            this.selectConnectionByIndex('from', this.state.recommendedFromIndex);
        }


        // Automatically expand single "anytime" connections
        if (this.state.toConnections.length === 1 && this.state.toConnections[0].connection_anytime) {
            if (this.elements.collapsibleToActivity) {
                this.elements.collapsibleToActivity.classList.add('expanded');
            }
        }
        if (this.state.fromConnections.length === 1 && this.state.fromConnections[0].connection_anytime) {
            if (this.elements.collapsibleFromActivity) {
                this.elements.collapsibleFromActivity.classList.add('expanded');
            }
        }


        this.addSwipeBehavior('topSlider');
        this.addSwipeBehavior('bottomSlider');

        // Refresh here too: the banner's wording depends on whether the recipient has
        // changed the origin, which can happen between renders.
        this._renderShareInfoBanner();
        this.slideToRecommendedConnections();
        this.updateScrollButtons();
    }

    /**
     * Points the recommendation at the connections the share actually names.
     *
     * The API's own `recommended_*_activity_connection` ranks by score, which is the right
     * answer for a normal search and the wrong one for a share: the recipient came here to
     * be at the creator's meeting point at the creator's meeting time, even when a
     * higher-scoring connection gets them there an hour early.
     *
     * Runs on every search rather than once on load. The case that needs it most is the
     * recipient changing their departure point — that re-searches from a different origin,
     * where the creator's own connection no longer exists and the score ranking is at its
     * least useful.
     *
     * Leaves the API's recommendation alone when nothing matches, which is the honest
     * fallback: no connection reaches the meeting point near the shared time.
     */
    _applySharedRecommendation(): void {
        const ctx = this.state.shareContext;
        if (!ctx) return;

        if (this.state.toConnections.length > 0) {
            const toIdx = findSharedConnectionIndex(
                this.state.toConnections, 'to', ctx.toConnectionStartTime, ctx.toConnectionEndTime
            );
            if (toIdx !== -1) this.state.recommendedToIndex = toIdx;
        }

        if (this.state.fromConnections.length > 0) {
            const fromIdx = findSharedConnectionIndex(
                this.state.fromConnections, 'from', ctx.fromConnectionStartTime, ctx.fromConnectionEndTime
            );
            if (fromIdx !== -1) this.state.recommendedFromIndex = fromIdx;
        }
    }

    renderTimeSlots(sliderId, connections, type) {
        const slider = this.elements[sliderId];
        if (!slider) return;
        slider.innerHTML = '';

        // Create "load earlier" button as the first item in the slider
        const earlierBtn = document.createElement('button');
        earlierBtn.id = sliderId === 'topSlider' ? 'topEarlierBtn' : 'bottomEarlierBtn';
        earlierBtn.className = 'slider-load-more-btn';
        earlierBtn.setAttribute('hidden', '');
        earlierBtn.setAttribute('aria-label', this.t('ariaLabels.loadEarlier'));
        earlierBtn.innerHTML = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M10 3L5 8L10 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        earlierBtn.addEventListener('click', () => this.fetchScrollConnections(type, 'before'));
        slider.appendChild(earlierBtn);
        if (sliderId === 'topSlider') {
            this.elements.topEarlierBtn = earlierBtn;
        } else {
            this.elements.bottomEarlierBtn = earlierBtn;
        }

        let lastDate: string | null = null; // To track the date of the last processed connection

        connections.forEach((conn, index) => {
            // Determine the date of the current connection in the configured timezone
            const connDate = DateTime.fromISO(conn.connection_start_timestamp, { zone: 'utc' })
                .setZone(this.config.timezone)
                .toISODate();

            // If the date has changed from the previous connection, or if it's the first one
            if (lastDate !== connDate) {
                // Create and insert the vertical date separator
                const dateSeparator = document.createElement('div');
                dateSeparator.classList.add('slider-date-separator');
                dateSeparator.textContent = formatLegDateForDisplay(conn.connection_start_timestamp, this.config.timezone, this.config.language, "dd. MMM");
                slider.appendChild(dateSeparator);

                // Update the tracker for the next iteration
                lastDate = connDate;
            }

            const startTimeLocal = convertUTCToLocalTime(conn.connection_start_timestamp, this.config.timezone);
            const endTimeLocal = convertUTCToLocalTime(conn.connection_end_timestamp, this.config.timezone);
            const duration = calculateTimeDifference(conn.connection_start_timestamp, conn.connection_end_timestamp, (key) => this.t(key));
            const anytime = conn.connection_anytime;
            // Only present when searching today with showPastConnections (the backend drops them otherwise)
            const departed = isConnectionDeparted(conn);
            const btn = document.createElement('button');
            btn.dataset.index = index; // Add index for easy targeting
            if (departed) {
                btn.classList.add('departed');
                btn.title = `${this.t('departed')} · ${duration}`;
            }

            const transfersHtml = anytime ? this.getTransportIcon("WALK") : `
                <div class="transfers-group">
                  <span>${escapeHtml(String(conn.connection_transfers))}</span>
                  ${this.getTransportIcon("TRSF")}
                </div>
            `;

            btn.innerHTML = `
                <div style="display: flex; flex-direction: column; align-items: center; width: 100%;">
                  <div style="font-size: 14px; margin-bottom: 4px; font-weight: bold;">${startTimeLocal} - ${endTimeLocal}</div>
                  <div class="slider-button-details">
                    <span>${duration}</span>
                    ${transfersHtml}
                  </div>
                </div>`;

            btn.addEventListener('click', () => this.selectConnectionByIndex(type, index));
            const isRecommended = (type === 'to' && index === this.state.recommendedToIndex) || (type === 'from' && index === this.state.recommendedFromIndex);
            if (isRecommended) btn.classList.add('active-time');
            slider.appendChild(btn);
        });

        // Create "load later" button as the last item in the slider
        const laterBtn = document.createElement('button');
        laterBtn.id = sliderId === 'topSlider' ? 'topLaterBtn' : 'bottomLaterBtn';
        laterBtn.className = 'slider-load-more-btn';
        laterBtn.setAttribute('hidden', '');
        laterBtn.setAttribute('aria-label', this.t('ariaLabels.loadLater'));
        laterBtn.innerHTML = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 3L11 8L6 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        laterBtn.addEventListener('click', () => this.fetchScrollConnections(type, 'after'));
        slider.appendChild(laterBtn);
        if (sliderId === 'topSlider') {
            this.elements.topLaterBtn = laterBtn;
        } else {
            this.elements.bottomLaterBtn = laterBtn;
        }
    }


    calculateAnytimeConnections(connections, type) {
        const activityDateForCalc = this.config.multiday && type === "from" && this.state.selectedEndDate
            ? this.state.selectedEndDate
            : this.state.selectedDate;

        if (!activityDateForCalc) return;
        const activityWindow = this._getActivityWindow();

        connections.forEach(conn => {
            if (conn.connection_anytime && conn.connection_elements && conn.connection_elements.length > 0) {
                const connectionDuration = conn.connection_elements[0].duration;
                if (type === "to") {
                    conn.connection_end_timestamp = convertLocalTimeToUTCDatetime(activityWindow.latestStartTime ?? '23:59', activityDateForCalc, this.config.timezone);
                    conn.connection_start_timestamp = addMinutesToDate(conn.connection_end_timestamp, -connectionDuration);
                } else {
                    conn.connection_start_timestamp = convertLocalTimeToUTCDatetime(activityWindow.earliestEndTime ?? '00:00', activityDateForCalc, this.config.timezone);
                    conn.connection_end_timestamp = addMinutesToDate(conn.connection_start_timestamp, connectionDuration);
                }
                conn.connection_elements[0].departure_time = conn.connection_start_timestamp;
                conn.connection_elements[0].arrival_time = conn.connection_end_timestamp;
            }
        });
    }

    /**
     * Renders a compact summary of a connection for the collapsible header.
     * @param {object} connection - The connection object.
     * @param {string} type - 'to' or 'from'.
     * @returns {string} HTML string for the summary.
     */
    _renderConnectionSummary(connection: Connection, type: string): string {
        if (!this.connectionRenderer) {
            return '';
        }
        return this.connectionRenderer.renderConnectionSummary(
            connection,
            type,
            this._rendererElements()
        );
    }

    _updateOppositeSlider(sourceType) {
        const { selectedToConnection, selectedFromConnection, toConnections, fromConnections } = this.state;
        const { topSlider, bottomSlider, collapsibleToActivity, collapsibleFromActivity } = this.elements;

        if (sourceType === 'to') {
            // Update 'from' slider based on 'to' selection
            const fromButtons = bottomSlider?.querySelectorAll('button') ?? [];
            if (!selectedToConnection) {
                fromButtons.forEach(btn => btn.classList.remove('disabled'));
                return;
            }
            const arrivalTime = DateTime.fromISO(selectedToConnection.connection_end_timestamp, { zone: 'utc' });

            // Disable invalid buttons
            fromConnections.forEach((fromConn, index) => {
                const departureTime = DateTime.fromISO(fromConn.connection_start_timestamp, { zone: 'utc' });
                const button = bottomSlider?.querySelector(`button[data-index="${index}"]`);
                if (button) {
                    if (departureTime < arrivalTime) {
                        button.classList.add('disabled');
                    } else {
                        button.classList.remove('disabled');
                    }
                }
            });

            // Check if current 'from' selection is now invalid
            if (selectedFromConnection) {
                const selectedDepartureTime = DateTime.fromISO(selectedFromConnection.connection_start_timestamp, { zone: 'utc' });
                if (selectedDepartureTime < arrivalTime) {
                    // It's invalid, so clear it
                    this.state.selectedFromConnection = null;
                    this.state.activityTimes.end = ''; // Clear end time
                    this.state.activityTimes.duration = ''; // Clear duration

                    // Reset UI for 'from' connection
                    const summaryWrapper = collapsibleFromActivity?.querySelector('.summary-content-wrapper');
                    if (summaryWrapper) {
                        summaryWrapper.innerHTML = `<span class="summary-placeholder">${this.t('selectTimeSlotForSummary')}</span>`;
                        collapsibleFromActivity?.classList.remove('has-summary', 'expanded');
                    }
                    if (this.elements.responseBoxBottom) this.elements.responseBoxBottom.innerHTML = '';
                    bottomSlider?.querySelectorAll('button.active-time').forEach(btn => btn.classList.remove('active-time'));

                    // Re-render activity box with partial data
                    if (this.elements.activityTimeBox) this.elements.activityTimeBox.innerHTML = this.getActivityTimeBoxHTML();
                }
            }

        } else if (sourceType === 'from') {
            // Update 'to' slider based on 'from' selection
            const toButtons = topSlider?.querySelectorAll('button') ?? [];
            if (!selectedFromConnection) {
                toButtons.forEach(btn => btn.classList.remove('disabled'));
                return;
            }
            const departureTime = DateTime.fromISO(selectedFromConnection.connection_start_timestamp, { zone: 'utc' });

            // Disable invalid buttons
            toConnections.forEach((toConn, index) => {
                const arrivalTime = DateTime.fromISO(toConn.connection_end_timestamp, { zone: 'utc' });
                const button = topSlider?.querySelector(`button[data-index="${index}"]`);
                if (button) {
                    if (arrivalTime > departureTime) {
                        button.classList.add('disabled');
                    } else {
                        button.classList.remove('disabled');
                    }
                }
            });

            // Check if current 'to' selection is now invalid
            if (selectedToConnection) {
                const selectedArrivalTime = DateTime.fromISO(selectedToConnection.connection_end_timestamp, { zone: 'utc' });
                if (selectedArrivalTime > departureTime) {
                    // It's invalid, so clear it
                    this.state.selectedToConnection = null;
                    this.state.activityTimes.start = ''; // Clear start time
                    this.state.activityTimes.duration = ''; // Clear duration

                    // Reset UI for 'to' connection
                    const summaryWrapper = collapsibleToActivity?.querySelector('.summary-content-wrapper');
                    if (summaryWrapper) {
                        summaryWrapper.innerHTML = `<span class="summary-placeholder">${this.t('selectTimeSlotForSummary')}</span>`;
                        collapsibleToActivity?.classList.remove('has-summary', 'expanded');
                    }
                    if (this.elements.responseBox) this.elements.responseBox.innerHTML = '';
                    topSlider?.querySelectorAll('button.active-time').forEach(btn => btn.classList.remove('active-time'));

                    // Re-render activity box with partial data
                    if (this.elements.activityTimeBox) this.elements.activityTimeBox.innerHTML = this.getActivityTimeBoxHTML();
                }
            }
        }
    }

    selectConnectionByIndex(type: 'to' | 'from', index: number): void {
        const connections = type === 'from' ? this.state.fromConnections : this.state.toConnections;
        const sliderId = type === 'from' ? 'bottomSlider' : 'topSlider';
        const targetBox = type === 'from' ? this.elements.responseBoxBottom : this.elements.responseBox;
        const container = type === 'to' ? this.elements.collapsibleToActivity : this.elements.collapsibleFromActivity;
        const summaryWrapper = container?.querySelector('.summary-content-wrapper');
        const slider = this.elements[sliderId];

        if (index < 0 || index >= connections.length || !slider) return;

        // A different connection means a different journey, so any share link we already
        // minted for the previous selection no longer describes what is on screen.
        this._shareUrlCache = null;

        const selectedConnection = connections[index];

        slider.querySelectorAll('button').forEach(btn => btn.classList.remove('active-time'));
        slider.querySelector(`button[data-index="${index}"]`)?.classList.add('active-time');

        // Journey mode has no activity between the trips, so no activity box either.
        if (!this.journey) this.updateActivityTimeBox(selectedConnection, type);
        if (targetBox) targetBox.innerHTML = this.renderConnectionDetails([selectedConnection], type);

        if (summaryWrapper && container) {
            summaryWrapper.innerHTML = this._renderConnectionSummary(selectedConnection, type);
            container.classList.add('has-summary');
        }

        if (this.elements.collapsibleToActivity && !(this.state.toConnections.length === 1 && this.state.toConnections[0].connection_anytime)) {
            this.elements.collapsibleToActivity.classList.remove('expanded');
        }
        if (this.elements.collapsibleFromActivity && !(this.state.fromConnections.length === 1 && this.state.fromConnections[0].connection_anytime)) {
            this.elements.collapsibleFromActivity.classList.remove('expanded');
        }

        // Journey mode shows a single connection, so its details stay open.
        if (this.journey) container?.classList.add('expanded');

        if (type === 'to') {
            this.state.selectedToConnection = selectedConnection;
        } else {
            this.state.selectedFromConnection = selectedConnection;
        }
        this._updateOppositeSlider(type);
    }

    filterConnectionsByTime(type: 'to' | 'from', startTimeLocal: string, endTimeLocal: string): void {
        const connections = type === 'from' ? this.state.fromConnections : this.state.toConnections;
        const matchedIdx = connections.findIndex(conn =>
            convertUTCToLocalTime(conn.connection_start_timestamp, this.config.timezone) === startTimeLocal &&
            convertUTCToLocalTime(conn.connection_end_timestamp, this.config.timezone) === endTimeLocal
        );

        if (matchedIdx !== -1) {
            this.selectConnectionByIndex(type, matchedIdx);
        } else {
            const targetBox = type === 'from' ? this.elements.responseBoxBottom : this.elements.responseBox;
            const container = type === 'to' ? this.elements.collapsibleToActivity : this.elements.collapsibleFromActivity;
            const summaryWrapper = container?.querySelector('.summary-content-wrapper');
            if (targetBox) targetBox.innerHTML = `<div>${this.t('noConnectionDetails')}</div>`;
            if (summaryWrapper && container) {
                summaryWrapper.innerHTML = `<span class="summary-placeholder">${this.t('noConnectionDetails')}</span>`;
                container.classList.remove('has-summary', 'expanded');
            }
        }
    }


    /**
     * The activity boundary a share pins down, in the activity's timezone, or `null` outside
     * share mode (or when the share carries no such timestamp).
     *
     * A share stores the creator's own journey: they arrive at the meeting point at
     * `to_connection_end_time` and leave it at `from_connection_start_time`. Those two
     * instants *are* the tour's start and end for everyone holding the link — the activity's
     * generic earliest-start / latest-end window is what the creator picked within, not what
     * the recipient should be shown.
     *
     * @param {'start'|'end'} boundary - Which end of the activity to resolve.
     * @returns {DateTime|null} The instant in `config.timezone`, or null when not applicable.
     */
    _sharedActivityBoundaryDateTime(boundary: 'start' | 'end'): DateTime | null {
        const ctx = this.state.shareContext;
        if (!ctx) return null;

        const timestamp = boundary === 'start' ? ctx.toConnectionEndTime : ctx.fromConnectionStartTime;
        if (!timestamp) return null;

        const dt = DateTime.fromISO(timestamp, {zone: 'utc'}).setZone(this.config.timezone);
        return dt.isValid ? dt : null;
    }

    /** The same boundary as a local `HH:mm`, for the string-based activity time bookkeeping. */
    _sharedActivityBoundaryLocal(boundary: 'start' | 'end'): string | null {
        return this._sharedActivityBoundaryDateTime(boundary)?.toFormat('HH:mm') ?? null;
    }

    updateActivityTimeBox(connection, type) {
        if (!connection) return;
        try {
            const activityStartDate = this.state.selectedDate;
            const activityEndDate = this.config.multiday && this.state.selectedEndDate ? this.state.selectedEndDate : activityStartDate;
            if (!activityStartDate || !activityEndDate) return;

            // The connection timestamps are pre-adjusted by _processAndFilterConnections, so we use them directly.
            const connectionStartTimeLocal = convertUTCToLocalTime(connection.connection_start_timestamp, this.config.timezone);
            const connectionEndTimeLocal = convertUTCToLocalTime(connection.connection_end_timestamp, this.config.timezone);

            // In share mode the tour has a fixed meeting time and a fixed end: the creator's
            // arrival and departure. Those replace the config's earliest-start / latest-end
            // window, so a recipient travelling from elsewhere sees the *shared* start and end
            // — and any gap between their own connection and it shows up as a waiting block.
            if (type === 'to') {
                const earliestStartLocal = this._sharedActivityBoundaryLocal('start')
                    ?? convertConfigTimeToLocalTime(this._getActivityWindow().earliestStartTime ?? '00:00', activityStartDate, this.config.timezone);
                this.state.activityTimes.start = getLaterTime(connectionEndTimeLocal, earliestStartLocal, this.config.timezone);
            } else { // type === 'from'
                const latestEndLocal = this._sharedActivityBoundaryLocal('end')
                    ?? convertConfigTimeToLocalTime(this._getActivityWindow().latestEndTime ?? '23:59', activityEndDate, this.config.timezone);
                this.state.activityTimes.end = getEarlierTime(connectionStartTimeLocal, latestEndLocal, this.config.timezone);
            }

            if (this.elements.activityTimeBox) this.elements.activityTimeBox.innerHTML = this.getActivityTimeBoxHTML();

        } catch (error) {
            console.error("Error updating activity time box:", error);
            if (this.elements.activityTimeBox) {
                this.elements.activityTimeBox.innerHTML = `<div class="error-message">${this.t('errors.activityTimeError')}</div>`;
            }
        }
    }

    getActivityTimeBoxHTML(): string {
        try {
            const activityStartDate = this.state.selectedDate;
            const activityEndDate = this.config.multiday && this.state.selectedEndDate ? this.state.selectedEndDate : activityStartDate;
            if (!activityStartDate) return `<div class="activity-time-placeholder"></div>`;
            const recommendedDurationMinutes = parseInt(String(this._getActivityWindow().durationMinutes), 10);

            // "Geplante Dauer: 4:00h" / "Verfügbare Zeit: 4:51h" - one labelled line each,
            // so the two are directly comparable without an icon or a tooltip to decode.
            const labelledLine = (labelKey: string, value: string) => `
                        <div class="activity-duration-line">
                            <span class="activity-duration-label">${this.t(labelKey)}:</span>
                            <span class="activity-duration-value">${value}</span>
                        </div>`;
            const plannedLine = Number.isFinite(recommendedDurationMinutes) && recommendedDurationMinutes > 0
                ? labelledLine('plannedDuration', getTimeFormatFromMinutes(recommendedDurationMinutes, (k) => this.t(k)))
                : '';

            let durationDisplayHtml;

            const isMultiDayDisplay = this.config.multiday && activityStartDate && activityEndDate &&
                DateTime.fromJSDate(activityEndDate).startOf('day') > DateTime.fromJSDate(activityStartDate).startOf('day');

            if (isMultiDayDisplay && activityEndDate) {
                const numDays = Math.round(DateTime.fromJSDate(activityEndDate).diff(DateTime.fromJSDate(activityStartDate), 'days').days) + 1;
                const numNights = numDays - 1;
                const daysText = numDays === 1 ? this.t('daySg') : this.t('dayPl');

                const spanText = numNights > 0
                    ? `${numDays} ${daysText} / ${numNights} ${numNights === 1 ? this.t('nightSg') : this.t('nightPl')}`
                    : `${numDays} ${daysText}`;
                durationDisplayHtml = `<div class="activity-duration-line"><span>${spanText}</span></div>`;
            } else {
                if (this.state.activityTimes.start && this.state.activityTimes.end) {
                    const startDateForDuration = DateTime.fromFormat(this.state.activityTimes.start, 'HH:mm', {zone: this.config.timezone})
                        .set({
                            year: activityStartDate.getFullYear(),
                            month: activityStartDate.getMonth() + 1,
                            day: activityStartDate.getDate()
                        });
                    const endDateForDuration = DateTime.fromFormat(this.state.activityTimes.end, 'HH:mm', {zone: this.config.timezone})
                        .set({
                            year: activityStartDate.getFullYear(),
                            month: activityStartDate.getMonth() + 1,
                            day: activityStartDate.getDate()
                        });

                    let availableText = '--';
                    if (endDateForDuration >= startDateForDuration) {
                        const durationResult = calculateDurationLocalWithDates(startDateForDuration, endDateForDuration, (key) => this.t(key));
                        this.state.activityTimes.duration = durationResult.text;
                        availableText = durationResult.text;
                    }
                    durationDisplayHtml = plannedLine + labelledLine('availableTime', availableText);
                } else {
                    // The planned duration comes from the config, so it stands before the
                    // recipient has picked anything - only the available time is unknown.
                    durationDisplayHtml = plannedLine + labelledLine('availableTime', '--');
                }
            }

            const locale = this.config.language.split('-')[0];
            const startLocationDisplay = this.config.activityStartLocationDisplayName || this.config.activityStartLocation;
            const endLocationDisplay = this.config.activityEndLocationDisplayName || this.config.activityEndLocation;

            const endDateForDisplay = activityEndDate ?? activityStartDate;
            // The chosen days are UTC midnights, not instants: in a timezone west of Greenwich they
            // would turn into the day before.
            const startDateTimeText = this.state.activityTimes.start ? `${formatLegDateForDisplay(activityStartDate.toISOString(), 'utc', locale)} ${this.state.activityTimes.start}` : '--';
            const endDateTimeText = this.state.activityTimes.end ? `${formatLegDateForDisplay(endDateForDisplay.toISOString(), 'utc', locale)} ${this.state.activityTimes.end}` : '--';

            // An activity with no configured name renders no title row at all, rather than an
            // empty one that would leave a gap above the duration lines.
            const activityName = resolveActivityName(this.config);
            const titleHtml = activityName ? `<div class="activity-title">${escapeHtml(activityName)}</div>` : '';

            const startLocationDisplayText = startLocationDisplay ? escapeHtml(startLocationDisplay) : '--';
            const endLocationDisplayText = endLocationDisplay ? escapeHtml(endLocationDisplay) : '--';

            return `
            <div class="activity-time-card">
                <div class="activity-timeline">
                    <div class="timeline-line"></div>
                    <div class="timeline-dot top"></div>
                    <div class="timeline-dot bottom"></div>
                </div>
                <div class="activity-time-content">
                    <div class="element-time-location-group">
                        <div class="element-time">${startDateTimeText}</div>
                        <div class="element-location">${startLocationDisplayText}</div>
                    </div>
                    <div class="activity-main-info">
                        ${titleHtml}
                        ${durationDisplayHtml}
                    </div>
                    <div class="element-time-location-group">
                        <div class="element-time">${endDateTimeText}</div>
                        <div class="element-location">${endLocationDisplayText}</div>
                    </div>
                </div>
            </div>`;
        } catch (error) {
            console.error("Error getting activity time box HTML:", error);
            return `<div class="error-message">${this.t('errors.activityTimeError')}</div>`;
        }
    }

    async handleBuyTicketClick(event) {
        const button = event.target.closest('.ticket-button');
        if (!button) return;

        event.stopPropagation();
        // A ticket link the API already supplied is a plain link the browser opens itself.
        if (button.tagName === 'A') return;
        this.clearMessages();

        const connType = button.dataset.connType;
        const segmentIndex = button.dataset.segmentIndex;
        const connection = connType === 'to' ? this.state.selectedToConnection : this.state.selectedFromConnection;

        if (!connection) {
            console.error("No selected connection found to generate ticket link.");
            return;
        }

        // The spinner overlays the label, so the button keeps its size while loading.
        const spinner = document.createElement('span');
        spinner.className = 'loading-spinner-small';
        button.appendChild(spinner);
        button.classList.add('is-loading');
        button.setAttribute('aria-busy', 'true');
        button.disabled = true;

        try {
            const response = await this._fetchApi(`${this.config.apiBaseUrl}/generate-ticketshop-link`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    connection_elements: connection.connection_elements,
                    // Set for a ticket that covers only part of the trip (multi-segment connections)
                    ...(segmentIndex !== undefined ? {segment_index: Number(segmentIndex)} : {})
                })
            });

            const result = await response.json();
            if (this.destroyed) return;
            const ticketshopUrl = safeHttpUrl(result.ticketshop_url);
            if (ticketshopUrl) {
                window.open(ticketshopUrl, '_blank', 'noopener,noreferrer');
            } else {
                throw new Error('No ticketshop URL returned from the server.');
            }

        } catch (error) {
            const apiError = error as ApiError;
            if (apiError.isSessionExpired || this.destroyed) return;
            console.error('Error fetching ticketshop link:', error);
            const code = (apiError.body as {code?: string | number} | null | undefined)?.code;
            this.showError(this.t(code ? getApiErrorTranslationKey(code) : 'errors.api.internalError'), 'results', true);
        } finally {
            spinner.remove();
            button.classList.remove('is-loading');
            button.removeAttribute('aria-busy');
            button.disabled = false;
        }
    }

    /**
     * Handles clicks inside leg notices, booking cards and the details header actions.
     * Toggles clamped notice texts and keeps clicks on these elements (including links)
     * from bubbling up to the collapsible container, which would otherwise close.
     * @param {Event} event - The click event.
     */
    handleLegInfoClick(event) {
        const target = event.target as HTMLElement | null;
        if (!target?.closest) return;

        const toggle = target.closest('.leg-notice__toggle') as HTMLButtonElement | null;
        if (toggle) {
            event.stopPropagation();
            const textId = toggle.getAttribute('aria-controls');
            const text = textId ? toggle.closest('.leg-notice')?.querySelector(`#${CSS.escape(textId)}`) : null;
            const expanded = toggle.getAttribute('aria-expanded') !== 'true';
            toggle.setAttribute('aria-expanded', String(expanded));
            text?.classList.toggle('is-clamped', !expanded);
            const label = toggle.querySelector('.leg-notice__toggle-label');
            if (label) label.textContent = (expanded ? toggle.dataset.labelLess : toggle.dataset.labelMore) ?? '';
            return;
        }

        if (target.closest('.leg-notice, .leg-booking, .leg-flex')) {
            event.stopPropagation();
        }
    }

    renderConnectionDetails(connections: Connection[], type: string): string {
        if (!this.connectionRenderer) {
            return `<div>${this.t('noConnectionDetails')}</div>`;
        }
        return this.connectionRenderer.renderConnectionDetails(
            connections,
            type,
            this.state,
            this._rendererElements()
        );
    }

    /** What the connection renderer needs to name the route's ends. */
    _rendererElements(): { originInput: HTMLInputElement | null; destinationName?: string } {
        return this.journey
            ? {originInput: this.elements.originInput, destinationName: this.journey.destinationName()}
            : {originInput: this.elements.originInput};
    }

    getTransportName(type) {
        // Map API vehicle type IDs or string types to translation keys
        const vehicleName = this.t(`vehicles.${type}`);

        if (vehicleName && !vehicleName.startsWith('[vehicles.')) {
            return vehicleName;
        }

        // '20' is 'Miscellaneous' in the API doc.
        return this.t('vehicles.20');
    }

    getTransportIcon(type) {
        return getTransportIcon(type);
    }


    addSwipeBehavior(sliderId) {
        const slider = this.elements[sliderId];
        if (!slider) return;

        let startX, scrollLeft, isDown = false;

        const handleStart = (pageX) => {
            isDown = true;
            startX = pageX - slider.offsetLeft;
            scrollLeft = slider.scrollLeft;
            slider.classList.add('active-swipe');
        };

        const handleEnd = () => {
            isDown = false;
            slider.classList.remove('active-swipe');
        };

        const handleMove = (pageX) => {
            if (!isDown) return;
            const x = pageX - slider.offsetLeft;
            const walk = (x - startX) * 1.5; // Multiplier for faster swipe
            slider.scrollLeft = scrollLeft - walk;
        };

        // Mouse events
        slider.addEventListener('mousedown', (e) => handleStart(e.pageX));
        slider.addEventListener('mouseleave', handleEnd);
        slider.addEventListener('mouseup', handleEnd);
        slider.addEventListener('mousemove', (e) => {
            e.preventDefault(); // Prevent text selection during drag
            handleMove(e.pageX);
        });

        // Touch events
        slider.addEventListener('touchstart', (e) => handleStart(e.touches[0].pageX), {passive: true});
        slider.addEventListener('touchend', handleEnd);
        slider.addEventListener('touchcancel', handleEnd);
        slider.addEventListener('touchmove', (e) => {
            // e.preventDefault(); // Can cause issues on some browsers if not needed for scroll prevention on page
            handleMove(e.touches[0].pageX);
        }, {passive: false}); // passive: false if you need to preventDefault inside handleMove
    }

    navigateToResults() {
        this.clearMessages();
        if (this.pageManager) {
            this.pageManager.navigateToResults();
        }
    }

    slideToRecommendedConnections(): void {
        requestAnimationFrame(() => {
            if (this.elements.activityTimeBox) {
                this.elements.activityTimeBox.scrollIntoView({behavior: 'smooth', block: 'center'});
            }

            const topSlider = this.elements["topSlider"];
            if (topSlider && topSlider.querySelector('.active-time')) {
                const topActiveBtn = topSlider.querySelector('.active-time') as HTMLElement;
                const scrollPos = topActiveBtn.offsetLeft - (topSlider.offsetWidth / 2) + (topActiveBtn.offsetWidth / 2);
                topSlider.scrollTo({left: scrollPos, behavior: 'smooth'});
            }

            const bottomSlider = this.elements["bottomSlider"];
            if (bottomSlider && bottomSlider.querySelector('.active-time')) {
                const bottomActiveBtn = bottomSlider.querySelector('.active-time') as HTMLElement;
                const scrollPos = bottomActiveBtn.offsetLeft - (bottomSlider.offsetWidth / 2) + (bottomActiveBtn.offsetWidth / 2);
                bottomSlider.scrollTo({left: scrollPos, behavior: 'smooth'});
            }
        });
    }

    navigateToForm(): void {
        this._supersedeSearches();
        this._setResultsSkeletonVisible(false);
        this.clearMessages();
        if (this.pageManager) {
            this.pageManager.navigateToForm();
        }
        this.state.toConnections = [];
        this.state.fromConnections = [];
        this.state.activityTimes = {start: '', end: '', duration: ''};

        // Reset collapsible states when going back to form
        if (this.elements.collapsibleToActivity) this.elements.collapsibleToActivity.classList.remove('expanded');
        if (this.elements.collapsibleFromActivity) this.elements.collapsibleFromActivity.classList.remove('expanded');
    }

    /**
     * Builds the `POST /share/` request body from the current selection.
     * `activity` must be present: bundled mode rejects a share without one (code 5004).
     */
    _buildSharePayload(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
        if (!this.elements.originInput) throw new Error("Origin input not available");
        if (!this.state.selectedDate) throw new Error("Selected date not available");

        const lat = this.elements.originInput.dataset.lat;
        const lon = this.elements.originInput.dataset.lon;
        const originValue = this.elements.originInput.value;

        return {
            origin: originValue,
            // Always send the human-readable value. Sending null here (the old behaviour for
            // address-typed origins) is what made restored origins come back as raw text.
            origin_display_name: originValue,
            origin_lat: lat ? parseFloat(lat) : null,
            origin_lon: lon ? parseFloat(lon) : null,
            date: formatDatetime(this.state.selectedDate), // yyyy-MM-dd
            dateEnd: this.config.multiday && this.state.selectedEndDate ? formatDatetime(this.state.selectedEndDate) : null,
            to_connection_start_time: this.state.selectedToConnection?.connection_start_timestamp ?? null,
            to_connection_end_time: this.state.selectedToConnection?.connection_end_timestamp ?? null,
            from_connection_start_time: this.state.selectedFromConnection?.connection_start_timestamp ?? null,
            from_connection_end_time: this.state.selectedFromConnection?.connection_end_timestamp ?? null,
            activity: this.state.activity ?? null,
            payload: this.state.shareContext?.payload ?? null,
            // The toggle position travels with the share, so a recipient searches the same
            // pool of services the creator did. `state.useFlex` is seeded from an inbound
            // share in _loadFromShareID(), so it is the single source of truth here.
            use_flex: this.state.useFlex,
            shareURLPrefix: this.config.shareURLPrefix && absoluteShareUrlPrefix(this.config.shareURLPrefix, window.location.href),
            ...overrides,
        };
    }

    /** Identity of the current share-able selection; a change invalidates the cached share link. */
    _shareSelectionKey(): string {
        return [
            this.state.selectedToConnection?.connection_id ?? '-',
            this.state.selectedFromConnection?.connection_id ?? '-',
            this.elements.originInput?.value ?? '',
            this.state.selectedDate ? formatDatetime(this.state.selectedDate) : '',
            String(this.state.useFlex),
        ].join('|');
    }

    async handleShare() {
        this.clearMessages();
        // A share link replays an activity search; journey mode has nothing to replay.
        if (this.journey) return;

        try {
            if (!this.elements.originInput) throw new Error("Origin input not available");
            if (!this.state.selectedDate) throw new Error("Selected date not available");

            // A share without an activity object cannot be replayed via ?share_id= (5004).
            // `state.activity` is set by every successful fetchActivityData(), and the share
            // menu item is only enabled on the results page, so this is defensive.
            if (!this.state.activity) {
                this.showError(this.t('errors.shareNoActivityData'), 'results', true);
                return;
            }

            const selectionKey = this._shareSelectionKey();
            let shareId: string | undefined;

            // While a shared journey is open, its id is *the* link — passing it on must hand
            // over the very same share, even after the recipient re-planned from their own
            // departure point. A new id is only ever minted on a page that was never opened
            // from a share link.
            if (this.state.shareContext?.shareId) {
                shareId = this.state.shareContext.shareId;
            } else if (this._shareUrlCache?.key === selectionKey) {
                shareId = this._shareUrlCache.shareId;
            } else {
                const result = await this.apiService!.createShare(this._buildSharePayload());
                if (this.destroyed) return;
                shareId = result?.shareId;
                if (!shareId) throw new Error(this.t('errors.shareLinkCreateFailed'));
                this._shareUrlCache = { key: selectionKey, shareId };
            }

            if (!this.config.shareURLPrefix) throw new Error("Share URL prefix not configured");
            const url = new URL(buildShareUrl(this.config.shareURLPrefix, shareId), window.location.href);

            if (navigator.share) {
                await navigator.share({
                    // Falls back to where the activity is: a share sheet with no label at
                    // all tells the recipient nothing about what they are being sent.
                    title: resolveActivityName(this.config)
                        ?? firstNonBlank(this.config.activityStartLocationDisplayName, this.config.activityStartLocation)
                        ?? undefined,
                    url: url.toString(),
                });
            } else if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(url.toString());
                this.showInfo(this.t('shareUrlCopied'));
            } else {
                // Fallback for older browsers
                const textArea = document.createElement("textarea");
                textArea.value = url.toString();
                textArea.style.position = 'fixed';
                textArea.style.top = '-9999px';
                document.body.appendChild(textArea);
                textArea.focus();
                textArea.select();
                try {
                    const successful = document.execCommand('copy');
                    if (successful) {
                        this.showInfo(this.t('shareUrlCopied'));
                    } else {
                        throw new Error('execCommand failed');
                    }
                } finally {
                    document.body.removeChild(textArea);
                }
            }
        } catch (error) {
            if (error.isSessionExpired || this.destroyed) return;
            console.error("Share failed:", error);
            if (error.name !== 'AbortError') {
                this.showError(this.t('shareUrlCopyFailed'), 'results', true);
            }
        }
    }

    /** Removes ?diana-share= from the address bar without reloading. */
    _stripShareParamFromUrl(): void {
        const currentUrl = new URL(window.location.href);
        if (currentUrl.searchParams.has('diana-share')) {
            currentUrl.searchParams.delete('diana-share');
            window.history.replaceState(null, '', currentUrl.toString());
        }
    }

    /**
     * Abandons share mode and boots the widget normally with the host page's own config.
     * Used whenever a share cannot be honoured (invalid id, expired, past date, bad activity).
     */
    async _abandonShareAndInitNormally(infoKey?: string): Promise<void> {
        this.state.shareContext = null;
        this.config.shareId = undefined;
        this.config.readOnly = false;
        this._stripShareParamFromUrl();
        await this.initDOM();
        if (infoKey) this.showInfo(this.t(infoKey));
    }

    /** Builds the in-memory share context from a `GET /share/<id>/` response. */
    _buildShareContext(shareId: string, data: ShareDataResponse): ShareContext {
        const lat = data.origin_lat != null ? parseFloat(String(data.origin_lat)) : null;
        const lon = data.origin_lon != null ? parseFloat(String(data.origin_lon)) : null;
        return {
            shareId,
            origin: data.origin_display_name || data.origin,
            originDisplayName: data.origin_display_name ?? null,
            originLat: lat != null && !isNaN(lat) ? lat : null,
            originLon: lon != null && !isNaN(lon) ? lon : null,
            date: data.date,
            dateEnd: data.dateEnd ?? null,
            toConnectionStartTime: data.to_connection_start_time ?? null,
            toConnectionEndTime: data.to_connection_end_time ?? null,
            fromConnectionStartTime: data.from_connection_start_time ?? null,
            fromConnectionEndTime: data.from_connection_end_time ?? null,
            activity: data.activity ?? null,
            payload: data.payload ?? null,
            useFlex: data.use_flex ?? false,
        };
    }

    /**
     * Reads back what `_setOriginInputValue()` wrote. `#originInput` is the canonical
     * departure point - both `_buildActivityParams()` and the share banner read it - so
     * this is the whole state that has to be restored when a re-plan fails.
     */
    _readOriginInputValue(): OriginValue | null {
        const input = this.elements.originInput;
        if (!input) return null;
        return {
            value: input.value,
            lat: input.getAttribute('data-lat'),
            lon: input.getAttribute('data-lon'),
        };
    }

    /** Captures the connections currently on screen so a failed re-plan can put them back. */
    _snapshotConnectionState(): ConnectionSnapshot {
        return {
            toConnections: [...this.state.toConnections],
            fromConnections: [...this.state.fromConnections],
            selectedToConnection: this.state.selectedToConnection,
            selectedFromConnection: this.state.selectedFromConnection,
            recommendedToIndex: this.state.recommendedToIndex,
            recommendedFromIndex: this.state.recommendedFromIndex,
            activity: this.state.activity,
            sharedJourney: this.state.sharedJourney,
            hasMoreBeforeToActivity: this.state.hasMoreBeforeToActivity,
            hasMoreAfterToActivity: this.state.hasMoreAfterToActivity,
            hasMoreBeforeFromActivity: this.state.hasMoreBeforeFromActivity,
            hasMoreAfterFromActivity: this.state.hasMoreAfterFromActivity,
        };
    }

    /** Selects the trips the guest had picked again, once the restored connections are drawn. */
    _reselectConnections({selectedToConnection, selectedFromConnection}: ConnectionSnapshot): void {
        if (selectedToConnection) this.selectConnectionByIndex('to', this.state.toConnections.indexOf(selectedToConnection));
        if (selectedFromConnection) this.selectConnectionByIndex('from', this.state.fromConnections.indexOf(selectedFromConnection));
    }

    /** Counterpart of `_snapshotConnectionState()`. The caller re-renders afterwards. */
    _restoreConnectionState(snapshot: ConnectionSnapshot): void {
        this.state.toConnections = snapshot.toConnections;
        this.state.fromConnections = snapshot.fromConnections;
        this.state.recommendedToIndex = snapshot.recommendedToIndex;
        this.state.recommendedFromIndex = snapshot.recommendedFromIndex;
        this.state.activity = snapshot.activity;
        this.state.sharedJourney = snapshot.sharedJourney;
        this.state.hasMoreBeforeToActivity = snapshot.hasMoreBeforeToActivity;
        this.state.hasMoreAfterToActivity = snapshot.hasMoreAfterToActivity;
        this.state.hasMoreBeforeFromActivity = snapshot.hasMoreBeforeFromActivity;
        this.state.hasMoreAfterFromActivity = snapshot.hasMoreAfterFromActivity;
    }

    /**
     * Writes a value (and its optional coordinates) into the origin input and syncs the
     * clear / current-location icons. Passing an empty value clears the field.
     */
    _setOriginInputValue(value: string, lat: number | string | null, lon: number | string | null): void {
        const input = this.elements.originInput;
        if (!input) return;

        input.value = value;
        input.removeAttribute('data-location-value');
        input.removeAttribute('data-location-type');
        if (value && lat != null && lat !== '' && lon != null && lon !== '') {
            input.setAttribute('data-lat', String(lat));
            input.setAttribute('data-lon', String(lon));
        } else {
            input.removeAttribute('data-lat');
            input.removeAttribute('data-lon');
        }

        this._markOriginInvalid(false);
        this._syncOriginInputButtons();
    }

    /**
     * Loads a shared journey.
     *
     * The share is fetched *before* initDOM() so the shared activity data can be written
     * over the local config: the templates stringify the config exactly once, so an
     * override applied after DOM init would have no effect. This is what makes a share
     * link reproduce the creator's tour on any host page, regardless of how that page
     * configured the widget.
     */
    async _loadFromShareID(shareId: string): Promise<void> {
        if (!isValidShareId(shareId)) {
            await this._abandonShareAndInitNormally();
            return;
        }

        let data: ShareDataResponse;
        try {
            data = await this.apiService!.fetchShare(shareId);
        } catch (error) {
            if (error.isSessionExpired || this.destroyed) return;
            // 5001 (unknown/expired) and any other retrieval failure: fall back to a
            // normally-configured widget rather than leaving a dead one behind.
            console.warn("Could not load shared journey, falling back to normal mode:", error);
            await this._abandonShareAndInitNormally('errors.shareLinkInvalidExpired');
            return;
        }

        if (this.destroyed) return;

        const ctx = this._buildShareContext(shareId, data);

        // Snapshot the config so a share carrying unusable activity data can be rolled back.
        const configSnapshot = { ...this.config };

        if (ctx.activity) {
            applySharedActivityToConfig(ctx.activity, data, this.config);

            const validation = validateConfig(this.config);
            if (validation.errors.length > 0) {
                console.warn("Shared activity data failed validation, using local config instead:", validation.errors);
                this.config = configSnapshot;
                ctx.activity = null;
            } else {
                this.config = validation.config;
            }
        }

        // Dates always come from the share, even for legacy shares with no activity object.
        const sharedDate = DateTime.fromISO(data.date, {zone: 'utc'}).startOf('day');
        const sharedDateEnd = data.dateEnd ? DateTime.fromISO(data.dateEnd, {zone: 'utc'}).startOf('day') : null;
        // "Today" in the activity's own timezone, expressed as UTC midnight so it is
        // directly comparable to the calendar dates above.
        const todayIso = DateTime.now().setZone(this.config.timezone).toISODate() as string;
        const today = DateTime.fromISO(todayIso, {zone: 'utc'}).startOf('day');

        if (!sharedDate.isValid || sharedDate < today) {
            this.config = configSnapshot;
            await this._abandonShareAndInitNormally('infos.sharedDateInPast');
            return;
        }
        if (sharedDateEnd && (!sharedDateEnd.isValid || sharedDateEnd < sharedDate)) {
            this.config = configSnapshot;
            await this._abandonShareAndInitNormally('infos.sharedDateInPast');
            return;
        }

        this.state.selectedDate = sharedDate.toJSDate();
        this.state.selectedEndDate = this.config.multiday && sharedDateEnd ? sharedDateEnd.toJSDate() : null;

        this.state.shareContext = ctx;
        this.state.activity = ctx.activity;

        // A host-page origin override must not survive into share mode: it would overwrite
        // the origin chosen below and (when the field is disabled) stop the recipient
        // changing where they travel from. The recipient's *own* saved start location is a
        // different matter - it is their own last choice and it beats the share's origin
        // (see resolveShareOrigin below), so caching stays on: reading it seeds the first
        // search, and writing it keeps a later pick from the "change departure point"
        // dialog for next time.
        this.config.overrideUserStartLocation = null;
        this.config.overrideUserStartLocationType = null;
        this.config.disableUserStartLocationField = false;

        // Must be set before initDOM(): the form template stringifies the toggle's checked
        // state once, so the recipient sees the same on-demand setting the creator shared.
        this.state.useFlex = ctx.useFlex;

        await this.initDOM();
        if (this.destroyed) return;

        // A share recipient opened a link to one specific journey - the search form is
        // never theirs to see. Go to the results page immediately and let the skeleton
        // stand in for the connections until they arrive.
        this.navigateToResults();
        this._setResultsSkeletonVisible(true);
        // Until then there is nothing to go back to: the guest has not seen the form.
        if (this.elements.backBtn) this.elements.backBtn.style.visibility = 'hidden';

        // Read the cache explicitly rather than inspecting what initDOM() left in the field:
        // the form template also seeds #originInput from config.userStartLocationDefault,
        // which is not the recipient's saved location and must not beat the share's origin.
        const shareOrigin = resolveShareOrigin(this._getCachedStartLocation(), ctx);
        this._setOriginInputValue(shareOrigin.value, shareOrigin.lat, shareOrigin.lon);

        this._syncDateFieldFromState();

        this._renderShareInfoBanner();

        // The baseline a failed "change departure point" rolls back to. Seeded before the
        // first search, with the origin actually being searched, so it exists even if that
        // search fails.
        this._lastSearchedOrigin = this._readOriginInputValue();

        // Search straight away: the recipient was sent a journey and must be able to see it
        // before deciding anything. Changing the departure point is offered afterwards, from
        // the share info banner (see _showShareOriginDialog).
        try {
            const searched = await this._runSharedSearch();

            // The saved start location is keyed per container, not per activity, so a stale
            // entry can belong to a different city entirely. When it finds nothing, fall
            // back once to the origin the share was created with rather than handing the
            // recipient an error page for a perfectly good link.
            const foundNothing = this.state.toConnections.length === 0 && this.state.fromConnections.length === 0;
            if (searched && shareOrigin.fromCache && foundNothing && ctx.origin) {
                this._setOriginInputValue(ctx.origin, ctx.originLat, ctx.originLon);
                this._renderShareInfoBanner();
                this._lastSearchedOrigin = this._readOriginInputValue();
                await this._runSharedSearch();
            }
        } finally {
            this._setResultsSkeletonVisible(false);
            if (this.elements.backBtn) this.elements.backBtn.style.visibility = '';
        }
    }

    /**
     * Paints a styled skeleton before any of the real DOM exists.
     *
     * Opening a share link starts with `GET /share/<id>/`, which happens before initDOM()
     * because the shared activity data has to be written over the config first. Without
     * this the host page shows an empty box for that whole roundtrip. initDOM(),
     * _showFatalError() and _abandonShareAndInitNormally() all clear the shadow root
     * before rendering, so this is replaced cleanly whichever way the load ends.
     */
    _showBootSkeleton(): void {
        if (!this.shadowRoot) return;

        const styleTag = document.createElement('style');
        styleTag.textContent = styles;
        this.shadowRoot.appendChild(styleTag);

        const bootContainer = document.createElement('div');
        bootContainer.className = 'diana-container';
        // The activity name is not known yet (it arrives with the share), so the header is
        // a placeholder bar rather than the real one initDOM() will render.
        bootContainer.innerHTML = `
          <div class="modal visible">
            <div class="modal-content">
              <div id="resultsPage" class="modal-page active is-loading">
                <div class="modal-body-result">
                  <div class="slider-wrapper etc">
                    <div class="skeleton-boot-header">
                      <span class="skeleton-block skeleton-line skeleton-line-sm"></span>
                    </div>
                  </div>
                  ${getResultsSkeletonHTML({t: (key) => this.t(key)})}
                </div>
              </div>
            </div>
          </div>
        `;
        this.shadowRoot.appendChild(bootContainer);
        this.dianaWidgetRootContainer = bootContainer;
        this._applyExternalStyles();
    }

    /**
     * Runs the search for a shared journey, reporting failures as a share-load error.
     *
     * @returns false when the request itself failed or the guest has moved on meanwhile. Empty connection lists are *not* a
     *          failure - callers that retry from a different origin need to tell the two
     *          apart, since a transport error says nothing about the departure point.
     */
    async _runSharedSearch(): Promise<boolean> {
        try {
            const search = this.handleSearch();
            const generation = this.searchGeneration;
            await search;
            return generation === this.searchGeneration;
        } catch (error) {
            if (error.isSessionExpired) return false;
            console.error("Failed to load connections for shared journey:", error);
            this._showFatalError(this.t('errors.shareLinkErrorTitle'), error.message, "info", true);
            return false;
        }
    }

    _isShareOriginDialogOpen(): boolean {
        return this.elements.shareOriginOverlay?.classList.contains('visible') === true;
    }

    /**
     * Opens the "change departure point" dialog over the results, so the shared journey
     * stays visible behind it. Never opened automatically — only from the banner button.
     */
    _showShareOriginDialog(): void {
        const overlay = this.elements.shareOriginOverlay;
        const ctx = this.state.shareContext;
        if (!overlay || !ctx) return;

        if (this.elements.shareOriginText) {
            this.elements.shareOriginText.textContent = this.t('shareOriginDialog.hint', {origin: ctx.origin});
        }
        this._setShareOriginStatus(null);

        // Start from what is currently in effect, pre-selected so typing replaces it.
        if (this.elements.shareOriginInput) {
            this.elements.shareOriginInput.value = this.elements.originInput?.value ?? '';
        }
        this.state.suggestions = [];

        overlay.style.display = 'flex';
        overlay.classList.add('visible');
        // renderSuggestions() targets the dialog only once it is marked visible.
        this.renderSuggestions();

        this.elements.shareOriginInput?.focus();
        this.elements.shareOriginInput?.select();
    }

    _hideShareOriginDialog(): void {
        const overlay = this.elements.shareOriginOverlay;
        if (!overlay) return;
        this.state.suggestions = [];
        this.renderSuggestions();
        overlay.classList.remove('visible');
        overlay.style.display = 'none';
        this._setShareOriginStatus(null);
        this.elements.resultsPage?.querySelector<HTMLElement>('[data-action="change-share-origin"]')?.focus({preventScroll: true});
    }

    /**
     * The dialog covers the pages, so it needs its own message line: showInfo/showError
     * write into containers that live on the form and results pages behind it.
     */
    _setShareOriginStatus(message: string | null, isError = false): void {
        const el = this.elements.shareOriginStatus;
        if (!el) return;
        el.textContent = message ?? '';
        el.classList.toggle('is-error', !!message && isError);
        el.style.display = message ? 'block' : 'none';
    }

    /** Binds the change-departure-point dialog. The share id and the tour never change here. */
    _setupShareOriginDialogListeners(): void {
        const overlay = this.elements.shareOriginOverlay;
        if (!overlay) return;

        const close = () => this._hideShareOriginDialog();

        this.elements.shareOriginCloseBtn?.addEventListener('click', close);
        this.elements.shareOriginCancelBtn?.addEventListener('click', close);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close();
        });
        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') close();
            if (e.key !== 'Tab') return;
            // Tab stays inside, as in the calendar.
            const controls = Array.from(overlay.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'));
            const active = this.shadowRoot?.activeElement;
            const target = e.shiftKey && active === controls[0] ? controls[controls.length - 1]
                : !e.shiftKey && active === controls[controls.length - 1] ? controls[0] : null;
            if (!target) return;
            e.preventDefault();
            target.focus();
        });

        if (this.elements.shareOriginInput) {
            this.elements.shareOriginInput.addEventListener('input', (e) => {
                this._setShareOriginStatus(null);
                this.debouncedHandleAddressInput((e.target as HTMLInputElement).value.trim());
            });
            this.elements.shareOriginInput.addEventListener('keydown', (e) => this._handleOriginInputKeydown(e));
        }

        this.elements.shareOriginSuggestions?.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            const item = target.closest('.suggestion-item') as HTMLElement | null;
            if (item) {
                this.handleSuggestionSelect(item.dataset.value, item.dataset.lat, item.dataset.lon);
            }
        });

        this.elements.shareOriginLocationBtn?.addEventListener('click', () => {
            void this.handleCurrentLocation();
        });
    }

    /**
     * Called when the user picks a new origin while viewing a shared journey.
     *
     * The share id deliberately stays the same — it is the link the recipient was given and
     * the one they pass on. `GET /connections?share_id=…` treats the recipient's own
     * `user_start_location` as an override while the backend keeps using the *stored*
     * arrival time as the consumer-mode arrive-by target, so re-planning from somewhere
     * else still lands on the creator's meeting time.
     */
    async _handleOriginChangedInShareMode(): Promise<void> {
        if (!this.state.shareContext) return;

        // The creator's meeting time still governs: renderConnectionResults() re-applies
        // the shared selection against whatever the new origin returns.
        this._renderShareInfoBanner();

        // Two quick origin changes fire two overlapping /connections requests. Only the
        // newest may paint - and, crucially, only the newest may roll anything back.
        const previousOrigin = this._lastSearchedOrigin;
        const pickedOrigin = this._readOriginInputValue();
        const previousResults = this._snapshotConnectionState();

        this._setResultsSkeletonVisible(true);

        const hadJourney = previousResults.toConnections.length > 0 || previousResults.fromConnections.length > 0;
        const shownConnections = this.state.toConnections;

        let failure: string | null = null;
        // handleSearch() catches transport/API errors itself: it leaves the lists alone and
        // the reason in state.error, which it cleared when it started.
        const search = this.handleSearch();
        const generation = this.searchGeneration;
        try {
            await search;
            const foundNothing = this.state.toConnections.length === 0 && this.state.fromConnections.length === 0;
            if (foundNothing && this.state.toConnections !== shownConnections) {
                failure = this.t(hadJourney ? 'errors.shareOriginNoConnections' : 'errors.api.noConnectionsFound');
            } else if (this.state.error) {
                failure = hadJourney ? this.t('errors.shareOriginSearchFailed') : this.state.error;
            }
        } catch (error) {
            if (error?.isSessionExpired) return;
            console.error("Search after origin change failed:", error);
            failure = this.t(hadJourney ? 'errors.shareOriginSearchFailed' : 'errors.api.unknown');
        } finally {
            if (generation === this.searchGeneration) this._setResultsSkeletonVisible(false);
        }

        if (generation !== this.searchGeneration) {
            // Back on the form the place stays in the field, so it is still the guest's choice.
            if (this._readOriginInputValue()?.value === pickedOrigin?.value) this._rememberOrigin(pickedOrigin);
            return;
        }

        if (failure) {
            // Put the recipient back where they were: same departure point, same journey.
            if (previousOrigin) {
                this._setOriginInputValue(previousOrigin.value, previousOrigin.lat, previousOrigin.lon);
            }
            // An answer without connections has cleared the sliders, so the previous connections
            // have to be re-rendered. After an API error they are still there, with the trips the
            // recipient picked.
            if (this.state.toConnections !== shownConnections) {
                this._restoreConnectionState(previousResults);
                if (hadJourney) {
                    this.renderConnectionResults();
                    this._reselectConnections(previousResults);
                }
            }
            this._renderShareInfoBanner();
            this.showError(failure, 'results', true);
            return;
        }

        this._lastSearchedOrigin = this._readOriginInputValue();
        this._rememberOrigin(pickedOrigin);
    }

    /** Saves a departure point picked on a shared journey as the guest's own start location. */
    _rememberOrigin(origin: OriginValue | null): void {
        if (origin?.value) this._setCachedStartLocation(origin.value, origin.lat, origin.lon);
    }

    /**
     * Renders the share info banner (results page only): which meeting point and time the
     * creator planned, the departure point currently in effect, and a button to change it.
     * Also drives the visibility of the "leave share mode" button.
     */
    _renderShareInfoBanner(): void {
        const ctx = this.state.shareContext;
        const banner = this.elements.shareInfoBanner;
        if (!banner) return;

        if (!ctx) {
            banner.style.display = 'none';
            banner.innerHTML = '';
            return;
        }

        const locale = {EN: 'en-GB', DE: 'de-DE', FR: 'fr-FR', IT: 'it-IT', TH: 'th-TH', ES: 'es-ES'}[this.config.language] || 'en-GB';
        const parts: string[] = [];
        const originChanged = !!this.elements.originInput
            && this.elements.originInput.value !== ctx.origin;

        if (ctx.toConnectionEndTime) {
            const meetingLocation = firstNonBlank(this.config.activityStartLocationDisplayName, this.config.activityName, this.config.activityStartLocation);
            const meetingTime = convertUTCToLocalTime(ctx.toConnectionEndTime, this.config.timezone);
            const meetingDate = formatLegDateForDisplay(ctx.toConnectionEndTime, this.config.timezone, this.config.language, 'dd.MM.yyyy');
            parts.push(this.t(
                originChanged ? 'shareInfo.meetingPointChangedOrigin' : 'shareInfo.meetingPoint',
                {
                    location: escapeHtml(meetingLocation ?? ''),
                    date: escapeHtml(meetingDate || DateTime.fromISO(ctx.date).setLocale(locale).toFormat('dd.MM.yyyy')),
                    time: escapeHtml(meetingTime),
                    origin: escapeHtml(this.elements.originInput?.value ?? ''),
                }
            ));
        }

        if (ctx.fromConnectionStartTime) {
            parts.push(this.t('shareInfo.tourEnd', {
                location: escapeHtml(firstNonBlank(this.config.activityEndLocationDisplayName, this.config.activityName, this.config.activityEndLocation) ?? ''),
                date: escapeHtml(formatLegDateForDisplay(ctx.fromConnectionStartTime, this.config.timezone, this.config.language, 'dd.MM.yyyy')),
                time: escapeHtml(convertUTCToLocalTime(ctx.fromConnectionStartTime, this.config.timezone)),
            }));
        }

        // From another departure point the shared connections do not apply anyway.
        if (!originChanged) {
            if (this.state.sharedJourney?.to_connection_found === false) parts.push(escapeHtml(this.t('shareInfo.toConnectionGone')));
            if (this.state.sharedJourney?.from_connection_found === false) parts.push(escapeHtml(this.t('shareInfo.fromConnectionGone')));
        }

        // The departure point currently in effect, with the affordance to change it. This is
        // the only place a share recipient can re-plan from somewhere else, so it sits right
        // under the journey it applies to rather than behind a blocking dialog on load.
        const currentOrigin = this.elements.originInput?.value ?? '';
        const originRow = `
            <div class="share-origin-row">
                <div class="share-origin-current">
                    <span class="share-origin-current-label">${escapeHtml(this.t('origin'))}</span>
                    <span class="share-origin-current-value">${escapeHtml(currentOrigin)}</span>
                </div>
                <button type="button" class="share-origin-change-btn" data-action="change-share-origin">${escapeHtml(this.t('shareOriginDialog.change'))}</button>
            </div>`;

        banner.innerHTML = parts.map(p => `<p>${p}</p>`).join('') + originRow;
        banner.style.display = 'block';
    }


    showMenuModal() {
        if (this.elements.menuModalOverlay) {
            this.elements.menuModalOverlay.style.display = 'flex';
            // Use requestAnimationFrame to ensure the display property has been applied before adding the class for transition
            requestAnimationFrame(() => {
                this.elements.menuModalOverlay?.classList.add('visible');
            });
        }
    }

    hideMenuModal() {
        const overlay = this.elements.menuModalOverlay;
        if (overlay) {
            overlay.classList.remove('visible');
            // Wait for the transition to finish before setting display to none
            const handleTransitionEnd = () => {
                overlay.style.display = 'none';
                overlay.removeEventListener('transitionend', handleTransitionEnd);
            };
            overlay.addEventListener('transitionend', handleTransitionEnd);
        }
    }

    handleMenuSelection(menuItem) {
        if (menuItem && menuItem.dataset.contentKey) {
            this.hideMenuModal();
            // Use a timeout to allow the hide transition to start before navigating
            setTimeout(() => {
                if (!this.destroyed) this.navigateToContentPage(menuItem.dataset.contentKey);
            }, 50);
        }
    }

    navigateToContentPage(contentKey) {
        this.clearMessages();
        this.state.currentContentKey = contentKey;
        // Close all dropdowns before navigating
        this._closeMenus();

        if (this.pageManager) {
            this.pageManager.navigateToContentPage();
        }
        this.renderContentPage(); // Method to render the actual content
    }

    renderContentPage() {
        if (!this.elements.contentPageTitle || !this.elements.contentPageBody) return;

        let title;
        let contentHTML;

        // Get the current language, fallback to EN if not supported
        const language = this.config.language && helpContent[this.config.language]
            ? this.config.language
            : 'EN';

        switch (this.state.currentContentKey) {
            case 'help':
                title = this.t('menu.helpAndSupport');
                contentHTML = helpContent[language];
                break;
            default:
                title = this.t('content.defaultTitle');
                contentHTML = `<p>${this.t('content.defaultText')}</p>`;
        }

        this.elements.contentPageTitle.textContent = title;
        this.elements.contentPageBody.innerHTML = contentHTML;
    }

    closeMenuOrContentPage() {
        this.clearMessages();
        if (this.pageManager) {
            this.pageManager.returnToActivePage();
        }
        this.state.currentContentKey = null;
    }


    setLoadingState(isLoading: boolean, isFullScreen: boolean = false): void {
        if (isFullScreen) {
            let loader = this.dianaWidgetRootContainer?.querySelector('.full-screen-loader') as HTMLElement | null;
            if (isLoading) {
                if (!loader) {
                    loader = document.createElement('div');
                    loader.className = 'full-screen-loader';
                    loader.innerHTML = `
                        <div class="loading-spinner"></div>
                        <span>${this.t("loadingStateSearching")}</span>
                    `;
                    this.dianaWidgetRootContainer?.appendChild(loader);
                }
                loader.style.display = 'flex';
            } else {
                if (loader) {
                    loader.style.display = 'none';
                }
            }
            return;
        }

        this.state.loading = isLoading;
        if (this.elements.searchBtn) {
            this.elements.searchBtn.disabled = isLoading || this.sessionExpired;
            this.elements.searchBtn.setAttribute('aria-busy', isLoading ? 'true' : 'false');
        }
        if (this.elements.originInput) this.elements.originInput.disabled = isLoading || this.sessionExpired || this.elements.originInput.classList.contains('disabled');
        this.journey?.setBusy(isLoading);


        if (this.loadingTextTimeout1) {
            clearTimeout(this.loadingTextTimeout1);
            this.loadingTextTimeout1 = null;
        }
        if (this.loadingTextTimeout2) {
            clearTimeout(this.loadingTextTimeout2);
            this.loadingTextTimeout2 = null;
        }

        if (isLoading && this.journey) {
            // One search, so no "to activity" / "from activity" steps to report.
            this._setSearchButtonLabel(this.t("loadingStateSearching"), true);
        } else if (isLoading) {
            this._setSearchButtonLabel(this.t("loadingStateToActivity"), true);

            this.loadingTextTimeout1 = setTimeout(() => {
                if (this.state.loading) {
                    this._setSearchButtonLabel(this.t("loadingStateFromActivity"), true);

                    this.loadingTextTimeout2 = setTimeout(() => {
                        if (this.state.loading) this._setSearchButtonLabel(this.t("loadingStateSearching"), true);
                    }, 1800);
                }
            }, 1300);
        } else {
            this._setSearchButtonLabel(this.t('search'), false);
        }
    }

    /**
     * Sets the search button content. While loading, text changes crossfade (with a slight blur)
     * so the rotating status reads as one label changing rather than a jump.
     */
    _setSearchButtonLabel(text: string, withSpinner: boolean): void {
        const button = this.elements.searchBtn;
        if (!button) return;
        const render = () => {
            button.innerHTML = `${withSpinner ? '<span class="loading-spinner" aria-hidden="true"></span>' : ''}<span class="btn-label">${text}</span>`;
        };

        const currentLabel = button.querySelector('.btn-label');
        const isSwapWhileLoading = withSpinner && !!button.querySelector('.loading-spinner');
        const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!currentLabel || !isSwapWhileLoading || reduceMotion) {
            render();
            return;
        }

        currentLabel.classList.add('is-swapping');
        setTimeout(() => {
            if (!this.state.loading) return; // Loading finished meanwhile; that label already won.
            render();
            const nextLabel = button.querySelector('.btn-label') as HTMLElement | null;
            if (!nextLabel) return;
            nextLabel.classList.add('is-swapping');
            void nextLabel.offsetWidth; // Commit the hidden state so the fade-in transitions.
            nextLabel.classList.remove('is-swapping');
        }, 120);
    }

    /**
     * Displays a full-widget message, used for fatal errors or states
     * where the main UI cannot be rendered.
     * @param {string} title The title of the message.
     * @param {string|HTMLElement} message The message: text, or an element to show as it is.
     * @param {string} type 'error' or 'info' for styling.
     * @param {boolean} isShareError If true, there is a reload page button.
     */
    _showFatalError(title: string, message: string | HTMLElement, type = 'error', isShareError = false) {
        let body: HTMLElement;
        if (typeof message === 'string') {
            body = document.createElement('p');
            body.textContent = message;
        } else {
            body = message;
        }

        if (!this.shadowRoot) {
            console.error("Cannot show fatal error because shadowRoot is not available.");
            if (this.container) {
                this.container.innerHTML = `<h3>${escapeHtml(title)}</h3>`;
                this.container.appendChild(body);
            }
            return;
        }

        if (this.destroyed) return;

        // Always clear shadow root and set up container + styles for a fatal error
        this.shadowRoot.innerHTML = '';

        const styleTag = document.createElement('style');
        styleTag.textContent = styles; // Assuming `styles` is available from import
        this.shadowRoot.appendChild(styleTag);

        this.dianaWidgetRootContainer = document.createElement('div');
        this.dianaWidgetRootContainer.className = 'diana-container';
        this.shadowRoot.appendChild(this.dianaWidgetRootContainer);
        this._applyExternalStyles();

        const boxClass = type === 'info' ? 'fatal-info-box' : 'fatal-error-box';
        const titleClass = type === 'info' ? 'title-info' : 'title-error';

        let reloadButtonHTML = '';
        if (isShareError) {
            reloadButtonHTML = `
              <p style="margin-top: 20px;">
                <a href="#" id="reload-share-error-link" class="share-error-reload-link">${this.t('reloadPage')}</a>
              </p>
            `;
        }

        const fallbackHTML = `
          <div class="${boxClass}">
            <h3 class="${titleClass}">${escapeHtml(title)}</h3>
            ${reloadButtonHTML}
          </div>
        `;
        this.dianaWidgetRootContainer.innerHTML = fallbackHTML;
        this.dianaWidgetRootContainer.querySelector('h3')?.after(body);

        if (isShareError) {
            const reloadLink = this.dianaWidgetRootContainer.querySelector('#reload-share-error-link');
            if (reloadLink) {
                reloadLink.addEventListener('click', (e) => {
                    e.preventDefault();
                    const currentUrl = new URL(window.location.href);
                    currentUrl.searchParams.delete('diana-share');
                    window.location.href = currentUrl.toString();
                });
            }
        }
    }

    /**
     * The page whose message containers are actually on screen. Errors and info raised
     * during a shared-journey re-plan must land on the results page, because the form
     * page the widget normally reports to is never shown to a share recipient.
     */
    _activeMessagePage(): 'form' | 'results' {
        return this.elements.resultsPage?.classList.contains('active') ? 'results' : 'form';
    }

    /**
     * Shows or hides the results-page loading skeleton. `is-loading` hides the real
     * sliders and content area, so the skeleton takes their place while the widget
     * header above it stays visible.
     */
    _setResultsSkeletonVisible(visible: boolean): void {
        this.elements.resultsPage?.classList.toggle('is-loading', visible);
    }

    showError(message: string | null, page = 'form', preserveContent = false, details: unknown = null) {
        this.state.error = message;
        // Nothing works until the page is reloaded, so that message stays.
        if (this.sessionExpired) return;
        // The change-origin dialog overlays the pages, so it owns the message surface.
        if (this._isShareOriginDialogOpen()) this._setShareOriginStatus(message, true);
        const errorContainer = page === 'form' ? this.elements.formErrorContainer : this.elements.resultsErrorContainer;
        const debugContainer = page === 'form' ? this.elements.formDebugContainer : this.elements.resultsDebugContainer;

        if (errorContainer) {
            errorContainer.textContent = message ?? '';
            errorContainer.style.display = message ? "block" : "none";
            if (message) {
                errorContainer.setAttribute('role', 'alert');
            } else {
                errorContainer.removeAttribute('role');
            }
        }

        if (debugContainer) {
            if (this.config.dev && details) {
                debugContainer.style.display = 'block';
                this.renderDebugContent(debugContainer, typeof details === 'string' ? details : JSON.stringify(details, null, 2));
            } else {
                debugContainer.innerHTML = '';
                debugContainer.style.display = 'none';
            }
        }

        if (message) {
            console.error(`Widget Error: ${message}`);
            // Only clear content if the flag is not set
            if (page === 'results' && !preserveContent && this.elements.resultsPage?.classList.contains('active')) {
                if (this.elements.responseBox) this.elements.responseBox.innerHTML = '';
                if (this.elements.responseBoxBottom) this.elements.responseBoxBottom.innerHTML = '';
                if (this.elements.activityTimeBox) this.elements.activityTimeBox.innerHTML = '';
                if (this.elements.topSlider) this.elements.topSlider.innerHTML = '';
                if (this.elements.bottomSlider) this.elements.bottomSlider.innerHTML = '';
            }
        }
    }

    /**
     * Renders debug content with toggle functionality
     * @param container - The container element for debug content
     * @param content - The content to display
     */
    private renderDebugContent(container: HTMLElement, content: string): void {
        container.innerHTML = `
            <div class="debug-toggle">${this.t('debug.showDetails')}</div>
            <div class="debug-content" style="display:none;">
                <pre>${escapeHtml(content)}</pre>
            </div>`;
        container.querySelector('.debug-toggle')?.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            const contentEl = target.nextElementSibling as HTMLElement;
            const isVisible = contentEl.style.display === 'block';
            contentEl.style.display = isVisible ? 'none' : 'block';
            target.textContent = isVisible ? this.t('debug.showDetails') : this.t('debug.hideDetails');
        });
    }

    showInfo(message) {
        this.state.info = message;
        // The change-origin dialog overlays the pages, so it owns the message surface.
        if (this._isShareOriginDialogOpen()) this._setShareOriginStatus(message);

        // Written to whichever page is on screen: a share recipient re-planning their
        // journey never sees the form page, so its #infoContainer would be a dead end.
        const containers = [this.elements.infoContainer, this.elements.resultsInfoContainer];
        const target = this._activeMessagePage() === 'results'
            ? this.elements.resultsInfoContainer
            : this.elements.infoContainer;

        containers.forEach(container => {
            if (!container) return;
            const text = container === target ? (message ?? '') : '';
            container.textContent = text;
            container.style.display = text ? "block" : "none";
            if (text) {
                container.setAttribute('role', 'status');
            } else {
                container.removeAttribute('role');
            }
        });

        if (message) {
            console.info(`Widget Info: ${message}`);
        }
    }

    clearMessages() {
        this.showError(null, 'form');
        this.showError(null, 'results');
        this.showInfo(null);
    }

    /** Sets up the date field (day strip + calendar), unless a host dateList dropdown replaces it. */
    _initDateField(): void {
        if (usesDateDropdown(this.config)) {
            this._setupDateInput();
            if (this.elements.dateSelect) return;
        }
        const section = this.elements.dateSection;
        if (!section || !this.dianaWidgetRootContainer) return;

        const mode = getDateFieldMode(this.config);
        this.dateField = new DateField(section, {
            multiday: !!this.config.multiday,
            rules: mode.rules,
            locked: mode.locked,
            language: this.config.language,
            timezone: this.config.timezone,
            // The calendar's title speaks of the activity date; journey mode has its own.
            t: (key) => this.t(this.journey && key === 'datePickerTitle' ? 'journeyMode.datePickerTitle' : key),
            overlayContainer: this.dianaWidgetRootContainer,
            onChange: (value) => this._onDateFieldChange(value),
            signal: this.teardown.signal,
        });
        this._syncDateFieldFromState();
    }

    /** Shows the dates in state (initial, shared journey, host API) in the date field. */
    _syncDateFieldFromState(): void {
        if (!this.dateField) return;
        const start = dateToIso(this.state.selectedDate);
        const end = this.config.multiday ? dateToIso(this.state.selectedEndDate) : start;
        this.dateField.setValue({start, end: end ?? start, awaitingEnd: false});
    }

    _onDateFieldChange(value: RangeValue): void {
        this.state.selectedDate = value.start ? isoToDate(value.start) : null;
        this.state.selectedEndDate = this.config.multiday && value.end ? isoToDate(value.end) : null;
        this._setDateError(null);
        this.clearMessages();
        if (!this.config.multiday && value.start) this._notifyDateChange(value.start);
    }

    /** Shows (or clears) a problem with the date choice directly under the date field. */
    _setDateError(message: string | null): void {
        const errorEl = this.elements.dateError;
        if (!errorEl) return;
        errorEl.textContent = message ?? '';
        errorEl.hidden = !message;
    }

    /** Checks the date choice before searching. */
    _validateDates(): boolean {
        if (getDateFieldMode(this.config).locked || this.elements.dateSelect) return true;
        if (!this.state.selectedDate) {
            this._setDateError(this.t('infos.dateRequired'));
            return false;
        }
        if (this.config.multiday && (this.dateField?.getValue().awaitingEnd || !this.state.selectedEndDate)) {
            this._setDateError(this.t('infos.endDateRequired'));
            return false;
        }
        this._setDateError(null);
        return true;
    }

    _notifyDateChange(isoDate: string): void {
        if (typeof this.config.onDateChange !== 'function') return;
        try {
            this.config.onDateChange(isoDate);
        } catch (e) {
            console.error("Error executing onDateChange callback:", e);
        }
    }

    /** Sets a single activity date from the host API or the dateList dropdown. */
    onDateSelectedByButton(date) {
        this.state.selectedDate = date;
        this._syncDateFieldFromState();
        this._setDateError(null);
        this.clearMessages();
        const isoDate = dateToIso(date);
        if (isoDate) this._notifyDateChange(isoDate);
    }
}
