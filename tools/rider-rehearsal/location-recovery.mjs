import assert from 'node:assert/strict';

// Use a second tab so the denial never replaces the main walkthrough's GPS.
// Only the browser geolocation provider is substituted for this scenario.
function denyUntilAllowed() {
  let next = 0;
  const pending = new Set();
  navigator.geolocation.watchPosition = (success, failure) => {
    const id = ++next;
    pending.add(id);
    setTimeout(() => {
      if (!pending.delete(id)) return;
      if (!window.allowLocation) {
        window.denialCount = (window.denialCount ?? 0) + 1;
        return failure({ code: 1 });
      }
      success({
        coords: { latitude: 40.4433, longitude: -79.9436, accuracy: 10 },
        timestamp: Date.now()
      });
    }, window.locationDelay ?? 0);
    return id;
  };
  navigator.geolocation.clearWatch = (id) => pending.delete(id);
}

async function checkControls(card, status) {
  // Inspect the resting layout before click() has a chance to scroll it.
  await card.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done))
    );
  });
  const controls = card.locator('.map-popup__header button:visible').or(status);
  assert.equal(await controls.count(), 4);
  const covered = await controls.evaluateAll((buttons) =>
    buttons.filter((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.width < 44 || r.height < 44 || !b.contains(hit);
    }).map((b) => b.className)
  );
  assert.deepEqual(covered, []);
  assert.ok(await status.evaluate((b) => {
    const h = b.parentElement;
    return h.scrollWidth <= innerWidth && b.scrollWidth <= b.clientWidth + 1 &&
      b.getBoundingClientRect().height <= h.getBoundingClientRect().height;
  }));
}

export async function rehearseLocationRecovery(context, origin, fixture) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(6500);
  const viewport = page.viewportSize();
  const card = page.locator('#map-popup');
  const name = card.locator('.map-popup__name-toggle');
  const status = page.getByRole('button', { name: /GPS blocked/ });
  const details = page.locator('#location-feedback');
  const activate = (button) => viewport.width < 600 ? button.tap() : button.click();
  try {
    fixture.events.stopLabel =
      'FORBES AVE + MOREWOOD (CARNEGIE MELLON) · Eastbound boarding area beyond the pedestrian crossing';
    await page.addInitScript(denyUntilAllowed);
    await page.goto(origin + '/#/map?stop=7117', { waitUntil: 'domcontentloaded' });
    await status.waitFor();
    await card.locator('.stop-arrival-board').waitFor();
    assert.equal(await details.isVisible(), false);
    assert.equal(await card.locator('[data-margin]:not([hidden])').count(), 0);
    const sizes = viewport.width < 600
      ? [[320, 740], [568, 320]]
      : [[769, 740], [viewport.width, viewport.height]];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const scale of [100, 200]) {
        await page.evaluate((value) => {
          document.documentElement.style.fontSize = value + '%';
        }, scale);
        await checkControls(card, status);
        await activate(name);
        await checkControls(card, status);
        assert.equal(await name.getAttribute('aria-expanded'), 'true');
        await activate(card.getByRole('button', { name: 'Minimize', exact: true }));
        await activate(page.locator('.map-popup-tab[data-type="stop"]'));
        await name.waitFor();
        assert.equal(await name.getAttribute('aria-expanded'), 'true');
        await activate(name);
      }
    }
    await activate(status);
    await activate(details.locator('summary'));
    const choose = details.locator('[data-choose-start]');
    await choose.scrollIntoViewIfNeeded();
    await activate(choose);
    await page.locator('[data-start-heading]').waitFor();
    await activate(page.locator('[data-close-start]'));
    await activate(status);
    await activate(details.locator('.location-feedback__dismiss'));
    assert.ok(await status.evaluate((b) => b === document.activeElement));
    await page.setViewportSize(viewport);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    const departure = card.locator('.stop-arrival-board [data-key]').first();
    await activate(departure);
    assert.equal(await departure.getAttribute('aria-pressed'), 'true');
    const selected = await departure.getAttribute('data-key');
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await page.waitForFunction(() => window.denialCount === 2);
    assert.equal(await details.isVisible(), false);
    assert.equal(await card.isVisible(), true);
    assert.equal(await departure.getAttribute('aria-pressed'), 'true');
    assert.equal(await departure.getAttribute('data-key'), selected);
    await page.evaluate(() => { window.locationDelay = 3000; });
    await activate(status);
    await activate(details.getByRole('button', { name: 'Try again' }));
    const search = page.locator('#transit-search-input');
    await search.fill('7117');
    const option = page.locator('.search-result-stop[data-stop-id="7117"]');
    await option.waitFor();
    await status.waitFor();
    assert.equal(await details.isVisible(), false);
    assert.ok(await search.evaluate((input) => input === document.activeElement));
    assert.equal(await search.inputValue(), '7117');
    assert.equal(await option.isVisible(), true);
    await search.press('Escape');
    await page.evaluate(() => { window.locationDelay = 0; });
    await activate(status);
    await activate(details.getByRole('button', { name: 'Try again' }));
    await details.waitFor();
    await page.evaluate(() => { window.allowLocation = true; });
    await activate(details.getByRole('button', { name: 'Try again' }));
    await page.waitForFunction(() => !document.querySelector('.location-status'));
    await card.locator('[data-margin]:not([hidden])').first().waitFor({ state: 'attached' });
    assert.equal(await departure.getAttribute('aria-pressed'), 'true');
    assert.equal(await departure.getAttribute('data-key'), selected);
    assert.match(page.url(), /stop=7117/);
    await activate(card.getByRole('button', { name: 'Close', exact: true }));
    await card.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
  } finally {
    delete fixture.events.stopLabel;
    await page.close();
  }
}
