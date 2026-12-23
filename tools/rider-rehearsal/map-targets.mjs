import assert from 'node:assert/strict';

const targets = {
  route: ['#bell-btn'],
  home: ['#explore-btn', '#recenter-btn', '#map-menu-btn'],
  stop: [
    '.map-popup__directions-btn',
    '.map-popup__save-stop',
    '.map-popup__share-stop'
  ],
  bus: [
    '.map-popup__action-btn--report',
    '.map-popup__action-btn--check',
    '.map-popup__action-btn--follow'
  ]
};

// A normal Playwright click scrolls partially clipped controls into view.
// Check the very first layout before a rider has deliberately scrolled.
export async function verifyMapTargets(page, scene, capture) {
  const initial = page.viewportSize();
  const hasSize = (size) =>
    page.viewportSize().width === size.width &&
    page.viewportSize().height === size.height;
  const sizes =
    initial.width > 768
      ? [initial]
      : [initial, { width: 320, height: 568 }, { width: 390, height: 844 }];
  try {
    for (const size of sizes) {
      if (!hasSize(size)) await page.setViewportSize(size);
      await page.evaluate(async () => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
        const card = document.getElementById('map-popup');
        await Promise.allSettled(
          (card?.getAnimations() ?? []).map((animation) => animation.finished)
        );
      });
      if (initial.width !== size.width) await capture(scene + '-' + size.width);
      const problems = await page.evaluate((selectors) => {
        const failures = [];
        const popup = document.getElementById('map-popup');
        if (popup && popup.scrollWidth > popup.clientWidth + 1)
          failures.push(
            'card width ' + popup.scrollWidth + ' > ' + popup.clientWidth
          );
        if (document.querySelector('link[href*="fonts.googleapis.com"]'))
          failures.push('blocking external font');
        if (popup) {
          const left = popup
            .querySelector('.map-popup__minimize')
            ?.getBoundingClientRect();
          const right = popup
            .querySelector('.map-popup__close')
            ?.getBoundingClientRect();
          if (left && right && left.right > right.left + 0.01)
            failures.push('overlapping minimize and close');
          for (const button of popup.querySelectorAll(
            '.map-popup__minimize,.map-popup__close'
          )) {
            const box = button.getBoundingClientRect();
            if (box.width < 44 || box.height < 44)
              failures.push('undersized ' + button.className);
            const hit = document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2
            );
            if (!button.contains(hit))
              failures.push(
                'covered ' + button.className + ' by ' + hit?.className
              );
          }
        }
        for (const selector of selectors) {
          const button = document.querySelector(selector);
          const svg = button?.querySelector('svg.map-icon[aria-hidden="true"]');
          if (
            !svg ||
            svg.getBoundingClientRect().width < 14 ||
            !svg.querySelector('path')?.getTotalLength()
          ) {
            failures.push('missing icon ' + selector);
            continue;
          }
          const label =
            button.getAttribute('aria-label') || button.textContent.trim();
          if (!label) failures.push('no name ' + selector);
          const box = button.getBoundingClientRect();
          if (box.width < 43.99 || box.height < 43.99)
            failures.push('small target ' + selector);
          if (
            box.left < 0 ||
            box.right > innerWidth ||
            box.top < 0 ||
            box.bottom > innerHeight ||
            button.scrollWidth > button.clientWidth + 1
          )
            failures.push(
              'overflow ' + selector + ' at ' + Math.round(box.right)
            );
          const hit = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2
          );
          if (!button.contains(hit))
            failures.push('covered ' + selector + ' by ' + hit?.className);
        }
        return failures;
      }, targets[scene]);
      assert.deepEqual(
        problems,
        [],
        scene + ' at ' + size.width + 'px: ' + problems.join(', ')
      );
    }
  } finally {
    if (!hasSize(initial)) await page.setViewportSize(initial);
  }
}
