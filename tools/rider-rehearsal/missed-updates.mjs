import assert from 'node:assert/strict';

// Test the control in its initial position. An automated click alone could
// wait for the toast to expire and silently miss a five-second obstruction.
async function verifySearchAccess(page) {
  const input = page.locator('#transit-search-input');
  const available = await input.evaluate((el) => {
    const { left, width, top, height } = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every(
      (x) =>
        document.elementFromPoint(left + x * width, top + height / 2) === el
    );
  });
  assert.ok(available, 'Map search is blocked by a message');
}

export async function rehearseLiveReading({ page, socket, capture }) {
  const close = page.getByRole('button', { name: 'Dismiss message' });
  const phone = page.viewportSize().width <= 600;
  if (phone) await page.locator('.toast-notification [role="status"]').tap();
  else await close.focus();
  socket.notify();
  const card = page.locator('.live-notif-card');
  await card.waitFor({ state: 'attached' });
  assert.equal(
    await card.isVisible(),
    false,
    'The report confirmation goes first'
  );
  await verifySearchAccess(page);
  await capture('confirmation');
  if (!phone) await close.press('Enter');
  await card.waitFor({ timeout: phone ? 6500 : 1000 });
  await verifySearchAccess(page);
  await capture('notice-live');
  await page.locator('.live-notif-dismiss').click();
  await card.waitFor({ state: 'hidden' });
}

export async function rehearseMissedUpdates({ page, socket, origin, capture }) {
  const feed = origin + '/notifications/notifications';
  let missed;
  let requests = 0;
  const handle = async (route) => {
    requests++;
    const notice = (_id, vid, routeId = '61C') => ({
      _id,
      vid,
      routeId,
      reportId: _id,
      changedFields: ['crowdedness'],
      message: 'Bus ' + vid + ' has standing room.',
      createdAt: new Date().toISOString()
    });
    missed ??= [
      notice('missed-a', '4040'),
      notice('missed-b', '4050'),
      notice('fixture-alert', '4100'),
      notice('another-line', '4060', '71D')
    ];
    await route.fulfill({
      json: { name: 'NotificationsRetrieved', payload: missed }
    });
  };
  await page.route(feed, handle);
  try {
    // Arrive back during another confirmation, keeping it focused until
    // the catch-up read finishes. The summary must retain its reading time.
    const input = page.locator('#transit-search-input');
    const chooseStart = async () => {
      await input.click();
      if (await input.inputValue()) await input.fill('');
      await page.locator('[data-start]').click();
    };
    await chooseStart();
    await capture('starting-point');
    await page.locator('[data-campus]').click();
    const toast = page.locator('.toast-notification');
    await toast.waitFor();
    await chooseStart();
    await page.locator('[data-close-start]').waitFor();
    assert.equal(await toast.isVisible(), false);
    await page.locator('[data-close-start]').click();
    await toast.waitFor({ timeout: 1000 });
    // A deliberate origin change clears the previous selection. Reopen the
    // platform to test the confirmation, summary and directions on one map.
    await input.fill('7117');
    await page.locator('.search-result-stop[data-stop-id="7117"]').click();
    await page.locator('#map-popup .stop-arrival-board').waitFor();
    const close = page.getByRole('button', { name: 'Dismiss message' });
    await close.focus();
    await socket.waitForSubscribers('61C', 1);
    socket.interrupt();
    const summary = page.locator('.live-notif-summary');
    await summary.waitFor({ state: 'attached', timeout: 11_000 });
    assert.equal(requests, 1);
    assert.equal(await page.locator('.live-notif-card').count(), 1);
    assert.equal(await summary.isVisible(), false);
    const announcer = page.locator('.live-notif-container').getByRole('status');
    assert.match(await announcer.innerText(), /2 missed updates/);
    assert.ok(await close.evaluate((node) => node === document.activeElement));
    await verifySearchAccess(page);
    await capture('away-waiting');
    await close.press('Enter');
    await summary.waitFor({ timeout: 1000 });
    await verifySearchAccess(page);
    assert.match(await summary.innerText(), /2 missed updates/);
    await capture('away');
    assert.equal(await page.locator('.toast-notification').count(), 0);
    const actions = await page
      .locator('#map-popup .map-popup__stop-actions')
      .first()
      .boundingBox();
    const card = await summary.boundingBox();
    if (actions && page.viewportSize().width <= 600)
      assert.ok(
        card.y + card.height <= actions.y,
        'Keep the directions actions uncovered'
      );
    await summary.getByRole('link', { name: /View unread/ }).click();
    await page.locator('.notif-card--live').first().waitFor();
    assert.equal(await page.locator('#notif-search-input').inputValue(), '61C');
    assert.equal(
      await page.locator('#notif-unread-only').getAttribute('aria-pressed'),
      'true'
    );
    // A dismissed popup remains unread in Alerts, but must not count as missed.
    assert.equal(await page.locator('.notif-card--live').count(), 3);
    for (const id of ['missed-a', 'missed-b'])
      assert.equal(
        await page.locator('[data-key="notification:' + id + '"]').count(),
        1
      );
    await capture('review');
  } finally {
    await page.unroute(feed, handle);
  }
}
