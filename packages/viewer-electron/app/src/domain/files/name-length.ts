const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const limit = 255;

function units(name: string, platform: string) {
  return platform === 'win32' ? name.length : encoder.encode(name).byteLength;
}

/** One path component, including any series number and extension. */
export function nameLengthError(name: string, platform: string): string {
  if (units(name, platform) <= limit) return '';
  return platform === 'win32'
    ? 'Keep the file name within 255 characters.'
    : 'Keep the file name within 255 bytes.';
}

/** Make room for a generated suffix without splitting a visible character. */
export function suffixedName(stem: string, suffix: string, platform: string): string {
  let available = limit - units(suffix, platform);
  if (units(stem, platform) <= available) return stem + suffix;
  let prefix = '';
  for (const { segment } of graphemes.segment(stem)) {
    available -= units(segment, platform);
    if (available < 0) break;
    prefix += segment;
  }
  return (prefix.trimEnd() || 'Item') + suffix;
}
