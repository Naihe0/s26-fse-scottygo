import assert from 'node:assert/strict';

const WORDS = 'Not running today';

/** A service-change event wakes a docked watch without a refresh tap. */
export async function rehearseWatchedCancellation({ page, fixture, capture, socket }) {
  const card = page.locator('#map-popup');
  const rows = card.locator('[data-key]');
  const watch = card.locator('.departure-watch');
  const live = page.locator('[data-watch-live]');
  const next = watch.locator('[data-watch-next]');
  const alternative = watch.locator('[data-watch-alternative]');
  const viewport = page.viewportSize();
  await rows.first().click();
  await card.locator('[data-watch-selected]').click();
  await watch.locator('[data-watch-reminder]').selectOption('2');
  await card.getByRole('button', { name: 'Minimize' }).click();
  const tab = page.locator('.map-popup-tab[data-type="stop"]');
  await tab.filter({hasText:'Watching 61C'}).waitFor();
  fixture.events.cancelledVisit = 3;
  socket.serviceChange();
  await tab.filter({hasText:'61C cancelled'}).waitFor({timeout:7000});
  assert.match(await live.textContent(), /61C.*will not run.*Next option/);
  assert.equal(await live.evaluate(node => !!node.closest('[role="button"]')), false);
  await capture('wait-docked');
  await tab.click();
  await alternative.locator('strong').filter({hasText:'Next 61C'}).waitFor();
  assert.match(await alternative.innerText(), /walk 3 min.*spare/i);
  assert.match(await next.innerText(), /Watch .*M/);
  assert.equal(await watch.locator('[data-watch-reminder]').isDisabled(), true);
  await capture('wait-alternative');
  if (viewport.width < 600) {
    await page.setViewportSize({width:320,height:568});
    try {
      await next.scrollIntoViewIfNeeded();
      assert.ok(await next.evaluate(node => {
        const box=node.getBoundingClientRect();
        const hit=document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.height >= 44 && box.width >= 44 && box.right <= innerWidth && node.contains(hit);
      }), 'iPhone SE replacement must fit and respond to a tap');
      await capture('wait-narrow');
    } finally {
      await page.setViewportSize(viewport);
    }
  }
  fixture.events.arrivalAge = 120000;
  socket.serviceChange();
  await alternative.waitFor({state:'hidden',timeout:7000});
  assert.equal(await next.isDisabled(), true);
  fixture.events.arrivalAge = 0;
  fixture.events.timetableOnly = true;
  socket.serviceChange();
  await alternative.filter({hasText:'Timetable only'}).waitFor({timeout:7000});
  assert.equal(await next.isDisabled(), true);
  await capture('wait-scheduled');
  fixture.events.timetableOnly = false;
  fixture.events.cancelledVisit = null;
  socket.serviceChange();
  await watch.locator('[data-watch-status]').filter({hasText:'Listed again'}).waitFor({timeout:7000});
  assert.match(await live.textContent(), /listed again/);
  fixture.events.cancelledVisit = 3;
  socket.serviceChange();
  await alternative.locator('strong').filter({hasText:'Next 61C'}).waitFor({timeout:7000});
  await next.waitFor({timeout:7000});
  await next.click();
  assert.match(await watch.locator('[data-watch-countdown]').innerText(), /8 min/);
  assert.equal(await watch.locator('[data-watch-reminder]').inputValue(), '2');
  assert.equal(await live.textContent(), '');
  await capture('wait-switched');
  await watch.locator('[data-watch-back]').click();
  await card.locator('[data-clear]').click();
  fixture.events.cancelledVisit = null;
}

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
  // The earlier eight-minute trip now runs and is still within reach.
  await watch.locator('[data-watch-next]').filter({hasText:'Watch'}).waitFor();
  fixture.events.arrivalMissingOccurrence = 8;
  await refresh();
  await watch.getByText('No confirmed alternative yet').waitFor();
  assert.equal(await watch.locator('[data-watch-next]').isDisabled(), true);
  await capture('cancelled-watch');
  await watch.locator('[data-watch-share]').click({ trial: true });
  await capture('cancelled-watch-actions');
  await watch.locator('[data-watch-back]').click();
  await watch.waitFor({ state: 'hidden' });
  assert.equal(await watch.evaluate(host => host.getBoundingClientRect().height), 0,
    'A closed cancelled watch must not leave the old card beneath the arrivals');
  await card.locator('[data-clear]').click();
  fixture.events.arrivalMissingOccurrence = null;
  await refresh();
  await rows.nth(2).waitFor();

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
  await walk.locator('[data-walk-action="compact"]').click();
  await walk.locator('.walk-recovery').waitFor();
  await capture('wait-walking');
  // A refresh replaces the panel both before and after the request. Check
  // the live document at each stage so a detached heading cannot pass.
  const refreshWalk = () => page.evaluate(() => {
    const previous = document.querySelector('#directions-panel');
    document.dispatchEvent(new Event('scottygo:service-change'));
    if (previous?.isConnected ||
        !document.querySelector('#directions-panel [data-walk-action="refresh-arrivals"][aria-disabled="true"]'))
      throw new Error('Expected the walking card to redraw in its checking state');
    return document.activeElement.dataset.walkAction;
  });
  const focusedAction = () => page.evaluate(() => document.activeElement.dataset.walkAction ||
    document.activeElement.id || document.activeElement.tagName);
  const waitForCheck = () => walk.locator(
    '[data-walk-action="refresh-arrivals"][aria-disabled="false"]'
  ).waitFor({ state: 'attached' });
  const replacement = walk.locator('[data-walk-action="replacement"]');
  await replacement.focus();
  assert.equal(await refreshWalk(), 'replacement', 'Keep focus while checking a replacement');
  await waitForCheck();
  assert.equal(await focusedAction(), 'replacement', 'Keep focus when the same option remains');
  await replacement.click();
  await walk.locator('.walk-recovery').waitFor({state:'hidden'});
  assert.match(await walk.locator('.walk-confirmation').innerText(), /Now watching 61C/);
  assert.equal(await focusedAction(), 'confirmation', 'Switching buses should focus the confirmation');
  assert.equal(await refreshWalk(), 'heading', 'Use the heading when the confirmation disappears');
  await waitForCheck();
  await walk.locator('.walk-confirmation').waitFor({state:'hidden'});
  assert.equal(await focusedAction(), 'heading', 'Refreshing after a switch should focus the walking title');
  await walk.locator('[data-walk-action="compact"]').click();
  assert.match(await walk.locator('.directions-panel__bus-time').innerText(), /1[45] min/);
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
