import type { IMapState } from './map-state';
import { getToken, isSameSession } from '../services/session';

interface NavigationDependencies {
  getState(): Readonly<IMapState>;
  updateFilters(filters: Partial<IMapState>): void;
  resetFilters(): void;
  writeURL(mode: 'replace' | 'push'): void;
  synchronizeControls(): void;
  invalidateRendering(): void;
  directionsActive(): boolean;
  directionsSession(): number;
  render(isCurrent: () => boolean): Promise<boolean>;
  showRouteInfo(routeId: string, isCurrent: () => boolean): Promise<void>;
  onError(): void;
}

/** Owns navigation intent across asynchronous rendering and browser history. */
export class MapNavigationCoordinator {
  private revision = 0;
  private ready = false;
  private disposed = false;
  private cancelPending: (() => void) | null = null;

  constructor(private readonly dependencies: NavigationDependencies) {}

  /** The controls show the address already, and a rider may be using them. */
  async start(): Promise<void> {
    this.ready = true;
    await this.refresh();
  }

  async commit(
    filters: Partial<IMapState>,
    showRouteInfo = false
  ): Promise<void> {
    this.dependencies.updateFilters(filters);
    this.dependencies.writeURL('push');
    await this.restore(showRouteInfo);
  }

  async clear(): Promise<void> {
    this.dependencies.resetFilters();
    this.dependencies.writeURL('push');
    await this.restore();
  }

  /** Shows the committed filters; drafts in the controls give way to them. */
  async restore(showRouteInfo = false): Promise<void> {
    this.dependencies.synchronizeControls();
    await this.refresh(showRouteInfo);
  }

  /** Redraws the map alone, so it never erases what a rider is typing. */
  async refresh(showRouteInfo = false): Promise<void> {
    const revision = ++this.revision;
    this.cancelPending?.();
    this.dependencies.invalidateRendering();
    if (!this.ready || this.disposed || this.dependencies.directionsActive())
      return;
    const requestedRoute = this.dependencies.getState().selectedRouteId;
    const session = this.dependencies.directionsSession();
    const token = getToken();
    const isCurrent = () =>
      !this.disposed &&
      revision === this.revision &&
      session === this.dependencies.directionsSession() &&
      !this.dependencies.directionsActive() &&
      isSameSession(token);
    let finish!: () => void;
    const canceled = new Promise<boolean>((resolve) => {
      finish = () => resolve(false);
    });
    this.cancelPending = finish;
    const deadline = window.setTimeout(() => {
      if (!isCurrent()) {
        finish();
        return;
      }
      this.cancel();
      this.dependencies.onError();
    }, 30000);
    try {
      const restored = await Promise.race([
        this.dependencies.render(isCurrent),
        canceled
      ]);
      if (!isCurrent()) return;
      // Loading route metadata can clear a route from a disabled system.
      // Otherwise a rider may already be typing the next search.
      const route = this.dependencies.getState().selectedRouteId;
      if (route !== requestedRoute) this.dependencies.synchronizeControls();
      this.dependencies.writeURL('replace');
      if (!restored) {
        this.dependencies.onError();
        return;
      }
      if (showRouteInfo && route)
        await Promise.race([
          this.dependencies.showRouteInfo(route, isCurrent),
          canceled
        ]);
    } catch {
      if (isCurrent()) this.dependencies.onError();
    } finally {
      window.clearTimeout(deadline);
      if (this.cancelPending === finish) this.cancelPending = null;
    }
  }

  stop(): void {
    this.disposed = true;
    this.cancel();
  }

  cancel(): void {
    this.revision++;
    this.cancelPending?.();
    this.cancelPending = null;
    this.dependencies.invalidateRendering();
  }

  resume({ keepSelection = false } = {}): void {
    this.disposed = false;
    if (!keepSelection) void this.restore();
  }
}
