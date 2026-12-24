/** Browser-only double for the commercial Maps SDK. App controllers and DOM run unmodified. */
export function installMapFixture() {
  const point = ({ lat, lng }) => ({ lat: () => lat, lng: () => lng });
  class Events {
    constructor() {
      this.events = {};
    }
    addListener(type, handler) {
      (this.events[type] ??= []).push(handler);
      return {
        remove: () => {
          this.events[type] = this.events[type].filter((f) => f !== handler);
        }
      };
    }
    emit(type, payload) {
      for (const fn of this.events[type] ?? []) fn(payload);
    }
  }
  class MapFixture extends Events {
    addListener(type, handler) {
      // There are no tiles to wait for: report the first render right away.
      if (type === 'tilesloaded') setTimeout(handler, 50);
      return super.addListener(type, handler);
    }
    constructor(element, { center, zoom }) {
      super();
      this.center = center;
      this.zoom = zoom;
      this.element = element;
      element.dataset.zoom = String(zoom);
      element.dataset.mapCenter = JSON.stringify(center);
      element.dataset.ready = 'true';
      element.addEventListener('click', () =>
        this.emit('click', { latLng: point({ lat: 40.443, lng: -79.944 }) })
      );
    }
    setZoom(zoom) {
      this.zoom = zoom;
      this.element.dataset.zoom = String(zoom);
      this.emit('zoom_changed');
    }
    getZoom() {
      return this.zoom;
    }
    setCenter(center) {
      this.center = center;
      this.element.dataset.mapCenter = JSON.stringify(center);
    }
    panTo(center) {
      this.setCenter(center);
    }
    getCenter() {
      return point(this.center);
    }
    fitBounds() {}
    setMapTypeId(type) { this.element.dataset.mapType = type; }
    setOptions(options) { this.options = {...this.options, ...options}; }
  }
  class Overlay extends Events {
    constructor(options = {}) {
      super();
      this.position = options.position;
      if (options.title?.startsWith('Bus ') && options.map?.element) {
        options.map.element.dataset.lastBusMarker = options.title;
      }
    }
    getPosition() {
      return this.position && point(this.position);
    }
    setPosition(position) {
      this.position = position;
    }
    setVisible() {}
    setMap() {}
    setIcon() {}
    setTitle() {}
    setOptions() {}
  }
  class Autocomplete extends Events {
    constructor(input) {
      super();
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && input.value) this.emit('place_changed');
      });
    }
    bindTo() {}
    getPlace() {
      return {
        name: 'Campus Library',
        geometry: { location: point({ lat: 40.444, lng: -79.943 }) }
      };
    }
  }
  window.google = {
    maps: {
      Map: MapFixture,
      Marker: Overlay,
      Polyline: Overlay,
      TransitLayer: Overlay,
      TrafficLayer: Overlay,
      BicyclingLayer: Overlay,
      ControlPosition: {},
      MapTypeId: {ROADMAP:'roadmap', SATELLITE:'satellite', HYBRID:'hybrid'},
      Size: class {},
      Point: class {},
      LatLngBounds: class {},
      places: { Autocomplete },
      event: {
        addListener: (object, type, fn) => object.addListener(type, fn),
        addListenerOnce: (object, type, fn) => object.addListener(type, fn)
      },
      importLibrary: async (library) => library === 'places' ? {
        AutocompleteSessionToken: class {},
        AutocompleteSuggestion: {
          fetchAutocompleteSuggestions: async () => ({
            suggestions: [{
              placePrediction: {
                text: { toString: () => 'Campus Library' },
                toPlace: () => ({
                  fetchFields: async () => {},
                  location: point({ lat: 40.444, lng: -79.943 }),
                  displayName: 'Campus Library',
                  formattedAddress: 'Campus Library, Pittsburgh, PA'
                })
              }
            }]
          })
        }
      } : ({
        Route: {
          computeRoutes: async ({ origin, destination, fields }) => ({
            routes: [
              {
                path: [origin, destination],
                durationMillis: 180000,
                distanceMeters: 210,
                legs: fields.includes('legs') ? [{ steps: [
                  { instructions: 'Walk east on Forbes', distanceMeters: 150 },
                  { instructions: 'Turn toward the platform', distanceMeters: 60 }
                ] }] : undefined,
                warnings: []
              }
            ]
          })
        }
      })
    }
  };
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async (data) => {
      window.sharedPublicLink = data.url;
      window.sharedPublicSummary = data;
    }
  });
}
