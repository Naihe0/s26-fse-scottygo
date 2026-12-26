import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function rehearseDepartureWatch(page, fixture, desktop) {
  const pop = page.locator('#map-popup');
  const watch = pop.locator('.departure-watch');
  await pop.locator('[data-key]').first().click();
  await pop.locator('[data-watch-selected]').click();
  await watch.waitFor();
  assert.match(await watch.locator('[data-watch-countdown]').innerText(), /3 min/);
  assert.equal(await pop.locator('.map-popup__directions-btn').isVisible(), false);
  if (!desktop) {
    const original = page.viewportSize();
    try {
      for (const [width, height] of [[393, 659], [375, 667], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await pop.evaluate(card => { card.scrollTop = 0; });
        const buttons = watch.locator('.departure-watch__actions');
        // Short screens still scroll within the card, below the fixed heading.
        if (width === 320) await buttons.scrollIntoViewIfNeeded();
        assert.ok(await buttons.evaluate(actions => {
          const popup = actions.closest('#map-popup');
          const top = popup.querySelector('.map-popup__header').getBoundingClientRect().bottom;
          const bottom = popup.getBoundingClientRect().bottom;
          return [...actions.querySelectorAll('button')].every(button => {
            const r = button.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return r.height >= 44 && r.top >= top && r.bottom <= bottom && button.contains(hit);
          });
        }), `Full departure actions must be reachable at ${width} × ${height}`);
      }
    } finally {
      await page.setViewportSize(original);
      await pop.evaluate(card => { card.scrollTop = 0; });
    }
  }
  await watch.locator('[data-watch-reminder]').selectOption('5');
  await watch.locator('[data-watch-status]').filter({ hasText: 'expected within 5 min' }).waitFor();
  await watch.locator('[data-watch-next]').click();
  assert.match(await watch.locator('[data-watch-countdown]').innerText(), /8 min/);
  assert.equal(await watch.locator('[data-watch-reminder]').inputValue(), '5');
  await watch.locator('[data-watch-share]').click();
  const summary = await page.evaluate(() => window.sharedPublicSummary);
  assert.match(summary.text, /^61C to McKeesport[\s\S]*Forbes at Campus[\s\S]*Live estimate/);
  assert.equal(new URL(summary.url).hash, '#/map?stop=7117');
  assert.doesNotMatch(summary.text + summary.url, /token|latitude|longitude|rider@/i);

  // Healthy disappearance retains the watched visit. Outage retains its last
  // timestamp. Neither state may attach the card to another visit by this bus.
  fixture.events.arrivalMissingOccurrence = 8;
  await pop.locator('[data-refresh]').click();
  await watch.locator('[data-watch-status]').filter({ hasText: 'No longer' }).waitFor();
  assert.equal(await watch.locator('[data-watch-countdown]').innerText(), '—');
  assert.equal(await watch.locator('[data-watch-reminder]').isDisabled(), true);
  fixture.events.arrivalMissingOccurrence = null;
  await pop.locator('[data-refresh]').click();
  await watch.locator('[data-watch-countdown]').filter({ hasText: '8 min' }).waitFor();
  fixture.events.arrivalUnavailable = true;
  await pop.locator('[data-refresh]').click();
  await watch.locator('[data-watch-status]').filter({ hasText: 'Waiting for fresh' }).waitFor();
  fixture.events.arrivalUnavailable = false;
  await pop.getByRole('button', { name: 'Retry arrivals', exact: true }).click();
  await watch.locator('[data-watch-countdown]').filter({ hasText: '8 min' }).waitFor();
  await pop.getByRole('button', { name: 'Minimize', exact: true }).click();
  await page.locator('.map-popup-tab[data-type="stop"]').click();
  await watch.locator('[data-watch-countdown]').filter({ hasText: '8 min' }).waitFor();

  const viewport = page.viewportSize();
  await mkdir('output/playwright/flow-series', { recursive: true });
  for (const width of [320, 393, 430]) {
    await page.setViewportSize({ width, height: 700 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `output/playwright/flow-series/flow-03-watch-${desktop ? 'desktop' : 'phone'}-${width}.png` });
  }
  const largeType = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  try {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 760 });
      const back = watch.getByRole('button', { name: 'All arrivals', exact: true });
      // The card can move during a viewport change. Measure both buttons in one frame.
      const hits = await pop.evaluate((root) => {
        const refresh = root.querySelector('[data-refresh]')?.getBoundingClientRect();
        const all = root.querySelector('[data-watch-back]')?.getBoundingClientRect();
        return refresh && all && refresh.width && refresh.height && all.width && all.height
          ? { refreshBottom: refresh.bottom, allTop: all.top }
          : null;
      });
      assert.ok(hits && hits.refreshBottom <= hits.allTop,
        `Refresh and All arrivals need separate hit areas at ${width}px: ${JSON.stringify(hits)}`);
      await back.click({ timeout: 1500 });
      await watch.waitFor({ state: 'hidden' });
      await pop.locator('[data-watch-selected]').click();
      await watch.waitFor();
    }
  } finally {
    await largeType.evaluate((element) => element.remove());
    await page.setViewportSize(viewport);
  }
  await watch.locator('[data-watch-back]').click();
  await watch.waitFor({ state: 'hidden' });
  assert.match(await pop.locator('[data-directions-label]').innerText(), /1 bus/);
  await pop.locator('[data-clear]').click();
}
