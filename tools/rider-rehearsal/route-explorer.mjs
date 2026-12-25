import assert from 'node:assert/strict';

/** Explore a transfer without abandoning the original platform search. */
export async function rehearseRouteExplorer({ page, fixture, origin }) {
  const explorer = page.locator('route-explorer dialog[open]');
  const search = explorer.getByRole('searchbox', {
    name: 'Search route stops'
  });
  const names = () =>
    explorer
      .locator('[data-stops] > li')
      .evaluateAll((rows) =>
        rows.map((row) => row.querySelector('strong').textContent)
      );
  const nearest = explorer.locator('[data-stops] [data-nearest]');
  const towards = (place) =>
    explorer.getByRole('tab', { name: 'Stops to ' + place, exact: true });
  await explorer.locator('[data-explorer-stop]').first().waitFor();
  assert.equal(
    await towards('McKeesport').getAttribute('aria-selected'),
    'true'
  );
  // Travel order, not A to Z, with the bus where it is between its stops.
  await explorer.locator('[data-bus="4100"]').waitFor();
  assert.deepEqual(await names(), [
    'Bus 4100',
    'Forbes at Campus',
    'Fifth Avenue'
  ]);
  assert.match(
    await explorer.locator('[data-bus="4100"]').innerText(),
    /[23] min from the next stop/
  );
  assert.match(
    await explorer.locator('[data-route-name]').innerText(),
    /McKeesport/
  );
  await search.fill('no matching stop');
  await explorer
    .getByText('No stops match your search.', { exact: true })
    .waitFor();
  assert.equal(await nearest.count(), 0);
  await explorer.locator('[data-clear-stops]').click();
  assert.equal(await search.inputValue(), '');
  await search.fill('Forbes');
  assert.match(await nearest.innerText(), /Forbes[\s\S]*Nearest to/);

  await towards('Downtown').click();
  await explorer.locator('[data-explorer-stop="7117"]').waitFor();
  const row = explorer
    .locator('[data-stops] > li')
    .filter({ has: page.locator('[data-explorer-stop="7117"]') });
  const more = row.locator('details');
  await more.locator('summary').click();
  const save = row.locator('[data-explorer-save]');
  const initiallySaved = await save.getAttribute('aria-pressed');
  await save.click();
  assert.equal(
    await save.getAttribute('aria-pressed'),
    initiallySaved === 'true' ? 'false' : 'true'
  );
  await save.click();
  assert.equal(await save.getAttribute('aria-pressed'), initiallySaved);
  assert.notEqual(await more.getAttribute('open'), null);
  await page.evaluate(() => {
    window.sharedPublicLink = null;
  });
  await row.locator('[data-explorer-share]').click();
  assert.equal(
    await page.evaluate(() => window.sharedPublicLink),
    origin + '/#/map?stop=7117'
  );
  assert.equal(await explorer.isVisible(), true);

  const transfer = row.locator('[data-explore-transfer="CMU-1"]');
  await transfer.scrollIntoViewIfNeeded();
  const scroll = await explorer
    .locator('.route-explorer__body')
    .evaluate((el) => el.scrollTop);
  await transfer.click();
  await explorer
    .getByRole('heading', { name: 'Campus Shuttle', exact: true })
    .waitFor();
  await explorer.locator('[data-explorer-stop="7117"]').waitFor();
  assert.equal(await search.inputValue(), '7117');
  assert.match(
    await explorer.locator('[data-connection-context]').innerText(),
    /Forbes/
  );
  await explorer.locator('[data-route-back]').click();
  await explorer
    .getByRole('heading', { name: 'Route 61C', exact: true })
    .waitFor();
  await explorer.locator('[data-explorer-stop="7117"]').waitFor();
  assert.equal(await search.inputValue(), 'Forbes');
  assert.equal(await towards('Downtown').getAttribute('aria-selected'), 'true');
  assert.notEqual(await more.getAttribute('open'), null);
  assert.equal(
    await more
      .locator('summary')
      .evaluate((el) => el === document.activeElement),
    true
  );
  const restored = await explorer
    .locator('.route-explorer__body')
    .evaluate((el) => ({
      top: el.scrollTop,
      max: el.scrollHeight - el.clientHeight
    }));
  const expectedScroll = Math.min(scroll, restored.max);
  assert.ok(
    Math.abs(restored.top - expectedScroll) <= 2,
    `Explorer scroll restored ${restored.top}, expected ${expectedScroll}`
  );

  // A successful empty response still needs a way to recover on a warm feed.
  await explorer.locator('[data-clear-stops]').click();
  assert.deepEqual(
    await names(),
    ['Forbes at Campus', 'Fifth Avenue'],
    'A bus going the other way does not belong on this line'
  );
  fixture.events.emptyStopRoute = '61C';
  await towards('McKeesport').click();
  await explorer
    .getByText('No stops available in this direction.', { exact: true })
    .waitFor();
  fixture.events.emptyStopRoute = null;
  await explorer.locator('[data-refresh-empty]').click();
  await explorer.locator('[data-explorer-stop="7117"]').waitFor();
  assert.equal(await explorer.locator('[data-explorer-stop]').count(), 2);
  await explorer.getByRole('tab', { name: /Buses/ }).click();
  await explorer.locator('[data-bus-overview]').click();
  await page.locator('route-explorer dialog').waitFor({ state: 'hidden' });
  await page
    .locator('[data-explore-route]:visible, .route-explorer__trigger:visible')
    .first()
    .click();
  await towards('McKeesport').click();
}
