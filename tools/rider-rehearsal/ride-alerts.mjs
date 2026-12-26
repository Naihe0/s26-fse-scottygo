import assert from 'node:assert/strict';

// Temporary Home Screen capability on the isolated rehearsal origin.
// No OS permission prompt or third-party push provider is involved.
export async function rehearseLockScreen({ page, origin, capture }) {
  const card = page.locator('#map-popup');
  const sheet = page.locator('#ride-sheet');
  const routes = /^https?:\/\/[^/]+\/ride-alerts(?:\/.*)?$/;
  let state = {}, capability;
  const calls = [];
  await page.route(routes, async route => {
    const request = route.request();
    const url = new URL(request.url());
    assert.equal(url.origin, origin);
    if (url.pathname === '/ride-alerts/config')
      return route.fulfill({ json: { vapidKey: 'A'.repeat(87), native: false, testDelaySeconds: 15 } });
    const id = request.headers().authorization;
    assert.ok(/^Ride [a-f0-9]{64}$/.test(id));
    if (!capability) capability = id;
    assert.ok(id === capability);
    if (request.method() === 'GET') return route.fulfill({ json: state });
    if (request.method() === 'DELETE') {
      state = {};
      return route.fulfill({ status: 204 });
    }
    const body = request.postDataJSON();
    assert.equal(body.target.endpoint, 'https://example.invalid/rehearsal');
    calls.push(url.pathname);
    if (url.pathname === '/ride-alerts/test') {
      assert.deepEqual(Object.keys(body), ['target']);
      state.test = { state: 'queued', dueAt: Date.now() + 15_000, expiresAt: Date.now() + 75_000 };
    } else {
      const { target, ...settings } = body;
      assert.deepEqual(settings, {
        stopId: '7117', occurrenceId: JSON.stringify(['prt', 'fixture-visit-3', '', '', 4]),
        walkMinutes: 4, bufferMinutes: 5
      });
      state.watch = { ...settings, routeId: '61C', state: 'listed', eta: Date.now() + 180_000,
        lastChecked: Date.now(), expiresAt: Date.now() + 480_000 };
    }
    return route.fulfill({ status: 202, body: 'Accepted' });
  });
  await page.evaluate(() => {
    const mock = (object, key, value) => Object.defineProperty(object, key, { configurable: true, value });
    const subscription = {
      toJSON: () => ({ endpoint: 'https://example.invalid/rehearsal', keys: {} }),
      unsubscribe: async () => { window.releaseCount++; }
    };
    let enrolled = false;
    const pushManager = {
      getSubscription: async () => enrolled ? subscription : null,
      subscribe: async () => { enrolled = true; return subscription; }
    };
    window.prompts = window.releaseCount = 0;
    mock(navigator, 'standalone', true);
    mock(window, 'PushManager', class {});
    mock(window, 'Notification', {
      permission: 'default',
      requestPermission: async () => {
        window.prompts++;
        Notification.permission = 'granted';
        return 'granted';
      }
    });
    mock(navigator, 'serviceWorker', { register: async () => {}, ready: Promise.resolve({ pushManager }) });
  });
  try {
    await card.locator('[data-key]').first().click();
    await card.locator('[data-watch-selected]').click();
    const lock = card.locator('[data-lock-screen]');
    await lock.click();
    await sheet.locator('form').waitFor();
    assert.equal(await page.evaluate(() => window.prompts), 0);
    await capture('ride-setup');
    await sheet.locator('input').fill('4');
    await sheet.locator('select').selectOption('5');
    await sheet.locator('[type=submit]').click();
    await sheet.locator('[data-active]').filter({ hasText: 'Alerts on' }).waitFor();
    await sheet.locator('[data-test]').click();
    await sheet.locator('[data-result]').filter({ hasText: 'queued' }).waitFor();
    assert.ok(await sheet.locator('[data-test]').isDisabled());
    assert.ok(state.watch);
    await sheet.locator('[data-close]').click();
    await lock.filter({ hasText: 'Alerts on' }).waitFor();
    await capture('ride-armed');
    await lock.click();
    await sheet.locator('[data-off]').click();
    await sheet.locator('[data-feedback]').filter({ hasText: 'off on this device' }).waitFor();
    assert.deepEqual(state, {});
    assert.deepEqual(calls, ['/ride-alerts/watch', '/ride-alerts/test']);
    assert.deepEqual(await page.evaluate(() => [window.prompts, window.releaseCount]), [1, 1]);
    await sheet.locator('[data-close]').click();
    await card.locator('[data-watch-back]').click();
    await card.locator('[data-clear]').click();
  } finally {
    await page.unroute(routes);
    await page.evaluate(() => {
      localStorage.removeItem('scottygo.ride-alerts.v1');
      delete navigator.standalone;
      delete navigator.serviceWorker;
      delete window.Notification;
      delete window.PushManager;
    });
  }
}
