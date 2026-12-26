export const TEST_DELAY_SECONDS = 15;
export type RideSettings = {
  stopId: string;
  occurrenceId: string;
  walkMinutes: number | null;
  bufferMinutes: 2 | 5;
};

export interface RideConfig {
  vapidKey: string;
  native: boolean;
  testDelaySeconds: number;
}

export interface RideStatus {
  watch?: RideSettings & {
    routeId: string;
    eta: number;
    expiresAt: number;
    state: 'listed' | 'cancelled' | 'unavailable' | 'missing';
    lastChecked: number;
    delivery?: 'retrying' | 'failed' | 'accepted';
  };
  test?: {
    state: 'queued' | 'accepted' | 'failed';
    dueAt: number;
    expiresAt: number;
  };
}

export interface RideNotice {
  kind: 'ride-change' | 'ride-test';
  stopId?: string;
  title: string;
  body: string;
  /** After this instant, replace a stored Web Push suggestion with a live check. */
  adviceUntil?: number;
}
