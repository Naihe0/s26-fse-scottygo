// Playwright WebKit on Windows can stamp simulated positions in microseconds.
// Apply only to the controlled browser context, never to the application.
// Keep the original instant, including the age of a stale simulated fix.
export function installSimulatedLocationClock() {
  const geo = navigator.geolocation;
  if (!geo) return;
  const watch = geo.watchPosition.bind(geo);
  geo.watchPosition = (success, failure, options) =>
    watch(
      (position) => {
        const { timestamp } = position;
        if (
          Number.isSafeInteger(timestamp) &&
          timestamp >= 1e15 &&
          timestamp < 1e16
        ) {
          success({ coords: position.coords, timestamp: timestamp / 1000 });
        } else {
          success(position);
        }
      },
      failure,
      options
    );
}
