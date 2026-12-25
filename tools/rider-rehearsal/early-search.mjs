import assert from 'node:assert/strict';
import { openFromMenu } from './map-menus.mjs';

/** Open the map in a new tab, with its transit data held until `arrive`. */
async function openLoadingMap(context, origin) {
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let arrive;
  const arrived = new Promise((resolve) => (arrive = resolve));
  await page.route('**/transit/bulk*', async (route) => {
    await arrived;
    await route.fallback();
  });
  await page.goto(origin + '/#/map', { waitUntil: 'domcontentloaded' });
  await page.locator('#map[data-ready]').waitFor();
  return {
    page,
    arrive,
    input: page.locator('#transit-search-input'),
    result: (kind) => page.locator('.search-result-' + kind).first(),
    card: page.locator('#map-popup'),
    async close() {
      assert.deepEqual(errors, []);
      await page.close();
    }
  };
}

/** A rider on a slow connection uses search before the map is complete. */
export async function rehearseEarlySearch(context, origin) {
  // What was typed outlasts the data, the first drawing and the first GPS fix.
  const typing = await openLoadingMap(context, origin);
  await typing.input.fill('61C');
  await typing.result('route').waitFor();
  typing.arrive();
  await typing.page.waitForFunction(
    () =>
      document.querySelector('#location-search-current-sublabel')
        .textContent === 'Using GPS'
  );
  assert.equal(await typing.input.inputValue(), '61C');
  await typing.result('route').click();
  await typing.card.filter({ hasText: '61C' }).waitFor();
  await typing.close();

  const route = await openLoadingMap(context, origin);
  await openFromMenu(route.page, 'map', '#route-filter-btn');
  await route.page.getByText('Loading routes…').waitFor();
  await route.page.keyboard.press('Escape');
  await route.input.fill('61C');
  await route.result('route').click();
  await route.page.waitForURL(/r=61C/);
  assert.equal(await route.card.count(), 0, 'The card waits for the map');
  route.arrive();
  await route.card.filter({ hasText: '61C' }).waitFor();
  await route.close();

  const stop = await openLoadingMap(context, origin);
  await stop.input.fill('7117');
  await stop.result('stop').click();
  assert.equal(await stop.card.count(), 0, 'The card waits for the map');
  stop.arrive();
  await stop.card.filter({ hasText: 'Forbes at Campus' }).waitFor();
  await stop.page.waitForURL(/stop=7117/);
  await stop.close();
}
