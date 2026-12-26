import assert from 'node:assert/strict';

const WORDS = 'Not running today';

/**
 * A notice takes the 8-minute bus out of service, then the 15-minute one.
 * Each view still lists the trip, and none of them offers it as the next bus.
 */
export async function rehearseCancelledTrips({ page, fixture, capture }) {
  const card = page.locator('#map-popup');
  const rows = card.locator('[data-key]');
  const cancelled = rows.filter({ hasText: WORDS });
  const refresh = () => card.locator('[data-refresh]').click();
  const viewport = page.viewportSize();

  fixture.events.cancelledVisit = 8;
  await refresh();
  await cancelled.waitFor();
  assert.match(
    await cancelled.innerText(),
    /61C[\s\S]*McKeesport[\s\S]*\d+:\d\d [AP]M ET[\s\S]*Not running today/
  );
  assert.equal(await rows.count(), 3);
  assert.equal(await cancelled.isDisabled(), true);
  assert.equal(
    await cancelled.locator('[data-margin]:not([hidden])').count(),
    0,
    'Nobody walks to a bus that does not come'
  );
  await capture('cancelled-stop');
  if (viewport.width <= 600) {
    const font = await page.addStyleTag({
      content: 'html { font-size: 200% !important; }'
    });
    try {
      await page.setViewportSize({ width: 320, height: 760 });
      // A tall row can intersect the list while its actual warning is clipped.
      const warning = cancelled.getByText(WORDS, { exact: true });
      await cancelled.evaluate((row) =>
        row.scrollIntoView({ block: 'center', behavior: 'instant' })
      );
      // IntersectionObserver alone counts areas behind sticky controls.
      const visible = await warning.evaluate((label) => {
        const popup = label.closest('#map-popup');
        const header = popup.querySelector('.map-popup__header');
        const actions = popup.querySelector('.map-popup__stop-actions');
        const box = label.getBoundingClientRect();
        const time = label.closest('button').querySelector('time');
        const clock = time.getBoundingClientRect();
        return (
          box.top >= header.getBoundingClientRect().bottom &&
          box.bottom <= clock.top &&
          clock.bottom <= actions.getBoundingClientRect().top
        );
      });
      assert.ok(
        visible,
        'The cancellation and time both fit between the sticky controls'
      );
      await capture('cancelled-stop-large');
      assert.ok(
        await cancelled.evaluate((row) => row.scrollWidth <= row.clientWidth),
        'Large text must fit in the row of a cancelled trip'
      );
    } finally {
      await font.evaluate((element) => element.remove());
      await page.setViewportSize(viewport);
    }
  }

  // The watch passes over it, and says so when its own trip is cancelled.
  const watch = card.locator('.departure-watch');
  const countdown = watch.locator('[data-watch-countdown]');
  await rows.first().click();
  await card.locator('[data-watch-selected]').click();
  await watch.locator('[data-watch-next]').click();
  assert.match(await countdown.innerText(), /1[45] min/);
  fixture.events.cancelledVisit = 15;
  await refresh();
  await countdown.filter({ hasText: WORDS }).waitFor();
  assert.equal(await watch.locator('[data-watch-reminder]').isDisabled(), true);
  assert.equal(await watch.locator('[data-watch-next]').isDisabled(), true);
  await capture('cancelled-watch');
  await watch.locator('[data-watch-share]').click({ trial: true });
  await capture('cancelled-watch-actions');
  await watch.locator('[data-watch-back]').click();
  await card.locator('[data-clear]').click();

  // Someone already walking to the 8-minute bus reads it in the walk's card.
  await rows.nth(1).click();
  await card.locator('[data-directions-label]').click();
  const walk = page.locator('#directions-panel');
  await walk.locator('.directions-panel__connection').waitFor();
  fixture.events.cancelledVisit = 8;
  await walk.locator('[data-walk-action="refresh-arrivals"]').click();
  await walk.locator('.directions-panel__bus').getByText(WORDS).waitFor();
  assert.equal(await walk.locator('.directions-panel__connection').count(), 0);
  await capture('cancelled-walk');
  await walk.locator('.directions-panel__close').click();
  await walk.waitFor({ state: 'hidden' });
}

/** The lists that name the next buses near the rider. */
export async function rehearseCancelledNearby({ page, capture }, openNearby) {
  await page.locator('#transit-search-input').fill('61C');
  await page.locator('transit-search [data-route-id="61C"]').first().click();
  const line = page.locator('#map-popup route-departures button').first();
  await line.getByText(/not running today/).waitFor();
  assert.match(
    await line.innerText(),
    /\d min · 15 min[\s\S]*\d+:\d\d [AP]M not running today/
  );
  assert.match(await line.locator('.is-next').innerText(), /1[45] min/);
  await capture('cancelled-route');

  await openNearby();
  const stop = page.locator('nearby-stops-panel dialog[open] [data-stop-id]');
  const trip = stop.first().locator('.is-cancelled');
  await trip.waitFor();
  assert.match(
    await trip.innerText(),
    /Not running today[\s\S]*\d+:\d\d [AP]M/
  );
  await trip.scrollIntoViewIfNeeded();
  await capture('cancelled-near-me');
  await page.keyboard.press('Escape');
}
