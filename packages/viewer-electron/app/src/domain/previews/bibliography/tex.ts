const marks: Record<string, string> = {
  "'": '\u0301',
  '"': '\u0308',
  '^': '\u0302',
  '~': '\u0303',
  '=': '\u0304',
  '.': '\u0307',
  v: '\u030c',
  c: '\u0327',
  u: '\u0306',
  H: '\u030b',
  k: '\u0328',
  r: '\u030a',
  b: '\u0331',
  d: '\u0323',
  '\x60': '\u0300',
};

const letters: Record<string, string> = {
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  ss: 'ß',
  O: 'Ø',
  o: 'ø',
  aa: 'å',
  AA: 'Å',
  l: 'ł',
  L: 'Ł',
  i: 'ı',
  j: 'ȷ',
  dh: 'ð',
  DH: 'Ð',
  th: 'þ',
  TH: 'Þ',
};

/** Decode common accents and letters without evaluating arbitrary TeX commands. */
export function display(value: string) {
  return value
    .replace(
      /\\(["'^~=\x60.]|[vcuHkrbd](?![A-Za-z]))\s*(?:\{(\\?[A-Za-z])\}|(\\?[A-Za-z]))/g,
      (match, mark: string, grouped: string | undefined, plain: string, at: number) => {
        if (
          mark === '"' &&
          !grouped &&
          !/[{a-z]/i.test(value[at - 1] ?? '') &&
          /[a-z]/i.test(value[at + match.length] ?? '')
        )
          return match;
        return (grouped ?? plain).replace(/^\\/, '') + marks[mark];
      },
    )
    .replace(/\\([a-zA-Z]+)|\\([{}&%_$#])|[{}]/g, (match, command?: string, escaped?: string) =>
      command ? (Object.hasOwn(letters, command) ? letters[command]! : match) : (escaped ?? ''),
    )
    .replace(/\s+/g, ' ')
    .normalize('NFC')
    .trim();
}

export function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
