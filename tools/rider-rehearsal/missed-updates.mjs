import assert from 'node:assert/strict';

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
    await socket.waitForSubscribers('61C', 1);
    socket.interrupt();
    const summary = page.locator('.live-notif-summary');
    await summary.waitFor({ timeout: 11_000 });
    assert.equal(requests, 1);
    assert.equal(await page.locator('.live-notif-card').count(), 1);
    assert.match(await summary.innerText(), /2 missed updates/);
    await capture('away');
    const toast = await page.locator('.toast-notification').boundingBox();
    if (toast) {
      const card = await summary.boundingBox();
      assert.ok(
        toast.y + toast.height <= card.y ||
          card.y + card.height <= toast.y ||
          toast.x + toast.width <= card.x ||
          card.x + card.width <= toast.x,
        `Confirmation must not cover the summary (${toast.y} + ${toast.height} vs ${card.y})`
      );
    }
    const actions = await page
      .locator('#map-popup .map-popup__actions')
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
