/**
 * Wait until the fixture map draws a place where nothing covers it. The page
 * itself moves the map; this only projects the place the way tiles are drawn.
 */
export async function waitUntilVisible(page, place, what) {
  const cover = () =>
    page.evaluate(({ lat, lng }) => {
      const map = document.getElementById('map');
      const box = map.getBoundingClientRect();
      const center = JSON.parse(map.dataset.mapCenter);
      const scale = 256 * 2 ** Number(map.dataset.zoom);
      const y = (value) =>
        (1 -
          Math.log(Math.tan(Math.PI / 4 + (value * Math.PI) / 360)) / Math.PI) /
        2;
      const left =
        box.left + box.width / 2 + ((lng - center.lng) / 360) * scale;
      const top = box.top + box.height / 2 + (y(lat) - y(center.lat)) * scale;
      // The whole marker, not only its middle.
      for (const offset of [-10, 0, 10]) {
        const hit = document.elementFromPoint(left, top + offset);
        if (!hit?.closest('#map'))
          return `${hit?.className || hit?.tagName || 'nothing'} at ${Math.round(left)},${Math.round(top + offset)}`;
      }
      return '';
    }, place);
  let covered = await cover();
  for (let i = 0; covered && i < 25; i++) {
    await page.waitForTimeout(100);
    covered = await cover();
  }
  if (covered) throw Error(`${what} is hidden: ${covered}`);
}
