import { haversineMeters } from '../../../common/geo';
import type { ILatLng } from '../../../common/map.interface';
import type { StopWalk } from './walk-margin';

const GPS_MAX_AGE_MS = 120_000;
const WALK_MINUTES_PER_KM = 15;

type Start = { source: StopWalk['source']; position: ILatLng };

/** No GPS coordinates are stored here. Only a real fix or an explicit start can anchor the comparison. */
export class StopWalkSource {
  private fixAt = -Infinity;
  private validFrom = -Infinity;
  private requested = -Infinity;

  constructor(
    private readonly getStart: () => Start | null,
    private readonly refreshWatch: () => void
  ) {}

  recordFix(timestamp: number): void {
    this.fixAt = Number.isFinite(timestamp) ? timestamp : -Infinity;
  }

  suspend(): void {
    this.validFrom = Date.now();
    this.fixAt = -Infinity;
  }

  estimate(lat: number, lng: number): StopWalk | null {
    const start = this.getStart();
    if (!start) return null;
    const now = Date.now();
    if (
      start.source === 'gps' &&
      (this.fixAt < this.validFrom ||
        this.fixAt > now + 5_000 ||
        now - this.fixAt > GPS_MAX_AGE_MS)
    ) {
      // A stationary phone can stop emitting changes. Ask the existing watch for
      // a new sample only while comparing an open stop, with bounded retries.
      if (!document.hidden && now - this.requested >= GPS_MAX_AGE_MS) {
        this.requested = now;
        this.refreshWatch();
      }
      return null;
    }
    const meters = haversineMeters(start.position, { lat, lng });
    if (!Number.isFinite(meters)) return null;
    return {
      minutes: Math.ceil((meters * WALK_MINUTES_PER_KM) / 1000),
      source: start.source
    };
  }
}
