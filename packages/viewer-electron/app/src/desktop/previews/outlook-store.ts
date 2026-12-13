import type { FileHandle } from 'node:fs/promises';
import { openPst } from '@hiraokahypertools/pst-extractor';
import type { IPSTFolder, IPSTMessage, IPSTObject } from '@hiraokahypertools/pst-extractor';
import type { Mailbox, MailboxRow } from '../../domain/previews/mail/mailbox';
import type { ParsedMail } from '../../domain/previews/mail/message';
import { mailHeader } from '../../domain/previews/mail/message';
import {
  address,
  charset,
  fieldCharset,
  filePart,
  messageParts,
} from '../../domain/previews/mail/outlook-parts';
import { decodeText } from '../../domain/previews/mail/mime';

const limits = {
  files: 4,
  folders: 512,
  depth: 32,
  messages: 2_000,
  reads: 100_000,
  bytes: 64_000_000,
  attachments: 100,
  attachmentBytes: 32_000_000,
};

interface Location {
  folders: number[];
  index: number;
  id: number;
}
type StoreResult = { mailbox: Mailbox } | { source: ParsedMail };
const locations = new Map<string, Location[]>();
class StoreLimit extends Error {
  constructor() {
    super('This Outlook mailbox exceeds the preview reading limit.');
  }
}

async function archive(handle: FileHandle, size: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const header = Buffer.alloc(1024);
  if (
    size < header.length ||
    (await handle.read(header, 0, header.length, 0)).bytesRead !== header.length ||
    header.toString('latin1', 0, 4) !== '!BDN'
  )
    throw new Error('This is not a complete Outlook mailbox.');
  const version = header.readUInt16LE(10);
  if (![14, 23, 36].includes(version))
    throw new Error('Viewer cannot open this version of an Outlook mailbox.');
  const protection = header[version === 14 ? 461 : 513]!;
  if (protection > 1) throw new Error('This Outlook mailbox is encrypted or protected.');

  let allowance = limits.bytes;
  let reads = 0;
  return openPst(
    {
      async readFile(buffer, offset, length, position) {
        signal?.throwIfAborted();
        if (
          ![offset, length, position].every(Number.isSafeInteger) ||
          offset < 0 ||
          position < 0 ||
          length < 1 ||
          length + offset > buffer.byteLength ||
          position + length > size
        )
          throw new Error('The requested range is outside the Outlook mailbox.');
        if (++reads > limits.reads || (allowance -= length) < 0) throw new StoreLimit();
        const { bytesRead } = await handle.read(new Uint8Array(buffer), offset, length, position);
        if (bytesRead !== length) throw new Error('The Outlook mailbox changed. Open it again.');
        return bytesRead;
      },
      // The preview service owns the file handle for the duration of its read claim.
      close: async () => {},
    },
    {
      // Preserve each byte of a STRING8 until we can consult its own message's locale.
      convertAnsiStringImmediately: (bytes) => Buffer.from(bytes).toString('latin1'),
    },
  );
}

function storeFields(item: IPSTObject, inherited?: string) {
  function number(id: number) {
    const value: unknown = item.getProperty(id)?.value;
    if (typeof value === 'number') return value;
  }
  const encoding =
    charset(number(0x3ffd)) ?? inherited ?? fieldCharset(number(0x3ff1), number(0x3fde));
  function text(id: number, value: string | undefined) {
    if (!value) return '';
    return item.getProperty(id)?.type === 0x001e
      ? decodeText(Buffer.from(value, 'latin1'), encoding)
      : value;
  }
  return { text, encoding };
}

function row(email: IPSTMessage, folder: string): MailboxRow {
  const { text } = storeFields(email);
  const date = email.messageDeliveryTime ?? email.clientSubmitTime;
  const time = date?.getTime();
  return {
    subject: mailHeader(text(0x0037, email.subject) || text(0x3001, email.displayName)).slice(
      0,
      300,
    ),
    from: address(
      text(0x0c1a, email.senderName) || text(0x0042, email.sentRepresentingName),
      text(0x0c1f, email.senderEmailAddress),
    ).slice(0, 300),
    date: Number.isFinite(time) ? date!.toUTCString() : '',
    time: Number.isFinite(time) ? time : undefined,
    size: Math.max(0, Number(email.messageSize ?? 0)),
    folder,
  };
}

async function message(email: IPSTMessage, signal?: AbortSignal): Promise<ParsedMail> {
  const summary = row(email, '');
  const { text, encoding } = storeFields(email);
  const raw: unknown = email.getProperty(0x1013)?.value;
  const page: unknown = email.getProperty(0x3fde)?.value;
  const html =
    raw instanceof ArrayBuffer
      ? decodeText(new Uint8Array(raw), typeof page === 'number' ? charset(page) : encoding)
      : text(0x1013, email.bodyHTML);
  const plain = text(0x1000, email.body);
  const root = messageParts(
    [
      { name: 'subject', value: summary.subject },
      { name: 'from', value: summary.from },
      { name: 'to', value: text(0x0e04, email.displayTo) },
      { name: 'cc', value: text(0x0e03, email.displayCC) },
      { name: 'date', value: summary.date },
    ],
    plain,
    html.replace(/\0+$/, ''),
  );
  const warnings = new Set<string>();
  if (!html && !plain) warnings.add('There is no readable text or HTML body in this copy.');
  if (email.hasAttachments) {
    const count = await email.getNumberOfAttachments();
    let remaining = limits.attachmentBytes;
    if (count > limits.attachments) warnings.add('Only the first 100 attachments were read.');
    for (let index = 0; index < Math.min(count, limits.attachments); index++) {
      signal?.throwIfAborted();
      const item = await email.getAttachment(index);
      const data =
        item.attachMethod === 1 && item.filesize <= remaining ? item.fileData : undefined;
      if (!data || data.byteLength > remaining) {
        warnings.add('Some attachments are too large, linked or embedded.');
        continue;
      }
      remaining -= data.byteLength;
      const part = storeFields(item, encoding);
      root.children.push(
        filePart(
          part.text(0x3707, item.longFilename) ||
            part.text(0x3704, item.filename) ||
            part.text(0x3001, item.displayName),
          item.mimeTag || '',
          new Uint8Array(data),
          item.contentId,
        ),
      );
    }
  }
  return { root, limited: !!warnings.size, warning: [...warnings].join(' ') };
}

async function locate(root: IPSTFolder, location: Location, signal?: AbortSignal) {
  let folder = root;
  for (const index of location.folders) {
    signal?.throwIfAborted();
    folder = await folder.getSubFolder(index);
  }
  const email = await folder.getEmail(location.index);
  if (email.primaryNodeId !== location.id)
    throw new Error('This message changed. Reopen the mailbox.');
  return message(email, signal);
}

async function scan(root: IPSTFolder, version: string, signal?: AbortSignal): Promise<Mailbox> {
  const messages: MailboxRow[] = [];
  const found: Location[] = [];
  const seen = new Set<number>();
  const pending = [{ folder: root, folders: [] as number[], parent: '' }];
  let warning: string | undefined;
  try {
    while (pending.length) {
      signal?.throwIfAborted();
      const { folder, folders, parent } = pending.shift()!;
      if (seen.has(folder.primaryNodeId)) continue;
      seen.add(folder.primaryNodeId);
      const name = [parent, storeFields(folder).text(0x3001, folder.displayName).slice(0, 160)]
        .filter(Boolean)
        .join(' / ')
        .slice(-500);
      const count = await folder.getEmailCount();
      for (let index = 0; index < count; index++) {
        signal?.throwIfAborted();
        if (messages.length >= limits.messages) throw new StoreLimit();
        const email = await folder.getEmail(index);
        messages.push(row(email, name || 'Mailbox'));
        found.push({ folders, index, id: email.primaryNodeId });
      }
      const children = await folder.getSubFolderCount();
      for (let index = 0; index < children; index++) {
        signal?.throwIfAborted();
        if (folders.length >= limits.depth || seen.size + pending.length >= limits.folders)
          throw new StoreLimit();
        pending.push({
          folder: await folder.getSubFolder(index),
          folders: [...folders, index],
          parent: name,
        });
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof StoreLimit) || !messages.length) throw error;
    warning =
      'Reading limit reached. Only the first ' +
      messages.length.toLocaleString() +
      ' items are listed.';
  }
  if (locations.size >= limits.files) locations.delete(locations.keys().next().value!);
  locations.set(version, found);
  return { messages, truncated: !!warning, warning };
}

/** The location cache holds versioned node positions only. Each read closes its archive. */
export async function readOutlookStore(
  handle: FileHandle,
  size: number,
  version: string,
  index?: number,
  signal?: AbortSignal,
): Promise<StoreResult> {
  const file = await archive(handle, size, signal);
  try {
    const root = await file.getRootFolder();
    signal?.throwIfAborted();
    if (index === undefined) return { mailbox: await scan(root, version, signal) };
    if (!locations.has(version)) await scan(root, version, signal);
    const location = locations.get(version)?.[index];
    if (!location) throw new Error('This message is not listed in the Outlook mailbox.');
    return { source: await locate(root, location, signal) };
  } finally {
    await file.close();
  }
}
