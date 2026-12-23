/** Pick the stronger black/white contrast using WCAG relative luminance.
 * Only opaque CSS hex colours are allowed in badge markup. */
export function routeBadgeColors(value: string | undefined) {
  const backgroundColor =
    typeof value === 'string' && /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value)
      ? value
      : '#526276';
  const hex =
    backgroundColor.length === 4
      ? backgroundColor.slice(1).replace(/./g, '$&$&')
      : backgroundColor.slice(1);
  function linear(start: number): number {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  }
  const luminance =
    0.2126 * linear(0) + 0.7152 * linear(2) + 0.0722 * linear(4);
  const black = (luminance + 0.05) / 0.05;
  const white = 1.05 / (luminance + 0.05);
  return { backgroundColor, color: black >= white ? '#000000' : '#ffffff' };
}

export function routeBadgeStyle(value: string | undefined): string {
  const { backgroundColor, color } = routeBadgeColors(value);
  return `background-color:${backgroundColor};color:${color}`;
}
