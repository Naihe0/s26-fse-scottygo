import assert from 'node:assert/strict';

/** Keep a notice for the ride, follow its map link, then return and re-read it. */
export async function rehearseReadingList({ page, fixture }) {
  const more = page.locator('#notif-more-options');
  if (await more.getAttribute('open') !== null) await more.locator('summary').click();
  await page.locator('main.content').evaluate(el => { el.scrollTop = 0; });
  const card = page.locator('.notif-card[data-key="alert:61C-test"]');
  await card.waitFor();
  const top = (await card.boundingBox()).y;
  assert.ok(top < (await page.evaluate(() => innerHeight)) - 80, `First notice below usable first screen: ${top}`);
  // One tap opens the notice where it is, and marks it as read.
  const row = card.locator('[data-action="open"]');
  assert.ok((await row.boundingBox()).height >= 44, 'A notice row is a full touch target');
  assert.equal(await card.getAttribute('data-read'), 'false');
  await row.click();
  assert.notEqual(await card.locator('.notif-details').getAttribute('open'), null);
  assert.equal(await card.getAttribute('data-read'), 'true');
  await card.getByRole('button', { name: 'Save update to reading list' }).click();
  await page.locator('#notif-reading-list').click();
  assert.equal(await page.locator('.notif-card').count(), 1);
  assert.equal(await card.locator('.notif-saved-copy').count(), 0);
  if (await card.locator('.notif-window').getAttribute('open') === null)
    await card.locator('.notif-window summary').click();
  const mapLink = card.getByRole('link', { name: 'View Route 61C on map', exact: true });
  // On a short phone the link can sit under the section bar; measure where the
  // rider is when they tap it, after any scroll needed to reach it.
  await mapLink.scrollIntoViewIfNeeded();
  const offset = await card.evaluate(el => el.getBoundingClientRect().top);
  await mapLink.click();
  // The map container exists before its route loads. Going back that early
  // cancels the vehicle request in WebKit and never verifies the saved link.
  await page.waitForURL(/r=61C/);
  await page.locator('#map[data-last-bus-marker="Bus 4100"]').waitFor();
  await page.goBack({ waitUntil: 'domcontentloaded' });
  await card.waitFor();
  assert.equal(await page.locator('#notif-reading-list').getAttribute('aria-pressed'), 'true');
  assert.notEqual(await card.locator('.notif-window').getAttribute('open'), null);
  assert.ok(Math.abs(await card.evaluate(el => el.getBoundingClientRect().top) - offset) < 3);
  // A reload cannot rely on BFCache retaining the old DOM.
  await page.reload();
  await card.waitFor();
  assert.equal(await page.locator('#notif-reading-list').getAttribute('aria-pressed'), 'true');
  assert.notEqual(await card.locator('.notif-window').getAttribute('open'), null);
  fixture.events.hideAgencyAlerts = true;
  await page.locator('#notif-refresh').click();
  await card.getByText(/Saved copy · No longer in the current feed/).waitFor();
  assert.equal(await page.locator('.notif-card').count(), 1);
  await card.getByRole('button', { name: 'Remove from reading list' }).click();
  await page.getByText(/Your reading list is empty/).waitFor();
  fixture.events.hideAgencyAlerts = false;
  await page.locator('#notif-reading-list').click();
  await page.locator('#notif-refresh').click();
  await card.waitFor();
}
