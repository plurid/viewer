import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { temporaryRoot } from '../tools/temporary';
import { extractDocument } from '../src/desktop/previews/formats';
import { readSavedPage } from '../src/desktop/previews/saved-pages';

const opened = vi.hoisted(() => vi.fn());
vi.mock('@hiraokahypertools/pst-extractor', () => ({ openPst: opened }));

async function store(extension = 'pst', version = 23, encryption = 0) {
  const name = path.join(await temporaryRoot('viewer-store-'), 'Mail.' + extension);
  const bytes = Buffer.alloc(4096);
  bytes.write('!BDN');
  bytes.writeUInt16LE(version, 10);
  bytes[513] = encryption;
  await writeFile(name, bytes);
  return name;
}

function source() {
  const message = {
    subject: 'Meeting notes',
    senderName: 'Ada',
    senderEmailAddress: 'ada@example.invalid',
    messageClass: 'IPM.Note',
    messageDeliveryTime: new Date('2026-03-20T12:15:00Z'),
    primaryNodeId: 555,
    displayTo: 'Studio',
    displayCC: '',
    body: 'Please see the revised sketch.',
    bodyHTML:
      '<b>Revised sketch</b><img src="https://invalid.example/image"><script>ignore()</script>',
    getProperty: () => undefined,
    hasAttachments: false,
    getAttachments: async () => [],
  };
  const child = {
    displayName: 'Inbox',
    getProperty: () => undefined,
    primaryNodeId: 107,
    getEmailCount: async () => 1,
    getEmail: async () => message,
    getSubFolderCount: async () => 0,
    getSubFolder: async () => {
      throw new Error('Empty');
    },
  };
  const root = {
    displayName: '',
    getProperty: () => undefined,
    primaryNodeId: 100,
    getEmailCount: async () => 0,
    getSubFolderCount: async () => 1,
    getSubFolder: async () => child,
  };
  return { close: vi.fn(), getRootFolder: async () => root };
}

describe('Outlook stores in the document reader', () => {
  it.each(['pst', 'ost'])(
    'lists %s folders, reopens one row and isolates its saved HTML',
    async (format) => {
      const file = await store(format);
      const archive = source();
      opened.mockResolvedValue(archive);
      expect((await extractDocument(file)).mailbox).toMatchObject({
        messages: [
          { subject: 'Meeting notes', folder: 'Inbox', from: 'Ada <ada@example.invalid>' },
        ],
        truncated: false,
      });
      const data = await extractDocument(file, { message: 0 });
      expect(data.mail).toMatchObject({ subject: 'Meeting notes', html: true, to: 'Studio' });
      expect(data.text).toContain('revised sketch');
      const page = await readSavedPage(file, format, 0);
      expect(page.html).toContain('<b>Revised sketch</b>');
      expect(page.html).not.toMatch(/invalid\.example|<script/);
      expect(page.blocked).toBe(1);
      expect(archive.close).toHaveBeenCalledTimes(3);
      await expect(extractDocument(file, { message: 1 })).rejects.toThrow(/message/i);
    },
  );

  it('refuses a protected, unknown or incomplete store before invoking the decoder', async () => {
    opened.mockClear();
    await expect(extractDocument(await store('pst', 23, 2))).rejects.toThrow(/encrypted/i);
    await expect(extractDocument(await store('pst', 63))).rejects.toThrow(/version/i);
    const file = await store();
    await writeFile(file, 'damaged');
    await expect(extractDocument(file)).rejects.toThrow(/Outlook/i);
    expect(opened).not.toHaveBeenCalled();
  });

  it('keeps the parser inside the opened file and closes after an aborted read', async () => {
    const file = await store();
    const abort = new AbortController();
    opened.mockImplementationOnce(async ({ readFile }) => {
      await expect(readFile(new ArrayBuffer(16), 0, 16, 4090)).rejects.toThrow(/range/i);
      abort.abort();
      await readFile(new ArrayBuffer(16), 0, 16, 0);
      throw new Error('Read was not stopped');
    });
    await expect(extractDocument(file, { signal: abort.signal })).rejects.toThrow(/abort/i);
  });
});

it('decodes an ANSI store by message language and keeps Unicode fields intact', async () => {
  const file = await store('pst', 14);
  const archive = source();
  const inbox = await (await archive.getRootFolder()).getSubFolder();
  const email = await inbox.getEmail();
  opened.mockImplementationOnce(async (_io, options) => {
    const bytes = Uint8Array.of(0x83, 0x52, 0x83, 0x80);
    Object.assign(email, {
      subject: options?.convertAnsiStringImmediately?.(bytes) ?? 'ƒRƒ€',
      senderName: 'Renée',
      getProperty: (key: number) =>
        (
          ({
            0x0037: { type: 0x001e },
            0x0c1a: { type: 0x001f },
            0x3ff1: { type: 3, value: 1041 },
            0x3fde: { type: 3, value: 50220 },
          }) as Record<number, { type: number; value?: number }>
        )[key],
    });
    return archive;
  });
  const result = await extractDocument(file);
  expect(result.mailbox?.messages[0]).toMatchObject({
    subject: 'コム',
    from: 'Renée <ada@example.invalid>',
  });
});
