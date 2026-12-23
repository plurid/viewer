import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** An item of a stand-in device: `file` holds its bytes, `png` its small picture. */
export interface FakeCameraItem {
  name: string;
  file: string;
  size: number;
  taken?: number;
  png?: string;
  /** Sends half of it, refuses it, or the device is unplugged at it. */
  fails?: 'part' | 'refused' | 'gone';
}
export interface FakeCamera {
  id: string;
  name: string;
  kind: string;
  /** What it answers when opened; `ready` when not given. */
  state?: 'locked' | 'failed';
  items: FakeCameraItem[];
}

/**
 * A stand-in for `viewer-cameras` (tools/cameras.swift) as a script in `folder`: the same requests
 * and events, over files of this Mac and without a device. Each request it hears is a line of
 * `requests.jsonl` beside it. An item named `slow` is saved only once it is canceled.
 */
export async function fakeCameraHelper(folder: string, cameras: FakeCamera[]): Promise<string> {
  const helper = path.join(folder, 'viewer-cameras');
  const program = `
const fs = require('node:fs');
const path = require('node:path');
const cameras = ${JSON.stringify(cameras)};
const send = (value) => fs.writeSync(1, JSON.stringify(value) + '\\n');
let open;
let waiting;
send({ devices: cameras.map(({ id, name, kind }) => ({ id, name, kind })) });
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(path.join(__dirname, 'requests.jsonl'), line + '\\n');
  const request = JSON.parse(line);
  if (request.open) {
    open = cameras.find((camera) => camera.id === request.open);
    send({ state: 'opening', device: open.id });
    if (open.state) return send({ state: open.state, device: open.id });
    const items = open.items.map(({ name, size, taken }, index) => ({ id: index + 1, name, size, taken }));
    if (items.length) send({ items, device: open.id });
    send({ state: 'ready', device: open.id });
  } else if (request.thumbnail) {
    const { png } = open.items[request.thumbnail - 1];
    send(png ? { thumbnail: request.thumbnail, png: fs.readFileSync(png, 'base64') } : { thumbnail: request.thumbnail });
  } else if (request.save) {
    const item = open.items[request.save - 1];
    if (!item) return;
    if (item.name.startsWith('slow')) return void (waiting = request.save);
    if (item.fails === 'gone') {
      send({ refused: request.save, reason: 'gone' });
      send({ state: 'gone', device: open.id });
      return void (open = { items: [] });
    }
    if (item.fails === 'refused') return send({ refused: request.save, reason: 'The device is busy.' });
    const bytes = fs.readFileSync(item.file);
    send({ progress: request.save, done: Math.floor(item.size / 2) });
    fs.writeFileSync(path.join(request.folder, request.name), item.fails ? bytes.subarray(0, bytes.length >> 1) : bytes, { flag: 'wx' });
    send({ saved: request.save, name: request.name });
  } else if (request.cancel && waiting) {
    send({ refused: waiting, reason: 'cancelled' });
    waiting = undefined;
  }
}).on('close', () => process.exit(0));
`;
  await writeFile(helper, `#!${process.execPath}\n${program}`, { mode: 0o700, flag: 'wx' });
  return helper;
}
