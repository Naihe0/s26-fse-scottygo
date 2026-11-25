/**
 * The map keeps occasional tools in two menus: filters and map options beside
 * search, and Explore at the bottom. Riders open the menu first, as here.
 */
const MENUS = {
  map: '#map-menu-btn',
  explore: '#explore-btn'
};

/** Click a control, opening the menu that holds it when it is not on screen. */
export async function openFromMenu(page, menu, selector) {
  const target = page.locator(selector);
  if (!(await target.isVisible())) {
    const toggle = page.locator(MENUS[menu]);
    // On phones a card takes the bottom edge; putting it away brings Explore back.
    if (!(await toggle.isVisible())) {
      const minimize = page.locator('#map-popup .map-popup__minimize');
      await ((await minimize.count())
        ? minimize
        : page.locator('#map-popup .map-popup__close')
      ).click();
    }
    await toggle.click();
  }
  await target.click();
}

/** Zoom with the map button, or with the menu row on phones. */
export async function zoomMap(page, direction) {
  const button = page.locator(`#zoom-${direction}-btn`);
  if (await button.isVisible()) return button.click();
  const name = direction === 'in' ? 'zoomIn' : 'zoomOut';
  await openFromMenu(page, 'map', `[data-zoom="${name}"]`);
}
