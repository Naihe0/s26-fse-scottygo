import assert from 'node:assert/strict';

/** The next bus on the idle map: its room, its words and the way back. */
export async function rehearseNextBus(page, capture) {
  const chip = page.locator('.next-bus');
  await chip.waitFor();
  assert.match(
    await chip.innerText(),
    /Next bus near you:[\s\S]*61C[\s\S]*McKeesport[\s\S]*\d+ min[\s\S]*from Forbes at Campus/
  );
  await capture('next-bus');
  const initial = page.viewportSize();
  const sizes =
    initial.width > 768
      ? [initial]
      : [initial, { width: 320, height: 568 }, { width: 852, height: 393 }];
  try {
    for (const size of sizes) {
      await page.setViewportSize(size);
      const problems = await page.evaluate(async () => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
        const box = (selector) =>
          document.querySelector(selector).getBoundingClientRect();
        const chip = box('.next-bus');
        const failures = [];
        if (chip.height < 44 || chip.width < 100) failures.push('small target');
        if (chip.left < box('#explore-btn').right) failures.push('on Explore');
        if (chip.right > box('#recenter-btn').left)
          failures.push('on the location button');
        const time = box('.next-bus time');
        if (time.right > chip.right) failures.push('time cut off');
        return failures;
      });
      assert.deepEqual(problems, [], `${size.width}px: ${problems.join(', ')}`);
    }
  } finally {
    await page.setViewportSize(initial);
  }
  // A card has the space while it is open, so the chip waits behind it.
  await chip.click();
  const near = page.locator('nearby-stops-panel dialog[open]');
  await near.locator('[data-stop-id]').first().waitFor();
  await page.keyboard.press('Escape');
  await near.waitFor({ state: 'hidden' });
  assert.ok(
    await chip.evaluate((button) => button === document.activeElement),
    'Closing Near me returns to the chip'
  );
}
