/** The Office runtime ships compressed: checked by what it unpacks to, and served as it is. */
import { createHash } from 'node:crypto';
import { symlink, writeFile } from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import path from 'node:path';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { beforeEach, expect, it, vi } from 'vitest';
import { verifyOfficeRuntime } from '@/desktop/previews/office-assets';
import { stopOfficeEngines, warmOffice } from '@/desktop/previews/office-renderer';
import type * as Manifest from '@/desktop/previews/office-runtime-manifest';
import { temporaryRoot } from '@tools/temporary';

const { engine, script, loaded } = vi.hoisted(() => ({
  engine: 'engine bytes '.repeat(400),
  script: 'start();',
  loaded: [] as string[],
}));

vi.mock('@/desktop/previews/office-runtime-manifest', async (original) => {
  const pin = (name: string, text: string) => [
    name,
    text.length,
    createHash('sha256').update(text).digest('hex'),
  ];
  return {
    ...(await original<typeof Manifest>()),
    officeRuntimeFiles: [pin('soffice.wasm', engine), pin('soffice.js', script)],
  };
});
vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = { setWindowOpenHandler() {}, on() {}, once() {} };
    once() {}
    async loadURL(url: string) {
      loaded.push(url);
    }
    isDestroyed = () => false;
    destroy() {}
  },
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      on() {},
      webRequest: { onBeforeRequest() {} },
    }),
  },
}));

let folder: string;
beforeEach(async () => {
  folder = await temporaryRoot('viewer-office-packed-');
  await writeFile(path.join(folder, 'soffice.js'), script);
});
const pack = (bytes: Buffer) => writeFile(path.join(folder, 'soffice.wasm.zst'), bytes);

it('accepts a compressed file by the bytes it holds, at any compression level', async () => {
  await pack(zstdCompressSync(engine));
  await expect(verifyOfficeRuntime(folder)).resolves.toBeUndefined();
});

it('refuses a compressed file that holds other bytes, more bytes or fewer', async () => {
  for (const text of [engine.replace('engine', 'angine'), engine + '!', engine.slice(1)]) {
    await pack(zstdCompressSync(text));
    await expect(verifyOfficeRuntime(folder)).rejects.toThrow('soffice.wasm');
  }
});

it('refuses a file cut short, one that is not compressed, a link and a missing one', async () => {
  await expect(verifyOfficeRuntime(folder)).rejects.toThrow('ENOENT');
  await pack(zstdCompressSync(engine).subarray(0, -8));
  await expect(verifyOfficeRuntime(folder)).rejects.toThrow();
  await pack(Buffer.from(engine));
  await expect(verifyOfficeRuntime(folder)).rejects.toThrow();

  const linked = await temporaryRoot('viewer-office-packed-link-');
  await writeFile(path.join(linked, 'soffice.js'), script);
  await pack(zstdCompressSync(engine));
  await symlink(path.join(folder, 'soffice.wasm.zst'), path.join(linked, 'soffice.wasm.zst'));
  await expect(verifyOfficeRuntime(linked)).rejects.toThrow('soffice.wasm');
});

it('gives the engine its files under their own names, the large ones still compressed', async () => {
  await pack(zstdCompressSync(engine));
  warmOffice(folder);
  await vi.waitFor(() => expect(loaded).toHaveLength(1));
  const request = async (name: string) => {
    const response = await new Promise<IncomingMessage>((resolve, reject) =>
      get(loaded[0]! + name, resolve).on('error', reject),
    );
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk as Buffer);
    return { headers: response.headers, status: response.statusCode, body: Buffer.concat(chunks) };
  };
  try {
    const packed = await request('soffice.wasm');
    expect(packed.headers).toMatchObject({
      'content-encoding': 'zstd',
      'content-type': 'application/wasm',
    });
    expect(zstdDecompressSync(packed.body).toString()).toBe(engine);
    const plain = await request('soffice.js');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body.toString()).toBe(script);
    expect((await request('soffice.wasm.zst')).status).toBe(404);
  } finally {
    await stopOfficeEngines();
  }
});
