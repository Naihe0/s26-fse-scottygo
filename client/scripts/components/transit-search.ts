import { mapIcon } from '../utils/map-icon';
import { syncFeedbackVisibility } from '../utils/feedback-visibility';
import { createRouteBadge } from '../utils/route-badge';
/** Search routes and stops through GET /search without interrupting map navigation. */
import { MapStateManager } from '../state/map-state';
import type { IRoute, IStop } from '../../../common/transit.interface';
import { escapeHtml } from '../utils/html';
import { authHeaders } from '../services/session';
import { haversineMeters } from '../../../common/geo';
import { approximate, findNearestStops } from '../utils/nearest-stops';
import { getRiderShortcuts, type SavedStop } from '../utils/rider-shortcuts';
import { getStartingPoint, type StartingPoint } from '../utils/starting-point';
import {
  stopDirectionLabel,
  stopDistanceLabel,
  stopNumberLabel
} from '../utils/stop-label';

const SEARCH_DELAY_MS = 220;
const SEARCH_TIMEOUT_MS = 10000;
const MAX_SAVED = 3;
const MAX_SUGGESTIONS = 5;
const NEARBY_RADIUS_METERS = 1000;

type StopItem = Pick<IStop, 'stopId' | 'stopName' | 'lat' | 'lon'> &
  Partial<Pick<IStop, 'routes' | 'destinations'>>;

/** A titled set of options; nothing when it has none. */
function resultGroup(type: string, label: string, items: string[]): string {
  return items.length
    ? `<div role="group" data-type="${type}" aria-label="${label}"><div class="search-group-title" aria-hidden="true">${label}<span>${items.length}</span></div>${items.join('')}</div>`
    : '';
}

function highlightMatch(label: string, query: string): string {
  const start = label.toLowerCase().indexOf(query.toLowerCase());
  if (!query || start < 0) return escapeHtml(label);
  return (
    escapeHtml(label.slice(0, start)) +
    '<mark>' +
    escapeHtml(label.slice(start, start + query.length)) +
    '</mark>' +
    escapeHtml(label.slice(start + query.length))
  );
}

export class TransitSearch extends HTMLElement {
  private routes: IRoute[] = [];
  private unsubscribe: (() => void) | null = null;
  private searchInput: HTMLInputElement | null = null;
  private clearBtn: HTMLButtonElement | null = null;
  private dropdown: HTMLElement | null = null;
  private results: HTMLElement | null = null;
  private feedback: HTMLElement | null = null;
  private announcement: HTMLElement | null = null;
  private requestVersion = 0;
  private searchTimer: number | null = null;
  private requestTimer: number | null = null;
  private request: AbortController | null = null;
  private activeIndex = -1;
  private preferredType = 'All';
  private composing = false;
  private suggesting = false;
  private suggestedFrom = '';
  private readonly handleOutsideClick = (event: MouseEvent): void => {
    if (!event.composedPath().includes(this)) this.hideDropdown();
  };
  private readonly handleFocusOut = (event: FocusEvent): void => {
    // A pointer press on a non-focusable result can briefly have no next focus.
    // Its click owns selection; outside clicks are handled separately.
    if (
      event.relatedTarget instanceof Node &&
      !this.contains(event.relatedTarget)
    ) {
      this.hideDropdown();
    }
  };

  connectedCallback(): void {
    this.composing = false;
    this.innerHTML = this.buildTemplate();
    this.searchInput = this.querySelector('#transit-search-input');
    this.clearBtn = this.querySelector('#search-clear-btn');
    this.dropdown = this.querySelector('#search-dropdown');
    this.results = this.querySelector('#search-results');
    this.feedback = this.querySelector('.search-feedback');
    this.announcement = this.querySelector('.search-announcement');
    this.attachSearchEvents();
    this.addEventListener('focusout', this.handleFocusOut);
    this.subscribeToState();
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.cancelSearch();
    syncFeedbackVisibility();
    document.removeEventListener('click', this.handleOutsideClick);
    this.removeEventListener('focusout', this.handleFocusOut);
  }

  private handleInput(): void {
    const query = this.searchInput?.value.trim() ?? '';
    this.clearBtn?.classList.toggle('is-visible', !!query);
    if (this.composing) return;
    this.dispatchEvent(
      new CustomEvent('search', { detail: { query }, bubbles: true })
    );
    if (!query) {
      this.preferredType = 'All';
      this.hideDropdown();
      if (this.searchInput === document.activeElement) this.suggest();
      return;
    }
    this.scheduleSearch(query);
  }

  /** Invalidate immediately so neither old results nor pending requests can win. */
  private cancelSearch(): void {
    this.requestVersion++;
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    if (this.requestTimer !== null) window.clearTimeout(this.requestTimer);
    this.searchTimer = null;
    this.requestTimer = null;
    this.request?.abort();
    this.request = null;
  }

  private scheduleSearch(query: string, delay = SEARCH_DELAY_MS): void {
    this.cancelSearch();
    const version = this.requestVersion;
    this.showFeedback('Searching…');
    this.dropdown?.setAttribute('aria-busy', 'true');
    if (delay === 0) {
      void this.renderResults(query, version);
    } else {
      this.searchTimer = window.setTimeout(() => {
        this.searchTimer = null;
        void this.renderResults(query, version);
      }, delay);
    }
  }

  private async renderResults(query: string, version: number): Promise<void> {
    if (!this.isConnected || version !== this.requestVersion) return;
    const request = new AbortController();
    this.request = request;
    const isCurrent = () => this.isConnected && version === this.requestVersion;
    this.requestTimer = window.setTimeout(() => {
      if (!isCurrent()) return;
      this.cancelSearch();
      this.showSearchError();
    }, SEARCH_TIMEOUT_MS);

    try {
      const { lat, lng } = approximate(getStartingPoint().position);
      const res = await fetch(
        `/search?q=${encodeURIComponent(query)}&lat=${lat}&lon=${lng}`,
        { headers: authHeaders(), signal: request.signal }
      );
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = (await res.json()) as {
        payload?: { routes: IRoute[]; stops: IStop[] };
      };
      if (!isCurrent()) return;
      this.renderMatches(
        data.payload?.routes ?? [],
        data.payload?.stops ?? [],
        query
      );
    } catch {
      if (isCurrent()) this.showSearchError();
    } finally {
      if (isCurrent()) {
        if (this.requestTimer !== null) window.clearTimeout(this.requestTimer);
        this.requestTimer = null;
        this.request = null;
        this.dropdown?.setAttribute('aria-busy', 'false');
      }
    }
  }

  private showSearchError(): void {
    this.showFeedback(
      'Search couldn’t load.',
      'Check your connection and try again.'
    );
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'search-retry-btn';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => {
      const query = this.searchInput?.value.trim() ?? '';
      // Returning focus starts the request through the normal focus handler.
      if (query && document.activeElement !== this.searchInput) {
        this.searchInput?.focus();
      } else if (query) {
        this.scheduleSearch(query, 0);
      }
    });
    this.feedback?.append(retry);
  }

  private showFeedback(message: string, hint = ''): void {
    this.resetActiveOption();
    this.suggesting = false;
    this.querySelector<HTMLElement>('.search-type-filter')!.hidden = true;
    if (this.results) {
      this.results.replaceChildren();
      this.results.hidden = true;
    }
    if (this.announcement) this.announcement.textContent = '';
    if (this.feedback) {
      this.feedback.hidden = false;
      this.feedback.innerHTML = `<p role="status">${escapeHtml(message)}</p>${
        hint ? `<p class="search-feedback-hint">${escapeHtml(hint)}</p>` : ''
      }`;
    }
    this.dropdown?.setAttribute('aria-busy', 'false');
    this.showDropdown();
  }

  private renderMatches(routes: IRoute[], stops: IStop[], query: string): void {
    if (!this.results) return;
    if (!routes.length && !stops.length) {
      this.showFeedback(
        `No matches for “${query}”`,
        'Try a route number or stop name.'
      );
      return;
    }
    this.resetActiveOption();
    if (this.feedback) {
      this.feedback.hidden = true;
      this.feedback.replaceChildren();
    }
    const exactId = (id: string) => id.toLowerCase() === query.toLowerCase();
    const byIdMatch = (a: string, b: string) =>
      Number(exactId(b)) - Number(exactId(a));
    const start = getStartingPoint();
    const routeGroup = resultGroup(
      'Routes',
      'Routes',
      [...routes]
        .sort((a, b) => byIdMatch(a.id, b.id))
        .map((r, i) => this.buildRouteItemHTML(r, i, query))
    );
    const stopGroup = resultGroup(
      'Stops',
      'Stops',
      [...stops]
        .sort((a, b) => byIdMatch(a.stopId, b.stopId))
        .map((s, i) =>
          this.buildStopItemHTML(s, routes.length + i, query, start)
        )
    );
    this.results.innerHTML =
      stops.some((s) => exactId(s.stopId)) && !routes.some((r) => exactId(r.id))
        ? stopGroup + routeGroup
        : routeGroup + stopGroup;
    this.results.hidden = false;
    this.suggesting = false;
    this.querySelector<HTMLElement>('.search-type-filter')!.hidden = !(
      routes.length && stops.length
    );
    this.filterResults(
      routes.length && stops.length ? this.preferredType : 'All'
    );
    this.attachResultListeners(stops);
    this.showDropdown();
  }

  /** An empty search starts from the rider's own stops, or the nearest ones. */
  private suggest(): void {
    const start = getStartingPoint();
    if (this.suggesting && this.suggestedFrom === start.label) return;
    this.suggestedFrom = start.label;
    this.cancelSearch();
    const { stops, recent } = getRiderShortcuts();
    const distance = (stop: SavedStop) =>
      haversineMeters(start.position, { lat: stop.lat, lng: stop.lon });
    const saved = [...stops]
      .sort((a, b) => distance(a) - distance(b))
      .slice(0, MAX_SAVED);
    const savedIds = new Set(stops.map((stop) => stop.stopId));
    const others = recent
      .filter((item) => item.kind === 'route' || !savedIds.has(item.stop.stopId))
      .slice(0, MAX_SUGGESTIONS - saved.length);
    // Option 0 is the starting point.
    let index = 1;
    const groups =
      resultGroup(
        'Saved',
        'Saved stops',
        saved.map(({ nickname, ...stop }) =>
          this.buildStopItemHTML(stop, index++, '', start, nickname)
        )
      ) +
      resultGroup(
        'Recent',
        'Recent',
        others.map((item) =>
          item.kind === 'stop'
            ? this.buildStopItemHTML(item.stop, index++, '', start)
            : this.buildRouteItemHTML(
                this.routes.find(({ id }) => id === item.routeId) ?? {
                  id: item.routeId,
                  name: item.label
                },
                index++,
                ''
              )
        )
      );
    // Nearby stops stay in place until those around a new start replace them.
    if (groups || !this.suggesting) this.renderSuggestions(start, groups);
    if (!groups) void this.suggestNearby(start);
  }

  private async suggestNearby(start: StartingPoint): Promise<void> {
    const version = this.requestVersion;
    const request = new AbortController();
    this.request = request;
    const { prt, cmu } = MapStateManager.getInstance().getState().selectedSystems;
    const nearest = await findNearestStops(
      start.position,
      NEARBY_RADIUS_METERS,
      prt && cmu ? undefined : cmu ? 'CMU' : 'PRT',
      request.signal
    );
    if (!this.isConnected || version !== this.requestVersion) return;
    this.request = null;
    const stops = nearest?.slice(0, MAX_SUGGESTIONS) ?? [];
    this.renderSuggestions(
      start,
      resultGroup(
        'Nearby',
        'Nearby stops',
        stops.map((stop, i) => this.buildStopItemHTML(stop, i + 1, '', start))
      ),
      stops
    );
  }

  private renderSuggestions(
    start: StartingPoint,
    groups: string,
    stops: IStop[] = []
  ): void {
    if (!this.results) return;
    this.resetActiveOption();
    if (this.feedback) this.feedback.hidden = true;
    this.results.innerHTML = `<div role="group" data-type="Start" aria-label="Starting point"><div id="search-option-0" class="search-result-item search-start" data-start role="option" aria-selected="false">
      ${mapIcon('my_location', 'search-result-icon')}
      <span class="search-result-content"><span class="search-result-meta">Starting point</span> <span class="search-result-name">${escapeHtml(start.label)}</span></span>
      <span class="search-start__change">Change</span>
    </div></div>${groups}`;
    this.results.hidden = false;
    this.suggesting = true;
    this.querySelector<HTMLElement>('.search-type-filter')!.hidden = true;
    if (this.announcement)
      this.announcement.textContent = `${this.getOptions().length} suggestions. Use the arrow keys to choose.`;
    this.attachResultListeners(stops);
    this.showDropdown();
  }

  private filterResults(type: string): void {
    this.resetActiveOption();
    this.results
      ?.querySelectorAll<HTMLElement>('[data-type]')
      .forEach((group) => {
        group.hidden = type !== 'All' && type !== group.dataset.type;
      });
    this.querySelectorAll<HTMLButtonElement>('[data-search-type]').forEach(
      (button) =>
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.searchType === type)
        )
    );
    const count = this.getOptions().length;
    if (this.announcement)
      this.announcement.textContent = `${count} ${count === 1 ? 'result' : 'results'}. Use the arrow keys to choose.`;
  }

  private buildRouteItemHTML(
    route: Pick<IRoute, 'id' | 'name'> & Partial<IRoute>,
    index: number,
    query: string
  ): string {
    const label =
      route.id === route.name ? route.id : `${route.id} · ${route.name}`;
    const system =
      route.system === 'CMU'
        ? 'CMU Shuttle'
        : route.system === 'PRT'
          ? 'PRT'
          : '';
    return `<div id="search-option-${index}" class="search-result-item search-result-route" data-route-id="${escapeHtml(route.id)}" role="option" aria-selected="false">
      ${mapIcon('directions_bus', 'search-result-icon')}
      <span class="search-result-content"><span class="search-result-name">${highlightMatch(label, query)}</span>${system ? `<span class="search-result-meta">${system}</span>` : ''}</span>
      ${mapIcon('chevron_right', 'search-result-arrow')}
    </div>`;
  }

  private buildStopItemHTML(
    stop: StopItem,
    index: number,
    query: string,
    start: StartingPoint,
    nickname = ''
  ): string {
    const meters = haversineMeters(start.position, {
      lat: stop.lat,
      lng: stop.lon
    });
    // Without a location, distances from the default area would mislead.
    const distance =
      start.source !== 'campus' && Number.isFinite(meters)
        ? ` · ${stopDistanceLabel(meters, start.source === 'planned')}`
        : '';
    const direction = stopDirectionLabel(stop.destinations);
    const badges = (query ? (stop.routes ?? []) : [])
      .map((routeId) => createRouteBadge(routeId, this.routes).outerHTML)
      .join('');
    return `<div id="search-option-${index}" class="search-result-item search-result-stop" data-stop-id="${escapeHtml(stop.stopId)}" role="option" aria-selected="false">
      ${mapIcon('place', 'search-result-icon')}
      <span class="search-result-content"><span class="search-result-name">${highlightMatch(nickname || stop.stopName, query)}</span> ${direction ? `<span class="search-result-direction">${escapeHtml(direction)}</span> ` : ''}<span class="search-result-meta">${highlightMatch(stopNumberLabel(stop.stopId), query)}${distance}</span>${badges ? ` <span class="search-result-badges">${badges}</span>` : ''}</span>
      ${mapIcon('chevron_right', 'search-result-arrow')}
    </div>`;
  }

  private attachResultListeners(stops: IStop[]): void {
    const stopById = new Map(stops.map((stop) => [stop.stopId, stop]));
    this.results
      ?.querySelectorAll<HTMLElement>('[role="option"]')
      .forEach((option) => {
        option.addEventListener('click', (event) => {
          const routeId = option.dataset.routeId;
          const stopId = option.dataset.stopId;
          // Pointer selections release the onscreen keyboard. Keyboard activation
          // keeps the combobox focused without firing another search.
          if (event.detail > 0) this.searchInput?.blur();
          this.hideDropdown();
          if (option.dataset.start !== undefined) {
            this.dispatchEvent(
              new CustomEvent('chooseStartingPoint', { bubbles: true })
            );
          } else if (routeId) {
            this.dispatchEvent(
              new CustomEvent('searchSelectRoute', {
                detail: { routeId },
                bubbles: true
              })
            );
          } else if (stopId) {
            this.dispatchEvent(
              new CustomEvent('searchSelectStop', {
                detail: { stopId, stop: stopById.get(stopId) },
                bubbles: true
              })
            );
          }
        });
      });
  }

  private getOptions(): HTMLElement[] {
    return Array.from(
      this.results?.querySelectorAll<HTMLElement>(
        '[role="group"]:not([hidden]) [role="option"]'
      ) ?? []
    );
  }

  private resetActiveOption(): void {
    this.activeIndex = -1;
    this.searchInput?.removeAttribute('aria-activedescendant');
    this.getOptions().forEach((option) =>
      option.setAttribute('aria-selected', 'false')
    );
  }

  private moveActiveOption(direction: number): void {
    const options = this.getOptions();
    if (!options.length) return;
    this.activeIndex =
      this.activeIndex < 0
        ? direction > 0
          ? 0
          : options.length - 1
        : (this.activeIndex + direction + options.length) % options.length;
    options.forEach((option, index) =>
      option.setAttribute('aria-selected', String(index === this.activeIndex))
    );
    const active = options[this.activeIndex];
    this.searchInput?.setAttribute('aria-activedescendant', active.id);
    active.scrollIntoView?.({ block: 'nearest' });
  }

  private clearSearch(): void {
    this.setSelection(null);
    this.dispatchEvent(
      new CustomEvent('search', { detail: { query: '' }, bubbles: true })
    );
    if (this.searchInput === document.activeElement) this.suggest();
    else this.searchInput?.focus();
  }

  /** Synchronize navigation without emitting another search or moving focus. */
  setSelection(routeId: string | null): void {
    this.preferredType = 'All';
    if (this.searchInput) this.searchInput.value = routeId ?? '';
    this.clearBtn?.classList.toggle('is-visible', !!routeId);
    this.hideDropdown();
    this.results?.replaceChildren();
  }

  private buildTemplate(): string {
    return `<div class="search-bar">
      <div class="search-wrapper">
        <div class="search-box">
          ${mapIcon('search', 'search-icon')}
          <input type="text" id="transit-search-input" placeholder="Search routes or stops" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="Search routes or stops" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="search-results" />
          <button type="button" class="search-clear-btn" id="search-clear-btn" aria-label="Clear search">${mapIcon('close')}</button>
        </div>
        <div class="search-dropdown" id="search-dropdown" hidden>
          <div class="search-type-filter" role="group" aria-label="Filter search results" hidden>
            ${['All', 'Routes', 'Stops'].map((type) => `<button type="button" data-search-type="${type}" aria-controls="search-results" aria-pressed="${type === 'All'}">${type}</button>`).join('')}
          </div>
          <div class="search-feedback" hidden></div>
          <div id="search-results" role="listbox" aria-label="Routes and stops" hidden></div>
          <p class="search-announcement" aria-live="polite" aria-atomic="true"></p>
        </div>
      </div>
    </div>`;
  }

  private attachSearchEvents(): void {
    this.searchInput?.addEventListener('click', () => {
      if (!this.searchInput?.value.trim()) this.suggest();
    });
    this.searchInput?.addEventListener('input', () => this.handleInput());
    this.searchInput?.addEventListener('compositionstart', () => {
      this.composing = true;
      this.hideDropdown();
    });
    this.searchInput?.addEventListener('compositionend', () => {
      this.composing = false;
      this.handleInput();
    });
    this.searchInput?.addEventListener('keydown', (event) => {
      if (this.composing || event.isComposing) return;
      if (
        event.key === 'Escape' ||
        (event.key === 'Tab' &&
          !this.feedback?.querySelector('.search-retry-btn') &&
          this.querySelector<HTMLElement>('.search-type-filter')?.hidden)
      ) {
        this.hideDropdown();
        return;
      }
      const query = this.searchInput?.value.trim() ?? '';
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!this.dropdown?.hidden)
          this.moveActiveOption(event.key === 'ArrowDown' ? 1 : -1);
        else if (query) this.scheduleSearch(query, 0);
        else this.suggest();
      } else if (event.key === 'Enter' && query) {
        event.preventDefault();
        const option =
          !this.dropdown?.hidden &&
          this.getOptions()[Math.max(0, this.activeIndex)];
        if (option) option.click();
        else this.scheduleSearch(query, 0);
      } else if (event.key === 'Enter' && this.activeIndex >= 0) {
        // A suggestion is only opened once the rider moves to it.
        event.preventDefault();
        this.getOptions()[this.activeIndex]?.click();
      }
    });
    this.searchInput?.addEventListener('focus', () => {
      const query = this.searchInput?.value.trim() ?? '';
      if (!this.dropdown?.hidden && this.getOptions().length) return;
      if (query) this.scheduleSearch(query, 0);
      else this.suggest();
    });
    this.querySelectorAll<HTMLButtonElement>('[data-search-type]').forEach(
      (button) => {
        button.addEventListener('click', () => {
          this.preferredType = button.dataset.searchType!;
          this.filterResults(this.preferredType);
        });
        button.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') {
            this.searchInput?.focus();
            this.hideDropdown();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            this.searchInput?.focus();
            this.moveActiveOption(event.key === 'ArrowDown' ? 1 : -1);
          }
        });
      }
    );
    this.clearBtn?.addEventListener('click', () => this.clearSearch());
    document.addEventListener('click', this.handleOutsideClick);
  }

  private subscribeToState(): void {
    const stateManager = MapStateManager.getInstance();
    this.unsubscribe = stateManager.subscribe((state) => {
      this.routes = state.availableRoutes;
      // GPS can answer while the rider reads the suggestions.
      if (this.suggesting) this.suggest();
    });
    this.routes = stateManager.getState().availableRoutes;
  }

  private showDropdown(): void {
    if (this.dropdown?.hidden) {
      this.dropdown.hidden = false;
      syncFeedbackVisibility();
    }
    this.searchInput?.setAttribute('aria-expanded', 'true');
  }

  private hideDropdown(): void {
    this.cancelSearch();
    this.resetActiveOption();
    this.suggesting = false;
    if (this.dropdown && !this.dropdown.hidden) {
      this.dropdown.hidden = true;
      this.dropdown.setAttribute('aria-busy', 'false');
      syncFeedbackVisibility();
    }
    this.searchInput?.setAttribute('aria-expanded', 'false');
  }
}

customElements.define('transit-search', TransitSearch);
