// Keeps the stop a rider chose in the part of the map its card leaves free.
// The card grows when arrivals load, so one look at the start is not enough.

import type { ILatLng, IMapProvider } from '../../../common/map.interface';
import { revealPoint } from './map-focus';

const STOP_CARD = '#map-popup .stop-arrival-board';

export class PlaceInView {
  private position: ILatLng | null = null;
  private zoom: number | null = null;

  constructor(private readonly map: IMapProvider) {
    map.onUserPan?.(() => this.forget());
    document.addEventListener('mapCardChanged', this.reveal);
  }

  /** Show this stop above its card as soon as the card opens. */
  keep(position: ILatLng): void {
    this.position = position;
    this.zoom = null;
  }

  /** The rider or another choice decides what the map shows from here. */
  forget(): void {
    this.position = null;
  }

  private readonly reveal = (): void => {
    if (!this.position || !document.querySelector(STOP_CARD)) return;
    const zoom = this.map.getZoom();
    this.zoom ??= zoom;
    // Zooming is also a rider's own view; later arrivals must not undo it.
    if (zoom !== this.zoom) this.forget();
    else revealPoint(this.map, this.position);
  };
}
