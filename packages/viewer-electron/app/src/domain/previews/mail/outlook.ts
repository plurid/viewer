import type { CompoundStorage } from '@/domain/previews/data/compound';
import { readCompound } from '@/domain/previews/data/compound';
import { mailListLimits } from './formats';
import type { MimeField } from './mime';
import { address, charset, fieldCharset, filePart, messageParts } from './outlook-parts';
import type { MailMessage, ParsedMail } from './message';
import { messageText, readMessage } from './message';
import { decodeText } from './mime';

/** Fixed values occupy the last eight bytes of a property entry. Variable values live in
 * separate streams named by their tag. */
function properties(folder: CompoundStorage, start: 8 | 24 | 32 = 8, inherited?: string) {
  const streams = new Map(
    Array.from(folder.streams, ([name, value]) => [name.toUpperCase(), value]),
  );
  const data = streams.get('__PROPERTIES_VERSION1.0');
  const fixed = new Map<number, DataView>();
  if (data) {
    if (data.length < start || (data.length - start) % 16)
      throw new Error('The Outlook property list is incomplete.');
    if (data.length > 65536 * 16 + start)
      throw new Error('This Outlook message has too many properties.');
    const table = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let at = start; at < data.length; at += 16) {
      fixed.set(table.getUint32(at, true), new DataView(data.buffer, data.byteOffset + at + 8, 8));
    }
  }
  const number = (id: number) => fixed.get(id * 65536 + 3)?.getUint32(0, true);
  const time = (id: number) => {
    const ticks = fixed.get(id * 65536 + 0x40)?.getBigUint64(0, true);
    return ticks ? new Date(Number(ticks / 10000n) - 11644473600000).toUTCString() : '';
  };
  const page = charset(number(0x3ffd)) ?? inherited ?? fieldCharset(number(0x3ff1), number(0x3fde));
  const htmlPage = charset(number(0x3fde)) ?? page;
  const value = (tag: string) => streams.get('__SUBSTG1.0_' + tag);
  const string = (id: string, encoding = page, maximum = 8192) => {
    const wide = value(id + '001F');
    const data = wide ?? value(id + '001E');
    return data
      ? decodeText(data.subarray(0, maximum), wide ? 'utf-16le' : encoding).replace(/\0+$/, '')
      : '';
  };
  const binary = (id: string) => value(id + '0102');
  return { present: !!data, string, binary, number, time, page, htmlPage };
}

function header(folder: CompoundStorage, message: ReturnType<typeof properties>): MimeField[] {
  const recipients = new Map<number, string[]>();
  for (const [name, storage] of folder.storages) {
    if (!/^__recip_version1\.0_#[a-f0-9]{8}$/i.test(name)) continue;
    const person = properties(storage, 8, message.page);
    const kind = person.number(0x0c15);
    if (kind !== 1 && kind !== 2) continue;
    const group = recipients.get(kind) ?? [];
    const value = address(person.string('3001'), person.string('39FE') || person.string('3003'));
    if (value) group.push(value);
    recipients.set(kind, group);
  }
  const sender = address(
    message.string('0C1A') || message.string('0042'),
    message.string('5D01') || message.string('0C1F') || message.string('0065'),
  );
  return [
    { name: 'subject', value: message.string('0037') || message.string('0E1D') },
    { name: 'from', value: sender },
    { name: 'to', value: recipients.get(1)?.join(', ') || message.string('0E04') },
    { name: 'cc', value: recipients.get(2)?.join(', ') || message.string('0E03') },
    { name: 'date', value: message.time(0x0039) || message.time(0x0e06) },
  ];
}

function contents(folder: CompoundStorage, message: ReturnType<typeof properties>): ParsedMail {
  if (!message.present)
    throw new Error('This compound document has no Outlook message properties.');
  const plain = message.string('1000', message.page, 4_000_000);
  const raw = message.binary('1013');
  const html = raw
    ? decodeText(raw, message.htmlPage).replace(/\0+$/, '')
    : message.string('1013', message.htmlPage, 16_000_000);
  const root = messageParts(header(folder, message), plain, html);
  const richTextOnly = !plain && !html && !!message.binary('1009');
  return {
    root,
    limited: richTextOnly,
    warning: richTextOnly
      ? 'The message body is only available as compressed rich text.'
      : undefined,
  };
}

function attachedMessage(folder: CompoundStorage, inherited?: string): MailMessage {
  const source = contents(folder, properties(folder, 24, inherited));
  const child = readMessage(source);
  const text = messageText(source);
  const hasFiles = Array.from(folder.storages.keys()).some((name) =>
    /^__attach_version1\.0_/i.test(name),
  );
  return {
    ...child,
    html: false,
    text: text.slice(0, 100000),
    limited: child.limited || text.length > 100000 || hasFiles,
    warning:
      child.warning ??
      (hasFiles ? 'Further attachments inside this message are omitted.' : undefined),
  };
}

/** MS-OXMSG messages use the same body, inline image, search and attachment rules as MIME mail.
 * Only attachments stored as bytes can be saved. Referenced files are never opened. */
export function outlookMessage(bytes: Uint8Array): ParsedMail {
  const folder = readCompound(bytes);
  const message = properties(folder, 32);
  const parsed = contents(folder, message);
  const attached: MailMessage[] = [];
  const warnings = new Set<string>();
  if (parsed.warning) warnings.add(parsed.warning);
  const attachments = Array.from(folder.storages)
    .filter(([name]) => /^__attach_version1\.0_#[a-f0-9]{8}$/i.test(name))
    .sort(([a], [b]) => a.localeCompare(b));
  if (attachments.length > mailListLimits.attachments)
    warnings.add('Only the first 500 attachments were read.');
  for (const [, storage] of attachments.slice(0, mailListLimits.attachments)) {
    const file = properties(storage, 8, message.page);
    const data = file.binary('3701');
    const method = file.number(0x3705);
    const child = storage.storages.get('__substg1.0_3701000D');
    if (child && (method === undefined || method === 5)) {
      if (attached.length >= 8) warnings.add('Only the first eight attached messages were read.');
      else {
        try {
          attached.push(attachedMessage(child, message.page));
        } catch {
          warnings.add('An attached message could not be read.');
        }
      }
      continue;
    }
    if (!data || (method !== undefined && method !== 1)) {
      warnings.add('Linked files and embedded objects are unavailable.');
      continue;
    }
    const name = file.string('3707') || file.string('3704') || file.string('3001');
    const item = filePart(name, file.string('370E'), data, file.string('3712'));
    item.location = file.string('3713') || undefined;
    parsed.root.children.push(item);
  }
  return {
    root: parsed.root,
    limited: !!warnings.size,
    attached,
    warning: [...warnings].join(' '),
  };
}
