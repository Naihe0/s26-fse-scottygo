/** @jest-environment jsdom */
import {
  routeBadgeColors,
  routeBadgeStyle
} from '../../client/scripts/utils/route-badge';

test.each([
  ['#1e90ff', '#000000'],
  ['#5f9ea0', '#000000'],
  ['#00ffff', '#000000'],
  ['#66cdaa', '#000000'],
  ['#C41230', '#ffffff'],
  ['#fff', '#000000'],
  ['#000', '#ffffff'],
  ['#777777', '#000000'],
  ['#757575', '#ffffff']
])('route badge preserves %s and chooses the clearer text', (value, color) => {
  expect(routeBadgeColors(value)).toEqual({ backgroundColor: value, color });
  const span = document.createElement('span');
  span.setAttribute('style', routeBadgeStyle(value));
  expect(span.style.color).toBe(
    color === '#000000' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)'
  );
});

test('invalid and transparent badge colours fall back to an opaque pair', () => {
  for (const value of [
    undefined,
    '',
    'blue',
    '#abcd',
    '#01020380',
    '#123;display:none',
    '#010203"'
  ]) {
    expect(routeBadgeColors(value)).toEqual({
      backgroundColor: '#526276',
      color: '#ffffff'
    });
    expect(routeBadgeStyle(value)).toBe(
      'background-color:#526276;color:#ffffff'
    );
  }
});

test('every shorthand RGB route colour meets the 4.5 minimum without rounding', () => {
  const channel = (i: number) =>
    i === 0 ? 0 : ((i / 15 + 0.055) / 1.055) ** 2.4;
  let minimum = 21;
  for (let i = 0; i < 4096; i++) {
    const { color } = routeBadgeColors('#' + i.toString(16).padStart(3, '0'));
    const luminance =
      0.2126 * channel(i >> 8) +
      0.7152 * channel((i >> 4) & 15) +
      0.0722 * channel(i & 15);
    const contrast =
      color === '#ffffff'
        ? 1.05 / (luminance + 0.05)
        : (luminance + 0.05) / 0.05;
    minimum = Math.min(minimum, contrast);
  }
  expect(minimum).toBeGreaterThanOrEqual(4.5);
});
