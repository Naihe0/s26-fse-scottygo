// A push-only service worker. Live transit requests always go to the network.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function destination(data) {
  return data?.kind === 'ride-change' && typeof data.stopId === 'string' && /^\d{1,12}$/.test(data.stopId)
    ? '/#/map?stop=' + data.stopId : '/?alerts=lock';
}

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Always show a user-visible notification. */ }
  const valid = ['ride-change', 'ride-test'].includes(payload?.kind) &&
    typeof payload.title === 'string' && typeof payload.body === 'string';
  const title = valid ? payload.title : 'ScottyGo';
  const tooLate = Number.isFinite(payload?.adviceUntil) && Date.now() > payload.adviceUntil;
  const body = tooLate ? 'The suggested bus may be too close now. Tap for live arrivals.' :
    valid ? payload.body : 'Open ScottyGo to check your departure.';
  event.waitUntil(self.registration.showNotification(title, {
    body, icon: '/ride-icon.png',
    tag: valid && payload.topic ? payload.topic : 'scottygo', renotify: true,
    data: { kind: payload?.kind, stopId: payload?.stopId }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(destination(event.notification.data), self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      const current = new URL(client.url);
      if (current.origin !== self.location.origin || current.pathname !== '/') continue;
      try {
        const opened = await client.navigate(url);
        if (opened) return await opened.focus();
      } catch { /* A suspended or closed page can no longer navigate. */ }
    }
    return self.clients.openWindow(url);
  })());
});
