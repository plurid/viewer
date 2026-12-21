/**
 * A large PDF on a server, read by pdf.js in the ranges its pages need (ADR 0023, package 6): from
 * the fake server, through the preview route, into the PDF reader, and none of the rest.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { Resources } from '../src/desktop/previews/resources';
import { RemoteFiles } from '../src/desktop/remote/files';
import { rangedPDF } from '../src/renderer/previews/pdf/ranged';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

// the reader extends the build pdf.js runs here with, as it extends the app's in the app
vi.mock('pdfjs-dist', async () => await import('pdfjs-dist/legacy/build/pdf.mjs'));
vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfWorker;

const servers: FakeSFTPServer[] = [];
afterEach(() => {
  for (const fake of servers.splice(0)) fake.stop();
});

/** A one-page PDF whose first object is `padding` bytes that no page uses. */
function paddedPDF(padding: number): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (text: string | Buffer) => {
    const bytes = typeof text === 'string' ? Buffer.from(text, 'latin1') : text;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: string) => {
    offsets[id] = length;
    add(`${id} 0 obj\n${body}\nendobj\n`);
  };
  add('%PDF-1.4\n');
  offsets[5] = length;
  add(`5 0 obj\n<< /Length ${padding} >>\nstream\n`);
  add(Buffer.alloc(padding, 0x20));
  add('\nendstream\nendobj\n');
  const content = 'BT /F1 24 Tf 72 720 Td (Read in ranges) Tj ET';
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(
    3,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R ' +
      '/Resources << /Font << /F1 6 0 R >> >> >>',
  );
  object(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  object(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const xref = length;
  add(
    'xref\n0 7\n0000000000 65535 f \n' +
      [1, 2, 3, 4, 5, 6]
        .map((id) => `${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
        .join(''),
  );
  add(`trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

describe('a large PDF on a server', () => {
  it('shows its page from the ranges pdf.js asks for, and reads none of the rest', async () => {
    const { client, server: fake } = sftpFixture();
    servers.push(fake);
    await client.connect();
    fake.directory('/srv');
    const bytes = paddedPDF(4 * 1024 * 1024);
    fake.file('/srv/talk.pdf', bytes);
    // past this, a file is read in ranges; the app's bound is 64 MB
    const files = new RemoteFiles({ remote: performOn(client), limitBytes: 1_000_000 });
    const resources = new Resources();
    const resource = await resources.grantRemote(
      (signal) => files.open('viewer-sftp://server01/srv/talk.pdf', signal),
      undefined,
      7,
    );
    expect(resource.ranged).toBe(true);
    const failed = vi.fn();
    const route = (async (url: string, init?: RequestInit) =>
      resources.response(new Request(url, init))) as typeof fetch;
    const task = getDocument({
      range: rangedPDF(resource.url, bytes.length, failed, route),
      rangeChunkSize: 64 * 1024,
      disableAutoFetch: true,
      disableStream: true,
      verbosity: 0,
    });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const page = await pdf.getPage(1);
      const text = await page.getTextContent();
      expect(text.items.map((item) => ('str' in item ? item.str : '')).join('')).toBe(
        'Read in ranges',
      );
    } finally {
      await task.destroy();
    }
    expect(failed).not.toHaveBeenCalled();
    let read = 0;
    for (const packet of fake.packets) {
      if (packet.request?.kind === 'read') read += packet.request.length;
    }
    expect(read).toBeGreaterThan(0);
    // its head and its tail, a few chunks of 64 KB, out of more than 4 MB
    expect(read).toBeLessThan(512 * 1024);
    expect(fake.handles.size).toBe(0);
  });

  it('tells its reader that a range could not be read, and nothing once it closed', async () => {
    const failing = vi.fn(async () => new Response(null, { status: 404 }));
    const failed = vi.fn();
    const ranged = rangedPDF('viewer-resource://a/asset/talk.pdf', 1000, failed, failing);
    ranged.requestDataRange(0, 100);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    const closed = vi.fn();
    const later = rangedPDF('viewer-resource://a/asset/talk.pdf', 1000, closed, failing);
    later.abort();
    later.requestDataRange(0, 100);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(closed).not.toHaveBeenCalled();
  });

  it('asks for a large range in pieces the preview route answers', async () => {
    const asked: string[] = [];
    const size = 20 * 1024 * 1024;
    const answer = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const range = new Headers(init?.headers).get('range')!;
      asked.push(range);
      const [start, end] = range.slice(6).split('-').map(Number) as [number, number];
      return new Response(new Uint8Array(end - start + 1).fill(start & 0xff), {
        status: 206,
        headers: {
          'content-range': `bytes ${start}-${end}/${size}`,
          'content-length': String(end - start + 1),
        },
      });
    });
    const ranged = rangedPDF('viewer-resource://a/asset/talk.pdf', size, vi.fn(), answer);
    const delivered = vi.fn();
    ranged.transportReady(delivered);
    ranged.requestDataRange(0, size);
    await vi.waitFor(() => expect(delivered).toHaveBeenCalledOnce());
    expect(asked).toEqual(['bytes=0-8388607', 'bytes=8388608-16777215', 'bytes=16777216-20971519']);
    const { begin, chunk } = delivered.mock.calls[0]![0] as { begin: number; chunk: Uint8Array };
    expect(begin).toBe(0);
    expect(chunk.length).toBe(size);
  });
});
