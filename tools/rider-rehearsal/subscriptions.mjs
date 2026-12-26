import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

/** Real UI actions against disposable account data and the normal socket client. */
export async function rehearsePopupPreferences({
  page,
  context,
  origin,
  socket
}) {
  const card = page.locator('.subscription-card[data-route-id="61C"]');
  const date = card.locator('.card-time-toggle');
  assert.doesNotMatch(await date.innerText(), /\d{3,}h/);
  await date.click();
  await card.locator('.card-time-exact:visible').waitFor();
  assert.match(await card.locator('.card-time-exact').innerText(), /20\d{2}.*(EST|EDT)/);
  await card.locator('.card-popup-summary').click();
  await card.getByRole('button', { name: 'Pause for 1 hour' }).click();
  await card.locator('.card-popup-state[data-mode="paused"]').waitFor();
  assert.equal(await date.getAttribute('aria-expanded'), 'true');
  const deadline = await card.locator('.card-popup-state').innerText();
  assert.match(deadline, /^Paused until /);
  await page.reload();
  await card.locator('.card-popup-state[data-mode="paused"]').waitFor();
  assert.equal(await card.locator('.card-popup-state').innerText(), deadline);
  assert.equal(await card.locator('.card-popup-options').getAttribute('open'), null);
  await card.locator('.card-popup-summary').click();
  // A report can arrive after the rider taps Resume and just before the
  // server joins the room. Only the history read can recover this report.
  await socket.waitForSubscribers('61C', 0);
  const history = [];
  const url = origin + '/notifications/notifications';
  const respond = route => route.fulfill({ json: { payload: history } });
  await page.route(url, respond);
  try {
    socket.beforeNextResume('61C', async () => {
      await delay(300);
      const report = socket.notify('in-flight-resume');
      history.push(report, { ...report, _id: 'paused', createdAt: new Date(Date.now() - 60_000).toISOString() });
      await delay(420);
    });
    await card.getByRole('button', { name: 'Resume popups now' }).click();
    await card.locator('.card-popup-state[data-mode="enabled"]').waitFor();
    const summary = page.locator('.live-notif-summary');
    await summary.waitFor({ state: 'attached' });
    assert.equal(await summary.locator('strong').textContent(), '1 missed update');
    assert.equal(await page.locator('.live-notif-card').count(), 1);
    await summary.locator('.live-notif-dismiss').click({ timeout: 10000 });
  } finally {
    await page.unroute(url, respond);
  }

  const other = await context.newPage();
  const otherCard = other.locator('.subscription-card[data-route-id="61C"]');
  try {
    await other.goto(origin + '/subscriptions');
    await otherCard.locator('.card-popup-state[data-mode="enabled"]').waitFor();
    await socket.waitForSubscribers('61C', 2);
    await card.getByRole('button', { name: 'Pause for 1 hour' }).click();
    await otherCard.locator('.card-popup-state[data-mode="paused"]').waitFor();
    await socket.waitForSubscribers('61C', 0);
    await otherCard.locator('.card-popup-summary').click();
    await otherCard.getByRole('button', { name: 'Resume popups now' }).click();
    await card.locator('.card-popup-state[data-mode="enabled"]').waitFor();
    await socket.waitForSubscribers('61C', 2);
    socket.notify();
    await Promise.all([page, other].map(async tab => {
      const live = tab.locator('.live-notif-card:not(.live-notif-summary)');
      await live.waitFor({ state: 'attached', timeout: 6500 });
      // The five-second confirmation has priority while it is visible.
      await live.waitFor({ timeout: 10000 });
    }));
    await page.locator('.live-notif-dismiss').click();
  } finally {
    await other.close();
  }

  await card.getByRole('button', { name: 'Pause for 1 hour' }).click();
  const beforeRemoval = await card.locator('.card-popup-state').innerText();
  await card.locator('.card-remove').click();
  await card.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Undo removal' }).click();
  await card.locator('.card-popup-state[data-mode="paused"]').waitFor();
  assert.equal(
    await card.locator('.card-popup-state').innerText(),
    beforeRemoval
  );
  assert.equal(await page.locator('#subscription-undo').isVisible(), false);
}
