import assert from 'node:assert/strict';

const platform = 'FORBES AVE + MOREWOOD (CARNEGIE MELLON)';
const longLabel =
  platform +
  ' · Eastbound boarding area beyond the pedestrian crossing by the temporary passenger entrance';

async function assertCyanBadge(badge) {
  const colors = await badge.evaluate((node) => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.color];
  });
  assert.deepEqual(colors, ['rgb(0, 255, 255)', 'rgb(0, 0, 0)']);
}

export async function rehearseStopReadability(page, fixture, capture) {
  const viewport = page.viewportSize();
  const card = page.locator('#map-popup');
  const name = card.locator('#map-stop-name');
  const toggle = card.locator('.map-popup__name-toggle');
  const search = page.locator('#transit-search-input');
  const selectStop = async (label) => {
    fixture.events.stopLabel = label;
    await search.fill('7117');
    const option = page
      .locator('.search-result-stop[data-stop-id="7117"]')
      .filter({ hasText: label });
    await assertCyanBadge(option.locator('.route-badge').first());
    await option.click();
    await card.locator('.stop-arrival-board').waitFor();
    assert.equal(await name.textContent(), label);
    await assertCyanBadge(card.locator('.map-popup__route-badge').first());
  };
  const fits = () =>
    name.evaluate(
      (n) =>
        n.scrollHeight <= n.clientHeight + 1 &&
        n.scrollWidth <= n.clientWidth + 1
    );
  try {
    await page.waitForFunction(
      () =>
        document.querySelector('#location-search-current-sublabel')
          ?.textContent === 'Using GPS'
    );
    await selectStop(platform);
    await card.locator('[data-margin]:not([hidden])').first().waitFor();
    assert.match(
      await card.locator('[data-walk-label]').innerText(),
      /^~1 min walk$/
    );
    assert.equal(
      await fits(),
      true,
      'The real name of platform 7117 fits without expanding'
    );
    assert.equal(await toggle.isVisible(), false);
    await capture('platform');
    if (viewport.width <= 600) {
      await page.setViewportSize({ width: 320, height: 710 });
      await toggle.waitFor();
      await page.setViewportSize(viewport);
      await toggle.waitFor({ state: 'hidden' });
    }
    await card.getByRole('button', { name: 'Close', exact: true }).click();
    if (viewport.width <= 600)
      await page.setViewportSize({ width: 320, height: 710 });
    await selectStop(longLabel);
    await toggle.waitFor();
    const rect = await toggle.boundingBox();
    assert.ok(rect.height >= 44 && rect.width >= 44);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await capture('name-short');
    await toggle.focus();
    await toggle.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(await fits(), 'Full name must be readable');
    const gap = await card.evaluate((node) => {
      const control = node.querySelector('.map-popup__name-toggle');
      const style = getComputedStyle(control);
      return (
        node.querySelector('.map-popup__subheader').getBoundingClientRect()
          .top -
        control.getBoundingClientRect().bottom -
        parseFloat(style.outlineWidth) -
        parseFloat(style.outlineOffset)
      );
    });
    assert.ok(
      gap >= 4,
      'Keep the keyboard focus ring clear of the stop number'
    );
    await capture('name-full');
    // Scroll through both surfaces. An oversized header must not trap the
    // last row underneath the sticky Directions action.
    const reachable = await card.evaluate(async (node) => {
      const list = node.querySelector('.map-popup__list');
      node.scrollTop = node.scrollHeight;
      list.scrollTop = list.scrollHeight;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
      const last = Array.from(list.querySelectorAll('[data-key]')).at(-1);
      const box = last.getBoundingClientRect();
      const footer = node
        .querySelector('.map-popup__stop-actions')
        .getBoundingClientRect();
      return (
        box.bottom <= footer.top + 1 &&
        last.contains(
          document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2
          )
        )
      );
    });
    assert.ok(
      reachable,
      'Last arrival should still be tappable with the full title'
    );
    await card.evaluate((node) => {
      node.scrollTop = 0;
    });
    await card
      .getByRole('button', { name: 'Close', exact: true })
      .click({ trial: true });
    await card.getByRole('button', { name: 'Minimize', exact: true }).click();
    await page.locator('.map-popup-tab[data-type="stop"]').click();
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await card.getByRole('button', { name: 'Close', exact: true }).click();
  } finally {
    delete fixture.events.stopLabel;
    if (viewport.width <= 600) await page.setViewportSize(viewport);
  }
}
