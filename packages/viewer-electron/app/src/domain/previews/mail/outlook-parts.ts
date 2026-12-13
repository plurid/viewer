import type { MimeField, MimePart } from './mime';

const codePages: Readonly<Record<number, string>> = {
  65001: 'utf-8',
  1200: 'utf-16le',
  1201: 'utf-16be',
  20127: 'us-ascii',
  50220: 'iso-2022-jp',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
};

export function charset(id: number | undefined): string | undefined {
  if (!id) return undefined;
  if (id >= 28591 && id <= 28606) return 'iso-8859-' + (id - 28590);
  return codePages[id] ?? 'windows-' + id;
}

/** Older writers can omit the message code page and still declare a different encoding for
 * HTML. Use the Windows language of the original fields when it has a known legacy code page. */
export function fieldCharset(locale: number | undefined, internet: number | undefined) {
  const language = (locale ?? 0) & 0x3ff;
  if ([6, 7, 9, 10, 11, 12, 15, 16, 19, 20, 22, 29].includes(language)) return 'windows-1252';
  if ([2, 25, 34, 35].includes(language)) return 'windows-1251';
  if ([5, 14, 21, 24, 27, 36].includes(language)) return 'windows-1250';
  if (language === 4) return locale === 0x0804 || locale === 0x1004 ? 'gbk' : 'big5';
  if (language === 17) return 'shift_jis';
  if (language === 18) return 'euc-kr';
  return internet === 65001 ? undefined : charset(internet);
}

function part(type: string, body: Uint8Array = new Uint8Array()): MimePart {
  return {
    type,
    body,
    fields: [],
    children: [],
    parameters: {},
    disposition: '',
    dispositionParameters: {},
    encoding: '',
  };
}

export function address(name: string, email: string) {
  if (!email || (name && !email.includes('@'))) return name;
  return !name || email === name ? email : name + ' <' + email + '>';
}

export function messageParts(fields: MimeField[], plain: string, html: string) {
  const root = part('multipart/mixed');
  root.fields = fields;
  const body = part('multipart/alternative');
  const encoder = new TextEncoder();
  if (plain) body.children.push(part('text/plain', encoder.encode(plain)));
  if (html) body.children.push(part('text/html', encoder.encode(html)));
  root.children.push(body.children.length ? body : part('text/plain'));

  return root;
}

export function filePart(name: string, type: string, data: Uint8Array, contentID?: string) {
  const mime = type.split(';')[0]!.trim().toLowerCase();
  const item = part(/^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : 'application/octet-stream', data);
  item.disposition = 'attachment';

  item.dispositionParameters = { filename: name };
  item.id = contentID?.replace(/^<|>$/g, '') || undefined;
  return item;
}
