// Where walking estimates and nearby lists start from.

import type { ILatLng } from '../../../common/map.interface';
import { MapStateManager } from '../state/map-state';
import { CAMPUS_CENTER } from './campus';

export interface StartingPoint {
  position: ILatLng;
  label: string;
  source: 'planned' | 'gps' | 'campus';
}

/** Completes "Nearest to …" without ever calling the campus "you". */
export function startingPlaceName({ source, label }: StartingPoint): string {
  if (source === 'gps') return 'you';
  return source === 'campus' ? 'CMU Campus' : label;
}

/** A place the rider chose, then GPS, then the campus this app is for. */
export function getStartingPoint(): StartingPoint {
  const manager = MapStateManager.getInstance();
  const chosen = manager.hasCustomPlannedLocation();
  const state = manager.getState();
  if (chosen && state.plannedLocation)
    return {
      position: state.plannedLocation,
      label: state.plannedLocationLabel || 'Chosen starting point',
      source: 'planned'
    };
  if (state.gpsPermissionGranted && state.currentLocation)
    return {
      position: state.currentLocation,
      label: 'Your location',
      source: 'gps'
    };
  return {
    position: CAMPUS_CENTER,
    label: 'CMU Campus · default area',
    source: 'campus'
  };
}
