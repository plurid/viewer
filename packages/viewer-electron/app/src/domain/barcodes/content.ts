/**
 * WHAT A CODE HOLDS, read from its decoded text into fields a person can check. Nothing here opens
 * an address, joins a network or asks a server anything: a shortened link stays as it is written.
 */
import { countedText, tr } from '@/domain/language/text';
import type { CalendarTime } from '@/domain/previews/data/cards';
import { parseCalendar, parseContacts } from '@/domain/previews/data/cards';
import { shortcutFacts } from '@/domain/previews/data/shortcuts';

export const codeKinds = [
  'link',
  'email',
  'phone',
  'message',
  'place',
  'app-link',
  'wifi',
  'contact',
  'event',
  'one-time-password',
  'payment',
  'product',
  'text',
] as const;
export type CodeKind = (typeof codeKinds)[number];

export const codeKindLabels: Readonly<Record<CodeKind, string>> = {
  link: tr('Web link'),
  email: tr('Email address'),
  phone: tr('Phone number'),
  message: tr('Text message'),
  place: tr('Place'),
  'app-link': tr('App link'),
  wifi: tr('Wi-Fi network'),
  contact: tr('Contact'),
  event: tr('Calendar event'),
  'one-time-password': tr('Two-factor setup'),
  payment: tr('Payment slip'),
  product: tr('Product code'),
  text: tr('Text'),
};

export interface CodeField {
  label: string;
  value: string;
  /** A password or shared secret: masked until the person asks to see it. */
  secret?: true;
}
export interface CodeContent {
  kind: CodeKind;
  /** One line that names it. It never holds a secret. */
  summary: string;
  fields: CodeField[];
  /** An address Open may hand to the browser or the mail app. */
  address?: string;
  /** Why an address is shown and not offered to open. */
  refusal?: string;
  /** Facts to read before acting on it: a host in mixed scripts, a check digit that fails. */
  cautions: string[];
}

/** The decoder's names for the symbols it reads, as shown to a person. */
const symbologyLabels: Readonly<Record<string, string>> = {
  QR: tr('QR code'),
  MicroQR: tr('Micro QR code'),
  Aztec: 'Aztec',
  DataMatrix: 'Data Matrix',
  PDF417: 'PDF417',
  MicroPDF417: 'Micro PDF417',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCE: 'UPC-E',
  Code128: 'Code 128',
  Code39: 'Code 39',
  Code39Checksum: 'Code 39',
  Code39FullASCII: 'Code 39',
  Code39FullASCIIChecksum: 'Code 39',
  Code93: 'Code 93',
  Code93i: 'Code 93',
  ITF14: 'ITF-14',
  I2of5: 'Interleaved 2 of 5',
  I2of5Checksum: 'Interleaved 2 of 5',
  Codabar: 'Codabar',
  GS1DataBar: 'GS1 DataBar',
  GS1DataBarExpanded: 'GS1 DataBar Expanded',
  GS1DataBarLimited: 'GS1 DataBar Limited',
  MSIPlessey: 'MSI Plessey',
};
export const codeSymbologyLabel = (symbology: string): string =>
  symbologyLabels[symbology] ?? symbology;

/** Decoded text longer than this is shown as text and not read for fields. */
export const codeTextLimit = 8192;

const field = (label: string, value: string | undefined): CodeField[] =>
  value === undefined || value === '' ? [] : [{ label, value }];

/** One label of a host from its `xn--` form (RFC 3492), or undefined when it is not valid. */
function decodeLabel(label: string): string | undefined {
  if (!label.toLowerCase().startsWith('xn--')) return label;
  const input = label.slice(4);
  const split = input.lastIndexOf('-');
  const output = split > 0 ? Array.from(input.slice(0, split)) : [];
  let code = 128;
  let index = 0;
  let bias = 72;
  for (let position = split > 0 ? split + 1 : 0; position < input.length;) {
    const start = index;
    for (let weight = 1, step = 36; ; step += 36) {
      if (position >= input.length) return undefined;
      const char = input.charCodeAt(position++);
      const digit =
        char >= 0x30 && char <= 0x39
          ? char - 22
          : char >= 0x41 && char <= 0x5a
            ? char - 0x41
            : char >= 0x61 && char <= 0x7a
              ? char - 0x61
              : 36;
      if (digit >= 36) return undefined;
      index += digit * weight;
      const threshold = step <= bias ? 1 : step >= bias + 26 ? 26 : step - bias;
      if (digit < threshold) break;
      weight *= 36 - threshold;
    }
    const length = output.length + 1;
    let delta = start === 0 ? Math.floor((index - start) / 700) : (index - start) >> 1;
    delta += Math.floor(delta / length);
    let steps = 0;
    for (; delta > 455; steps += 36) delta = Math.floor(delta / 35);
    bias = steps + Math.floor((36 * delta) / (delta + 38));
    code += Math.floor(index / length);
    index %= length;
    if (code > 0x10ffff) return undefined;
    output.splice(index++, 0, String.fromCodePoint(code));
  }
  return output.join('');
}
/** A host as a browser's address bar would show it. */
export function hostInLetters(host: string): string {
  return host
    .split('.')
    .map((label) => decodeLabel(label) ?? label)
    .join('.');
}
const scripts: readonly [string, RegExp][] = [
  [tr('Latin'), /\p{Script=Latin}/u],
  [tr('Cyrillic'), /\p{Script=Cyrillic}/u],
  [tr('Greek'), /\p{Script=Greek}/u],
  [tr('Armenian'), /\p{Script=Armenian}/u],
  [tr('Cherokee'), /\p{Script=Cherokee}/u],
];
/** A label that mixes alphabets whose letters look alike can imitate another address. */
function mixedScripts(host: string): string | undefined {
  for (const label of host.split('.')) {
    const found = scripts.filter(([, pattern]) => pattern.test(label)).map(([name]) => name);
    if (found.length > 1)
      return tr('The host mixes {found} letters, which can imitate another address.', {
        found: found.join(' and '),
      });
  }
  return undefined;
}

function link(text: string, url: URL): CodeContent {
  const facts = shortcutFacts(text);
  const letters = hostInLetters(url.hostname);
  const cautions: string[] = [];
  const mixed = mixedScripts(letters);
  if (mixed) cautions.push(mixed);
  const query = [...url.searchParams].slice(0, 32);
  return {
    kind: 'link',
    summary: letters + (url.pathname === '/' ? '' : url.pathname),
    fields: [
      { label: tr('Address'), value: text },
      ...field(tr('Host'), letters),
      ...(letters !== url.hostname ? field(tr('Host as sent'), url.hostname) : []),
      ...field(tr('Path'), url.pathname === '/' ? '' : url.pathname),
      ...query.map(([name, value]) => ({ label: tr('Query: {name}', { name }), value })),
    ],
    ...(facts.refusal ? { refusal: facts.refusal } : { address: facts.url }),
    cautions,
  };
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function email(text: string, url: URL): CodeContent {
  const facts = shortcutFacts(text);
  const to = decoded(url.pathname);
  return {
    kind: 'email',
    summary: to,
    fields: [
      ...field('To', to),
      ...field(tr('Subject'), url.searchParams.get('subject') ?? undefined),
      ...field('Message', url.searchParams.get('body') ?? undefined),
    ],
    ...(facts.refusal ? { refusal: facts.refusal } : { address: facts.url }),
    cautions: [],
  };
}

const notOpened = (scheme: string) =>
  tr('Viewer opens web and email addresses only, not {scheme}.', { scheme });

function phone(text: string): CodeContent {
  const number = decoded(text.slice(text.indexOf(':') + 1));
  return {
    kind: 'phone',
    summary: number,
    fields: field(tr('Number'), number),
    refusal: notOpened('phone numbers'),
    cautions: [],
  };
}

/** `sms:+123?body=Hi`, `sms:+123:Hi` and `smsto:+123:Hi`. */
function message(text: string): CodeContent {
  const rest = text.slice(text.indexOf(':') + 1);
  const query = rest.indexOf('?');
  const colon = rest.indexOf(':');
  let number = rest;
  let body: string | undefined;
  if (query >= 0) {
    number = rest.slice(0, query);
    body = new URLSearchParams(rest.slice(query + 1)).get('body') ?? undefined;
  } else if (colon >= 0) {
    number = rest.slice(0, colon);
    body = rest.slice(colon + 1);
  }
  number = decoded(number);
  return {
    kind: 'message',
    summary: number,
    fields: [...field(tr('Number'), number), ...field('Message', body)],
    refusal: notOpened('text messages'),
    cautions: [],
  };
}

function place(text: string): CodeContent | undefined {
  const match =
    /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(-?\d+(?:\.\d+)?))?(?:[;?](.*))?$/i.exec(text);
  if (!match) return undefined;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return undefined;
  const label = match[4] ? new URLSearchParams(match[4]).get('q') : null;
  return {
    kind: 'place',
    summary: `${match[1]}, ${match[2]}`,
    fields: [
      { label: tr('Latitude'), value: match[1]! },
      { label: tr('Longitude'), value: match[2]! },
      ...field(tr('Altitude'), match[3] ? match[3] + ' m' : undefined),
      ...field(tr('Label'), label ?? undefined),
    ],
    refusal: notOpened('map coordinates'),
    cautions: [],
  };
}

function appLink(text: string, scheme: string): CodeContent {
  return {
    kind: 'app-link',
    summary: tr('{scheme} link', { scheme }),
    fields: [
      { label: tr('Scheme'), value: scheme },
      { label: tr('Link'), value: text },
    ],
    refusal: tr('This link belongs to an app ({scheme}). Viewer never opens app links.', {
      scheme,
    }),
    cautions: [],
  };
}

/** `K:value;` parts of a `WIFI:` or `MECARD:` code, a backslash keeping the character after it. */
function taggedParts(body: string): [string, string][] {
  const parts: [string, string][] = [];
  let key = '';
  let value = '';
  let inValue = false;
  for (let index = 0; index < body.length; index++) {
    const char = body[index]!;
    if (char === '\\' && index + 1 < body.length) {
      if (inValue) value += body[++index];
      else key += body[++index];
    } else if (char === ':' && !inValue) inValue = true;
    else if (char === ';') {
      if (inValue) parts.push([key.trim().toUpperCase(), value]);
      key = '';
      value = '';
      inValue = false;
    } else if (inValue) value += char;
    else key += char;
  }
  if (inValue && key) parts.push([key.trim().toUpperCase(), value]);
  return parts;
}

const wifiSecurity: Readonly<Record<string, string>> = {
  WPA: 'WPA',
  WPA2: 'WPA',
  'WPA/WPA2': 'WPA',
  SAE: 'WPA3',
  WPA3: 'WPA3',
  WEP: 'WEP',
  NOPASS: 'None',
  '': 'None',
};
const unquoted = (value: string) =>
  value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;

function wifi(text: string): CodeContent | undefined {
  const parts = new Map(taggedParts(text.slice(5)));
  const name = parts.get('S');
  if (name === undefined) return undefined;
  const type = (parts.get('T') ?? '').toUpperCase();
  const password = parts.get('P');
  const hidden = (parts.get('H') ?? '').toLowerCase() === 'true';
  const security = wifiSecurity[type] ?? type;
  const cautions: string[] = [];
  if (security === 'None')
    cautions.push(tr('This network has no password: others can read its traffic.'));
  if (security === 'WEP')
    cautions.push(tr('WEP security is broken: others can read this network’s traffic.'));
  return {
    kind: 'wifi',
    summary: unquoted(name),
    fields: [
      { label: tr('Network name'), value: unquoted(name) },
      { label: tr('Security'), value: tr(security) },
      ...(hidden ? [{ label: tr('Hidden network'), value: tr('Yes') }] : []),
      ...(password
        ? [{ label: tr('Password'), value: unquoted(password), secret: true as const }]
        : []),
    ],
    cautions,
  };
}

function mecard(text: string): CodeContent | undefined {
  const parts = taggedParts(text.slice(7));
  if (!parts.length) return undefined;
  const all = (key: string) => parts.filter(([name]) => name === key).map(([, value]) => value);
  // N is "family,given"
  const name = all('N')[0]
    ?.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .reverse()
    .join(' ');
  const fields: CodeField[] = [
    ...field(tr('Name'), name),
    ...field(tr('Organization'), all('ORG')[0]),
    ...all('TEL').flatMap((value) => field(tr('Phone'), value)),
    ...all('EMAIL').flatMap((value) => field(tr('Email'), value)),
    ...all('ADR').flatMap((value) =>
      field(
        tr('Address'),
        value
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .join(', '),
      ),
    ),
    ...all('URL').flatMap((value) => field(tr('Website'), value)),
    ...field(tr('Birthday'), all('BDAY')[0]),
    ...field(tr('Note'), all('NOTE')[0]),
  ];
  if (!fields.length) return undefined;
  return { kind: 'contact', summary: name || fields[0]!.value, fields, cautions: [] };
}

function contact(text: string): CodeContent | undefined {
  const person = parseContacts(text).contacts[0];
  if (!person) return undefined;
  const typed = (label: string, values: { value: string; types: string[]; label?: string }[]) =>
    values.map((item) => ({
      label: item.label ?? (item.types.length ? `${label} (${item.types.join(', ')})` : label),
      value: item.value.replaceAll('\n', ', '),
    }));
  const fields: CodeField[] = [
    ...field(tr('Name'), person.name),
    ...field(tr('Organization'), person.organization),
    ...field(tr('Title'), person.title),
    ...typed(tr('Phone'), person.phones),
    ...typed(tr('Email'), person.emails),
    ...typed(tr('Address'), person.addresses),
    ...field(tr('Note'), person.note),
  ];
  if (!fields.length) return undefined;
  return {
    kind: 'contact',
    summary: person.name || person.organization || fields[0]!.value,
    fields,
    cautions: [],
  };
}

const two = (value: number) => String(value).padStart(2, '0');
/** A calendar time as written, with its zone: no conversion to the Mac's own zone. */
function writtenTime(time: CalendarTime | undefined): string | undefined {
  if (!time) return undefined;
  const date = `${time.year}-${two(time.month)}-${two(time.day)}`;
  if (time.date) return date;
  const zone = time.utc ? ' UTC' : time.zone ? ' ' + time.zone : '';
  return `${date} ${two(time.hour)}:${two(time.minute)}${zone}`;
}

function event(text: string): CodeContent | undefined {
  const wrapped = /^BEGIN:VCALENDAR/i.test(text)
    ? text
    : 'BEGIN:VCALENDAR\r\n' + text + '\r\nEND:VCALENDAR';
  const first = parseCalendar(wrapped).events[0];
  if (!first) return undefined;
  return {
    kind: 'event',
    summary: first.summary || tr('Event'),
    fields: [
      ...field(tr('Summary'), first.summary),
      ...field(tr('Starts'), writtenTime(first.start)),
      ...field(tr('Ends'), writtenTime(first.end)),
      ...field(tr('Location'), first.location),
      ...field(tr('Notes'), first.description),
      ...field(tr('Organizer'), first.organizer),
      ...(first.repeats ? [{ label: tr('Repeats'), value: tr('Yes') }] : []),
    ],
    cautions: [],
  };
}

function oneTimePassword(url: URL, text: string): CodeContent | undefined {
  // `otpauth://totp/Issuer:account?secret=…`: the type is where a host would be
  const match = /^otpauth:\/\/(totp|hotp)\/([^?]*)/i.exec(text);
  if (!match) return undefined;
  const type = match[1]!.toLowerCase();
  const label = decoded(match[2]!);
  const colon = label.indexOf(':');
  const issuer = url.searchParams.get('issuer') ?? (colon >= 0 ? label.slice(0, colon) : undefined);
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  const secret = url.searchParams.get('secret');
  return {
    kind: 'one-time-password',
    summary: [issuer, account].filter(Boolean).join(': ') || tr('Two-factor setup'),
    fields: [
      { label: tr('Type'), value: type === 'totp' ? tr('Time-based') : tr('Counter-based') },
      ...field(tr('Issuer'), issuer?.trim()),
      ...field(tr('Account'), account),
      {
        label: tr('Algorithm'),
        value: (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase(),
      },
      { label: tr('Digits'), value: url.searchParams.get('digits') ?? '6' },
      type === 'totp'
        ? { label: tr('Period'), value: (url.searchParams.get('period') ?? '30') + ' s' }
        : { label: tr('Counter'), value: url.searchParams.get('counter') ?? '0' },
      ...(secret ? [{ label: tr('Secret'), value: secret, secret: true as const }] : []),
    ],
    refusal: tr('This sets up sign-in codes. Viewer shows it and opens nothing.'),
    cautions: [
      tr('Anyone who has this code can make your sign-in codes. Keep the picture private.'),
    ],
  };
}

/** ISO 13616: the letters and digits, rearranged, leave 1 when divided by 97. */
export function validIBAN(value: string): boolean {
  const iban = value.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  let rest = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    const digits = char >= 'A' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}
const groupedIBAN = (value: string) =>
  value
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1 ');
const ibanCaution = (iban: string) =>
  iban && !validIBAN(iban)
    ? [tr('The IBAN’s check digits do not match its other characters.')]
    : [];
const notVerified = tr('These fields are read from the code. No bank has confirmed them.');

/** The European Payments Council's credit transfer code: twelve lines at most. */
function epcPayment(lines: string[]): CodeContent | undefined {
  if (lines[0] !== 'BCD' || lines[3] !== 'SCT' || lines.length < 7) return undefined;
  const [, , , , bic, name, iban = '', amount = '', purpose, reference, remittance, note] = lines;
  const money = /^([A-Z]{3})(\d+(?:\.\d{1,2})?)$/.exec(amount.trim());
  return {
    kind: 'payment',
    summary: [name, money ? `${money[2]} ${money[1]}` : ''].filter(Boolean).join(', '),
    fields: [
      ...field(tr('Beneficiary'), name),
      ...field('IBAN', groupedIBAN(iban)),
      ...field('BIC', bic),
      ...field(tr('Amount'), money ? money[2] : undefined),
      ...field(tr('Currency'), money ? money[1] : undefined),
      ...field(tr('Purpose'), purpose),
      ...field(tr('Reference'), reference),
      ...field('Message', remittance),
      ...field(tr('Note'), note),
    ],
    cautions: [...ibanCaution(iban), notVerified],
  };
}

/** The Swiss QR-bill: one value a line, in a fixed order. */
function swissPayment(lines: string[]): CodeContent | undefined {
  if (lines[0] !== 'SPC' || lines.length < 31) return undefined;
  const iban = lines[3] ?? '';
  const party = (start: number) =>
    [lines[start + 1], lines[start + 2], lines[start + 3], lines[start + 4], lines[start + 5]]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(', ') + (lines[start + 6]?.trim() ? ' (' + lines[start + 6]!.trim() + ')' : '');
  const creditor = party(4);
  const debtor = party(20);
  const amount = lines[18]?.trim();
  const currency = lines[19]?.trim();
  return {
    kind: 'payment',
    summary: [lines[5]?.trim(), amount ? `${amount} ${currency}` : ''].filter(Boolean).join(', '),
    fields: [
      ...field(tr('Beneficiary'), creditor),
      ...field('IBAN', groupedIBAN(iban)),
      ...field(tr('Amount'), amount),
      ...field(tr('Currency'), currency),
      ...field(tr('Payer'), debtor),
      ...field(tr('Reference'), lines[28]?.trim()),
      ...field('Message', lines[29]?.trim()),
    ],
    cautions: [...ibanCaution(iban), notVerified],
  };
}

/** The last digit of an EAN, UPC or GTIN: weights 3 and 1 from the right. */
export function validCheckDigit(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  for (let index = 0; index < digits.length - 1; index++)
    sum += Number(digits[digits.length - 2 - index]) * (index % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

const applicationIdentifiers: Readonly<Record<string, string>> = {
  '00': tr('Shipping container (SSCC)'),
  '01': 'GTIN',
  '10': 'Batch',
  '11': tr('Produced'),
  '13': tr('Packed'),
  '15': tr('Best before'),
  '17': tr('Expires'),
  '21': tr('Serial number'),
  '30': tr('Count'),
  '37': tr('Units'),
  '400': tr('Order number'),
  '414': tr('Location (GLN)'),
};
const sixDigitDate = (value: string) =>
  /^\d{6}$/.test(value)
    ? `20${value.slice(0, 2)}-${value.slice(2, 4)}` +
      (value.slice(4) === '00' ? '' : '-' + value.slice(4))
    : value;

/** GS1 element strings in their printed form: `(01)09501101530003(17)261231(10)AB-123`. */
function gs1(text: string): CodeContent | undefined {
  const parts = [...text.matchAll(/\((\d{2,4})\)([^(]+)/g)];
  if (!parts.length || parts.map((part) => part[0]).join('') !== text) return undefined;
  const cautions: string[] = [];
  const fields = parts.map(([, identifier, value]) => {
    if ((identifier === '01' || identifier === '00') && !validCheckDigit(value!))
      cautions.push(tr('The check digit of ({identifier}) does not match.', { identifier }));
    const dated = ['11', '13', '15', '17'].includes(identifier!);
    return {
      label: applicationIdentifiers[identifier!] ?? `(${identifier})`,
      value: dated ? sixDigitDate(value!) : value!,
    };
  });
  const gtin = parts.find((part) => part[1] === '01')?.[2];
  return {
    kind: 'product',
    summary: gtin ? tr('GTIN {gtin}', { gtin }) : fields[0]!.value,
    fields,
    cautions,
  };
}

const retailSymbologies: Readonly<Record<string, string>> = {
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCE: 'UPC-E',
  ITF14: 'ITF-14',
};
function retail(text: string, symbology: string | undefined): CodeContent | undefined {
  const name = symbology ? retailSymbologies[symbology] : undefined;
  if (!name || !/^\d{6,14}$/.test(text)) return undefined;
  const book = name === 'EAN-13' && /^97[89]/.test(text);
  // UPC-E prints six to eight digits; its check digit belongs to the expanded number
  const checked = name !== 'UPC-E';
  return {
    kind: 'product',
    summary: (book ? 'ISBN ' : name + ' ') + text,
    fields: [
      { label: book ? tr('ISBN') : tr('Number'), value: text },
      { label: tr('Symbology'), value: name },
      ...(book ? [{ label: tr('Kind'), value: 'Book' }] : []),
    ],
    cautions:
      checked && !validCheckDigit(text) ? [tr('The check digit does not match the number.')] : [],
  };
}

function plain(text: string): CodeContent {
  const bytes = new TextEncoder().encode(text).length;
  const characters = Array.from(text).length;
  let json = false;
  if (/^\s*[[{]/.test(text))
    try {
      JSON.parse(text);
      json = true;
    } catch {
      // not JSON: shown as text
    }
  const firstLine = text.trim().split(/\r?\n/, 1)[0] ?? '';
  return {
    kind: 'text',
    summary: firstLine.length > 80 ? firstLine.slice(0, 79) + '…' : firstLine || tr('Empty'),
    fields: [
      { label: json ? tr('JSON') : tr('Text'), value: text },
      {
        label: tr('Length'),
        value:
          countedText(characters, '{count} character', '{count} characters') +
          (bytes !== characters ? `, ${countedText(bytes, '{count} byte', '{count} bytes')}` : ''),
      },
    ],
    cautions: [],
  };
}

/**
 * The fields of a decoded code. `symbology` is the decoder's name for the symbol, such as `QR`
 * or `EAN13`; retail numbers are read as products only from their own symbols.
 */
export function readCodeContent(text: string, symbology?: string): CodeContent {
  if (text.length > codeTextLimit) return plain(text);
  const trimmed = text.trim();
  const upper = trimmed.slice(0, 16).toUpperCase();
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim());
  const structured =
    (upper.startsWith('WIFI:') && wifi(trimmed)) ||
    (upper.startsWith('MECARD:') && mecard(trimmed)) ||
    (upper.startsWith('BEGIN:VCARD') && contact(trimmed)) ||
    ((upper.startsWith('BEGIN:VCALENDAR') || upper.startsWith('BEGIN:VEVENT')) && event(trimmed)) ||
    (upper.startsWith('GEO:') && place(trimmed)) ||
    epcPayment(lines) ||
    swissPayment(trimmed.split(/\r?\n/)) ||
    gs1(trimmed) ||
    retail(trimmed, symbology);
  if (structured) return structured;
  if (/^(?:tel):/i.test(trimmed)) return phone(trimmed);
  if (/^(?:sms|smsto):/i.test(trimmed)) return message(trimmed);
  // a scheme, then anything without spaces: one address and nothing else
  const scheme = /^([a-z][a-z0-9+.-]{1,31}):\S+$/i.exec(trimmed)?.[1]?.toLowerCase();
  if (!scheme) return plain(text);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return plain(text);
  }
  if (scheme === 'http' || scheme === 'https')
    return url.hostname ? link(trimmed, url) : plain(text);
  if (scheme === 'mailto') return email(trimmed, url);
  if (scheme === 'otpauth') return oneTimePassword(url, trimmed) ?? appLink(trimmed, scheme);
  return appLink(trimmed, scheme);
}

/** The same content with every secret replaced: for a log, a report or a reader that is not the
 * person. */
export function withoutSecrets(content: CodeContent): CodeContent {
  return {
    ...content,
    fields: content.fields.map((item) => (item.secret ? { ...item, value: '[hidden]' } : item)),
  };
}

/** Text for the clipboard: one `Label: value` line a field, secrets left out. */
export function codeFieldsText(content: CodeContent): string {
  return content.fields
    .filter((item) => !item.secret)
    .map((item) => `${item.label}: ${item.value}`)
    .join('\n');
}

const wifiEscaped = (value: string) => value.replace(/([\\;,:"])/g, '\\$1');
export const wifiSecurities = ['WPA', 'WEP', 'nopass'] as const;
export type WifiSecurity = (typeof wifiSecurities)[number];
export const wifiSecurityLabels: Readonly<Record<WifiSecurity, string>> = {
  WPA: tr('WPA or WPA2'),
  WEP: 'WEP',
  nopass: tr('No password'),
};
export interface WifiCard {
  name: string;
  security: WifiSecurity;
  password: string;
  hidden: boolean;
}
/** The text of a Wi-Fi code, its special characters escaped. */
export function wifiCodeText(card: WifiCard): string {
  const password = card.security === 'nopass' ? '' : `P:${wifiEscaped(card.password)};`;
  return (
    `WIFI:T:${card.security};S:${wifiEscaped(card.name)};${password}` +
    (card.hidden ? 'H:true;' : '') +
    ';'
  );
}
