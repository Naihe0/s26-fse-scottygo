import assert from 'node:assert/strict';

/** Choose a route, see when it next leaves near here, and go to that stop. */
export async function rehearseRouteCard({ page }) {
  await page.locator('#transit-search-input').fill('61C');
  await page
    .locator('transit-search')
    .locator('[data-route-id="61C"]')
    .first()
    .click();
  const card = page.locator('#map-popup');
  await card.locator('.route-info__actions').waitFor();
  const departure = card.locator('route-departures button').first();
  await departure
    .getByText(/\d min/)
    .first()
    .waitFor();
  // The bus 3 minutes away cannot be caught on foot, the next one can.
  assert.match(
    await departure.innerText(),
    /To McKeesport[\s\S]*8 min[\s\S]*Forbes at Campus/
  );
  const { height } = await departure.boundingBox();
  assert.ok(height >= 44, 'A departure is a full touch target');
  await card.getByText('Service days and hours').click();
  assert.match(
    await card.locator('.route-info__hours').innerText(),
    /To McKeesport\s+5:15 AM – 11:45 PM/
  );
  await departure.click();
  await page.locator('.stop-arrival-board').waitFor();
  assert.match(
    await card.locator('.map-popup__title').innerText(),
    /Forbes at Campus/
  );
}
