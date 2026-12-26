import { mapIcon } from '../utils/map-icon';
/**
 * Prediction Controller
 *
 * Owns the stop-prediction popup lifecycle:
 *   - fetching arrival predictions from the backend
 *   - building and mounting the stop popup DOM
 *   - 1-second countdown ticker
 *   - 30-second full-refresh polling
 *   - minimize / restore flow
 *   - "Directions" bus-selection UI
 *
 * Extracted from FilterController so that popup / prediction changes no
 * longer require edits to the main filter state machine.
 *
 * Dependencies on map state (route colors, walk-time estimate)
 * are injected as callbacks via setRouteColorProvider / setWalkTimeProvider.
 */

import type { IStop, IPrediction } from '../../../common/transit.interface';

import type { StopWalk } from '../utils/walk-margin';
import { StopArrivalBoard } from '../components/stop-arrival-board';

interface StopPopupContext {
  stop: IStop;
  board: StopArrivalBoard;
  unavailable: boolean;
  warming: boolean;
}
import { MapStateManager } from '../state/map-state';
import { RouteRenderer } from '../renderers/route-renderer';
import { VehicleTracker } from '../trackers/vehicle-tracker';
import { DirectionsController } from './directions-controller';
import { transitApiService, type IArrivalSnapshot } from '../services/transit-api.service';
import { copyStopLink } from '../utils/stop-link';
import { stopNumberLabel } from '../utils/stop-label';
import {
  isStopSaved,
  recordRecentStop,
  subscribeRiderShortcuts,
  toggleSavedStop
} from '../utils/rider-shortcuts';
import { showToast } from '../utils/toast';
import {
  MAP_POPUP_ID,
  createMapPopup,
  dismissPopup,
  minimizePopup,
  prepareForNewPopup,
  registerActivePopup,
  restorePopup
} from '../utils/map-popup';

export class PredictionController {
  private static instance: PredictionController;

  private stateManager: MapStateManager;
  private routeRenderer: RouteRenderer;
  private vehicleTracker: VehicleTracker;
  private directionsController: DirectionsController;

  /** Provided by FilterController — returns the display color for a route ID. */
  private getRouteColor: (routeId: string) => string = () => '#4285F4';

  /** Provided by the map — returns a walk from an explicit origin, or null. */
  private getWalkEstimate: (lat: number, lon: number) => StopWalk | null = () =>
    null;

  /** Currently minimised stop (for A3 restore). */
  private minimisedStop: IStop | null = null;
  private activeBoard: StopArrivalBoard | null = null;

  /** Stop ID of the currently open prediction popup (for live refresh). */
  private openPopupStopId: string | null = null;

  /** Route filter bound to the currently open stop popup, if any. */
  private openPopupRouteId: string | null = null;

  /** Interval handle for prediction auto-refresh (30 s). */
  private predictionPollInterval: number | null = null;

  /** Interval handle for 1-second countdown ticker. */
  private predictionTickerInterval: number | null = null;
  private pollingEvents: AbortController | null = null;
  private requestVersion = 0;
  private stopSelectionPending = false;
  private stopShortcutUnsubscribe: (() => void) | null = null;
  private shortcutBindings = new WeakSet<Element>();
  private onSelection: (stop: IStop) => void = () => undefined;

  /** Avoid background map recovery while a stop is being selected or viewed. */
  get hasActiveSelection(): boolean {
    return this.stopSelectionPending || this.openPopupStopId !== null;
  }

  get hasActiveWatch(): boolean {
    return Boolean(this.activeBoard?.watched);
  }

  get sessionVersion(): number {
    return this.requestVersion;
  }

  private constructor() {
    this.stateManager = MapStateManager.getInstance();
    this.routeRenderer = RouteRenderer.getInstance();
    this.vehicleTracker = VehicleTracker.getInstance();
    this.directionsController = DirectionsController.getInstance();
  }

  static getInstance(): PredictionController {
    if (!PredictionController.instance) {
      PredictionController.instance = new PredictionController();
    }
    return PredictionController.instance;
  }

  /** Register a route color resolver (called once from FilterController). */
  setRouteColorProvider(fn: (routeId: string) => string): void {
    this.getRouteColor = fn;
  }

  /** Register the map’s walk-time estimator. */
  setWalkTimeProvider(fn: (lat: number, lon: number) => StopWalk | null): void {
    this.getWalkEstimate = fn;
  }

  /** Notify map navigation when an explicit stop choice replaces earlier intent. */
  setSelectionCallback(callback: (stop: IStop) => void): void {
    this.onSelection = callback;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Handle a stop marker click: fetch predictions and show popup.
   * Supports A3 (restore minimised popup) and A1 (select another stop before
   * directions mode).
   */
  async handleStopClick(stop: IStop): Promise<void> {
    if (this.directionsController.isActive) return;
    if (this.restoreMinimisedPopup(stop)) return;
    this.onSelection(stop);
    this.routeRenderer.setSelectedStop?.(stop, (selected) => {
      void this.handleStopClick(selected);
    });
    const version = ++this.requestVersion;
    this.stopSelectionPending = true;

    try {
      const routeFilter =
        this.stateManager.getState().selectedRouteId ?? undefined;
      const predictions = await this.fetchPredictions(stop.stopId, routeFilter);
      if (version !== this.requestVersion || this.directionsController.isActive)
        return;
      this.showStopPopup(stop, predictions);
    } catch (error) {
      console.error('[PredictionController] Error handling stop click:', error);
    } finally {
      if (version === this.requestVersion) this.stopSelectionPending = false;
    }
  }

  /**
   * Restore a minimised stop popup (A3).
   * Returns true when the stop matched the minimised stop and the popup was
   * restored — the caller should skip the normal click flow in that case.
   */
  restoreMinimisedPopup(stop: IStop): boolean {
    if (
      this.minimisedStop?.stopId === stop.stopId &&
      document.querySelector('.map-popup-tab[data-type="stop"]')
    ) {
      restorePopup('stop');
      this.minimisedStop = null;
      return true;
    }
    return false;
  }

  /** Stop prediction polling and the countdown ticker. */
  stopPolling(): void {
    this.activeBoard?.setActive(false);
    this.activeBoard = null;
    this.requestVersion++;
    this.stopSelectionPending = false;
    this.pollingEvents?.abort();
    this.pollingEvents = null;
    this.stopShortcutUnsubscribe?.();
    this.stopShortcutUnsubscribe = null;
    if (this.predictionPollInterval !== null) {
      clearInterval(this.predictionPollInterval);
      this.predictionPollInterval = null;
    }
    if (this.predictionTickerInterval !== null) {
      clearInterval(this.predictionTickerInterval);
      this.predictionTickerInterval = null;
    }
    this.openPopupStopId = null;
    this.openPopupRouteId = null;
  }

  // -------------------------------------------------------------------------
  // Private — popup building
  // -------------------------------------------------------------------------

  private async fetchPredictions(
    stopId: string,
    routeId?: string,
    signal?: AbortSignal,
    watch?: IPrediction
  ): Promise<IArrivalSnapshot | null> {
    return transitApiService.getArrivalSnapshot(stopId, routeId, signal, watch);
  }

  private showStopPopup(stop: IStop, snapshot: IArrivalSnapshot | null): void {
    prepareForNewPopup('stop');
    this.stopPolling();
    this.minimisedStop = null;

    const ctx: StopPopupContext = {
      stop,
      board: new StopArrivalBoard(
        snapshot?.rows ?? [],
        snapshot?.state === 'ready',
        this.getRouteColor,
        stop,
        () => this.getWalkEstimate(stop.lat, stop.lon),
        snapshot?.fetchedAt,
        snapshot?.clockOffsetMs
      ),
      unavailable: snapshot?.state !== 'ready',
      warming: snapshot?.state === 'warming'
    };

    const { popup, subheader } = createMapPopup(
      'stop',
      'place',
      stop.stopName,
      'Minimize'
    );

    subheader.textContent = stopNumberLabel(stop.stopId);

    subheader.insertAdjacentHTML(
      'beforeend',
      `<span class="map-popup__walk-time" hidden>
        ${mapIcon('directions_walk', 'map-popup__walk-icon')}<span data-walk-label></span>
      </span>`
    );

    const directionsBtn = this.buildDirectionsButton();
    const notice = document.createElement('div');
    notice.className = 'arrival-recovery';
    notice.innerHTML =
      '<span role="status"></span><button type="button">Retry arrivals</button>';
    popup.appendChild(notice);
    const boardHost = document.createElement('section');
    boardHost.className = 'stop-arrival-board';
    popup.appendChild(boardHost);
    // One row: the trip action first, then the two keep-for-later actions.
    const actions = document.createElement('div');
    actions.className = 'map-popup__stop-actions';
    actions.append(directionsBtn, this.buildStopShortcutActions());
    popup.appendChild(actions);

    const container = document.querySelector('.map-container');
    if (container) {
      container.appendChild(popup);
      recordRecentStop(stop);
    }

    this.bindStopCard(popup, ctx);
  }

  private bindStopCard(popup: HTMLElement, ctx: StopPopupContext, refreshNow = false): void {
    const directions = popup.querySelector<HTMLButtonElement>(
      '.map-popup__directions-btn'
    )!;
    ctx.board.mount(
      popup.querySelector<HTMLElement>('.stop-arrival-board')!,
      directions
    );
    this.bindMinimizeButton(popup, ctx);
    directions.addEventListener('click', async () => {
      const selected = ctx.board.selectedPredictions;
      const started = await this.directionsController.startDirections(
        ctx.stop,
        selected,
        !ctx.unavailable,
        {keys:ctx.board.selectedKeys, checkedAt:ctx.board.lastCheckedAt,
          routeId:this.openPopupRouteId ?? undefined}
      );
      if (started && selected.length)
        await this.renderSelectedBusRoutes(selected);
    });
    this.startPredictionPolling(ctx, refreshNow);
    this.bindStopShortcutActions(popup, ctx.stop);
  }

  private buildStopShortcutActions(): HTMLElement {
    const actions = document.createElement('div');
    actions.className = 'map-popup__actions map-popup__shortcut-actions';
    actions.innerHTML =
      `<button type="button" class="map-popup__action-btn map-popup__save-stop" title="Save stop">${mapIcon('bookmark_border')}<span>Save stop</span></button><button type="button" class="map-popup__action-btn map-popup__share-stop" title="Share stop">${mapIcon('share')}<span>Share stop</span></button>`;
    return actions;
  }

  private bindStopShortcutActions(popup: Element, stop: IStop): void {
    const save = popup.querySelector<HTMLButtonElement>(
      '.map-popup__save-stop'
    );
    const share = popup.querySelector<HTMLButtonElement>(
      '.map-popup__share-stop'
    );
    if (!save || !share) return;
    // A cached popup may have been minimized during a pending clipboard write.
    share.disabled = false;
    const isCurrent = () =>
      popup.isConnected && document.getElementById(MAP_POPUP_ID) === popup;
    const refresh = () => {
      if (!isCurrent()) return;
      const saved = isStopSaved(stop.stopId);
      save.setAttribute('aria-pressed', String(saved));
      save.querySelector('span:last-child')!.textContent = saved
        ? 'Saved'
        : 'Save stop';
      save.title = saved ? 'Remove saved stop' : 'Save stop';
      save.setAttribute('aria-label', `Save stop ${stop.stopName}`);
    };
    // Restored popup HTML has no listeners; avoid rebinding a live node twice.
    if (!this.shortcutBindings.has(popup)) {
      this.shortcutBindings.add(popup);
      save.addEventListener('click', () => {
        if (!isCurrent()) return;
        const result = toggleSavedStop(stop);
        refresh();
        showToast(result.message);
      });
      share.addEventListener('click', () => {
        if (isCurrent()) void copyStopLink(stop.stopId, share, showToast);
      });
    }
    this.stopShortcutUnsubscribe?.();
    this.stopShortcutUnsubscribe = subscribeRiderShortcuts(refresh);
    refresh();
  }

  private buildDirectionsButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'map-popup__directions-btn';
    btn.innerHTML = `
      ${mapIcon('directions_walk')}
      <span data-directions-label>Directions</span>
    `;
    return btn;
  }

  // -------------------------------------------------------------------------
  // Private — polling
  // -------------------------------------------------------------------------

  private startPredictionPolling(ctx: StopPopupContext, refreshNow = false): void {
    this.stopPolling();
    const popup = document.getElementById(MAP_POPUP_ID);
    if (!popup) return;
    this.activeBoard = ctx.board;
    ctx.board.setActive(!refreshNow && !ctx.unavailable && !document.hidden);
    this.openPopupStopId = ctx.stop.stopId;
    this.openPopupRouteId = this.stateManager.getState().selectedRouteId;
    const version = this.requestVersion;
    const events = new AbortController();
    this.pollingEvents = events;
    const notice = popup.querySelector<HTMLElement>('.arrival-recovery')!;
    const retry = notice.querySelector('button')!;
    const refreshButton =
      popup.querySelector<HTMLButtonElement>('[data-refresh]')!;
    let request: AbortController | undefined;
    let recheck = false;
    let suspended = false;
    const invalidate = () => {
      request?.abort();
      request = undefined;
      recheck = false;
    };
    events.signal.addEventListener('abort', invalidate, { once: true });
    // A different map card may also minimize the stop automatically. Keep
    // just the explicit watch alive while its own tab remains reachable.
    const present = () => {
      if (events.signal.aborted || version !== this.requestVersion) return false;
      if (popup.isConnected) return true;
      const tab = document.querySelector<HTMLElement>('.map-popup-tab[data-type="stop"]');
      if (!tab || !ctx.board.watched) {
        this.stopPolling();
        return false;
      }
      this.minimisedStop = ctx.stop;
      ctx.board.dock(tab);
      return true;
    };
    const updateNotice = () => {
      notice.hidden = !ctx.unavailable;
      const label = ctx.board.hasPredictions
        ? 'Updates paused. Showing last known arrival times.'
        : ctx.warming ? 'Waiting for the first arrival update.' : 'Arrival times are unavailable.';
      const status = notice.querySelector('span')!;
      if (status.textContent !== label) status.textContent = label;
      refreshButton.hidden = ctx.unavailable;
      ctx.board.setUnavailable(ctx.unavailable);
    };
    updateNotice();

    // 1-second countdown ticker
    this.predictionTickerInterval = window.setInterval(() => {
      if (present() && !document.hidden && !ctx.unavailable) ctx.board.tick();
    }, 1000);

    // 30-second full refresh from server
    const refresh = async () => {
      if (request || suspended || document.hidden || !present()) return;
      if (navigator.onLine === false) {
        ctx.warming = false;
        ctx.unavailable = true;
        updateNotice();
        return;
      }
      const pending = new AbortController();
      request = pending;
      // aria-disabled retains keyboard focus while the pending request is
      // coalesced above. A disabled native button would drop focus to the page.
      retry.setAttribute('aria-disabled', 'true');
      refreshButton.setAttribute('aria-disabled', 'true');
      try {
        const fresh = await this.fetchPredictions(
          ctx.stop.stopId,
          this.openPopupRouteId ?? undefined,
          pending.signal,
          ctx.board.watched
        );
        if (pending.signal.aborted || document.hidden || recheck || !present()) return;
        const retryFocused = document.activeElement === retry;
        ctx.unavailable = fresh?.state !== 'ready' || !navigator.onLine;
        ctx.warming = navigator.onLine && fresh?.state === 'warming';
        if (!ctx.unavailable && fresh) ctx.board.refresh(fresh.rows, fresh.fetchedAt, fresh.watch, fresh.clockOffsetMs);
        ctx.board.setActive(!ctx.unavailable && !document.hidden);
        updateNotice();
        if (retryFocused && !ctx.unavailable)
          popup
            .querySelector<HTMLElement>(
              '.map-popup__arrival, .map-popup__directions-btn'
            )
            ?.focus();
      } finally {
        if (request === pending) {
          request = undefined;
          retry.removeAttribute('aria-disabled');
          refreshButton.removeAttribute('aria-disabled');
          if (recheck) {
            recheck = false;
            void refresh();
          }
        }
      }
    };
    retry.disabled = false;
    retry.removeAttribute('aria-disabled');
    refreshButton.addEventListener('click', refresh, { signal: events.signal });
    retry.addEventListener('click', refresh, { signal: events.signal });
    window.addEventListener('online', refresh, { signal: events.signal });
    document.addEventListener('scottygo:service-change', () => {
      if (!ctx.board.watched || document.hidden) return;
      if (request) recheck = true;
      else void refresh();
    }, { signal: events.signal });
    window.addEventListener(
      'offline',
      () => {
        invalidate();
        retry.removeAttribute('aria-disabled');
        refreshButton.removeAttribute('aria-disabled');
        ctx.warming = false;
        ctx.unavailable = true;
        updateNotice();
      },
      { signal: events.signal }
    );
    const suspend = () => {
      suspended = true;
      invalidate();
      ctx.board.setActive(false);
    };
    const resume = () => {
      if (document.hidden) return;
      suspended = false;
      void refresh();
    };
    window.addEventListener('pagehide', suspend, { signal: events.signal });
    window.addEventListener('pageshow', event => {
      if (event.persisted) resume();
    }, { signal: events.signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) suspend();
      else resume();
    }, {
      signal: events.signal
    });
    this.predictionPollInterval = window.setInterval(refresh, 30_000);
    if (refreshNow) void refresh();
  }

  private bindMinimizeButton(popup: Element, ctx: StopPopupContext): void {
    const minBtn = popup.querySelector('.map-popup__minimize');
    if (!minBtn) return;
    const routeColor = this.getRouteColor(
      this.stateManager.getState().selectedRouteId ?? ''
    );
    const onRestore = () => this.rebindStopPopupEvents(ctx);
    minBtn.addEventListener('click', () => {
      this.minimisedStop = ctx.stop;
      if (!ctx.board.watched) this.stopPolling();
      minimizePopup(
        'stop',
        ctx.stop.stopName,
        onRestore,
        undefined,
        routeColor
      );
      const tab = document.querySelector<HTMLElement>('.map-popup-tab[data-type="stop"]');
      if (tab && ctx.board.watched) ctx.board.dock(tab);
    });
    registerActivePopup(
      'stop',
      ctx.stop.stopName,
      onRestore,
      undefined,
      routeColor
    );

    const closeBtn = popup.querySelector('.map-popup__close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        this.stopPolling();
        this.routeRenderer.setSelectedStop?.(null);
        dismissPopup('stop');
      });
    }
  }

  private rebindStopPopupEvents(ctx: StopPopupContext): void {
    const { stop } = ctx;
    const popup = document.getElementById(MAP_POPUP_ID);
    if (!popup) return;
    this.minimisedStop = null;
    this.onSelection(stop);
    this.routeRenderer.setSelectedStop?.(stop, (selected) => {
      void this.handleStopClick(selected);
    });

    ctx.board.setActive(false);
    this.bindStopCard(popup, ctx, true);
  }

  // -------------------------------------------------------------------------
  // Private — directions bus-route rendering
  // -------------------------------------------------------------------------

  private async renderSelectedBusRoutes(
    predictions: IPrediction[]
  ): Promise<void> {
    const target = this.directionsController.targetStop;
    const session = this.directionsController.sessionVersion;
    const isCurrent = () =>
      this.directionsController.isActive &&
      this.directionsController.targetStop === target &&
      this.directionsController.sessionVersion === session;
    if (!isCurrent()) return;
    const routeIds = [...new Set(predictions.map((p) => p.routeId))];
    const state = this.stateManager.getState();

    for (const routeId of routeIds) {
      const geometry = await transitApiService.getPatterns(routeId);
      if (!isCurrent()) return;
      if (geometry) {
        const route = state.availableRoutes.find((r) => r.id === routeId);
        const color = route?.color || this.getRouteColor(routeId);
        this.routeRenderer.renderRouteGeometry(routeId, geometry, color, route?.name);
      }

      for (const direction of ['INBOUND', 'OUTBOUND']) {
        const stops = await transitApiService.getStops(routeId, direction);
        if (!isCurrent()) return;
        if (stops && stops.length > 0) {
          this.routeRenderer.renderStopMarkers(
            routeId,
            stops,
            direction,
            () => {} // No-op click handler while in directions mode
          );
        }
      }
    }

    const routeColors = new Map<string, string>();
    for (const routeId of routeIds) {
      routeColors.set(routeId, this.getRouteColor(routeId));
    }
    this.vehicleTracker.startMultiRoutePolling(routeIds, routeColors);
  }
}
