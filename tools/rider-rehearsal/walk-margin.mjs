import assert from 'node:assert/strict';

export async function rehearseWalkMargins(page, fixture, capture) {
  const popup = page.locator('#map-popup');
  const hints = popup.locator('[data-margin]:not([hidden])');
  const rows = popup.locator('[data-key]');
  const readTones = () =>
    hints.evaluateAll((items) => items.map((item) => item.dataset.margin));
  assert.match(
    await popup.locator('[data-walk-label]').innerText(),
    /3 min walk from chosen start/
  );
  assert.deepEqual(await readTones(), ['short', 'spare', 'spare']);
  assert.equal(await hints.first().innerText(), 'May miss it');
  assert.equal(
    await popup.getByRole('button', { name: /May miss it/ }).count(),
    1
  );
  assert.equal(
    await popup.locator('[aria-pressed="true"][data-key]').count(),
    0
  );
  const initial = page.viewportSize();
  if (initial.width <= 600) {
    const font = await page.addStyleTag({
      content: 'html { font-size: 200% !important; }'
    });
    try {
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 760 });
        await capture('walk-large-' + width);
        const fits = await rows.evaluateAll(
          (items) =>
            items.length === 3 &&
            items.every((item) => {
              const timing = item.querySelector('time');
              const margin = item.querySelector('[data-margin]');
              const first = timing.getBoundingClientRect();
              const second = margin.getBoundingClientRect();
              return (
                item.scrollWidth <= item.clientWidth + 1 &&
                second.top >= first.bottom &&
                parseFloat(getComputedStyle(timing).fontSize) >= 28 &&
                margin.scrollWidth <= margin.clientWidth + 1
              );
            })
        );
        assert.ok(
          fits,
          'Large timing and walking hints must fit on separate rows at ' + width
        );
      }
    } finally {
      await font.evaluate((element) => element.remove());
      await page.setViewportSize(initial);
    }
  }
  // A successful response from an old feed must not renew the walking advice.
  fixture.events.arrivalAge = 120_000;
  await popup.locator('[data-refresh]').click();
  await hints.first().waitFor({ state: 'hidden' });
  assert.equal(await rows.count(), 3);
  fixture.events.arrivalAge = 0;
  await popup.locator('[data-refresh]').click();
  await hints.first().waitFor();
  assert.deepEqual(await readTones(), ['short', 'spare', 'spare']);
}
