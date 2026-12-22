import { asView } from '@/domain/previews/data/bytes';
import { Timeline, invalidScore, scoreLimit } from './timeline';

class Stream {
  private cursor = 0;
  constructor(private readonly data: Uint8Array) {}

  get done() {
    return this.cursor >= this.data.length;
  }

  byte() {
    return this.data[this.cursor++] ?? invalidScore();
  }

  value() {
    const n = this.byte();
    if (n >= 128) invalidScore();
    return n;
  }

  number() {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.byte();
      n = (n << 7) + (b & 127);
      if (b < 128) return n;
    }
    return invalidScore();
  }

  take(length: number) {
    const start = this.cursor;
    this.cursor += length;
    if (this.cursor > this.data.length) invalidScore();
    return this.data.subarray(start, this.cursor);
  }

  chunk(expected: number) {
    const header = asView(this.take(8));
    if (header.getUint32(0) !== expected) invalidScore();
    return this.take(header.getUint32(4));
  }
}

interface Key {
  start: number;
  pitch: number;
  velocity: number;
}

class Channel {
  private readonly down = new Map<number, { head: number; keys: Key[] }>();
  private held: Key[] = [];
  private sustain = false;
  constructor(private readonly end: (key: Key) => void) {}

  on(key: Key) {
    const queue = this.down.get(key.pitch) ?? { head: 0, keys: [] };
    queue.keys.push(key);
    this.down.set(key.pitch, queue);
  }

  off(pitch: number) {
    const queue = this.down.get(pitch);
    if (!queue) return;
    const key = queue.keys[queue.head++]!;
    if (queue.head === queue.keys.length) this.down.delete(pitch);
    if (this.sustain) this.held.push(key);
    else this.end(key);
  }

  control(number: number, value: number) {
    if (number === 64 || number === 120 || number === 121) {
      this.sustain = number === 64 && value >= 64;
      if (!this.sustain && this.held.length) {
        this.held.forEach(this.end);
        this.held = [];
      }
    }
    if (number === 120 || number === 123) {
      for (const pitch of this.down.keys()) while (this.down.has(pitch)) this.off(pitch);
    }
  }
}

const utf8 = new TextDecoder();
function label(bytes: Uint8Array) {
  const name = utf8.decode(bytes.subarray(0, 512));
  return name
    .replace(/\p{Cc}/gu, ' ')
    .trim()
    .slice(0, 160);
}

function timing(division: number) {
  if (!division) invalidScore();
  if (division < 0x8000) return { scale: division, fixed: false };
  const fps = 256 - (division >> 8);
  const ticks = division & 255;
  if (!ticks || ![24, 25, 29, 30].includes(fps)) invalidScore();
  return { scale: ticks * (fps === 29 ? 30000 / 1001 : fps), fixed: true };
}

export function readMidi(data: Uint8Array) {
  const file = new Stream(data);
  const header = asView(file.chunk(0x4d546864));
  if (header.byteLength < 6) invalidScore();
  const format = header.getUint16(0),
    count = header.getUint16(2);
  if (format === 2)
    throw new Error(
      'This MIDI file contains independent sequences. Open each sequence separately.',
    );
  if (format > 1 || !count || (!format && count !== 1)) invalidScore();
  if (count > 256) scoreLimit();
  const { scale, fixed } = timing(header.getUint16(4));
  const score = new Timeline();
  let events = 0,
    started = 0;
  for (let track = 0; track < count; track++) {
    const input = new Stream(file.chunk(0x4d54726b));
    let ticks = 0,
      at = 0,
      running = 0,
      name = '',
      ended = false;
    const channels = Array.from(
      { length: 16 },
      () => new Channel((key) => score.note({ ...key, end: at, track })),
    );
    while (!input.done) {
      if (++events > 1000000) scoreLimit();
      ticks += input.number();
      at = ticks / scale;
      const byte = input.byte();
      const status = byte >= 128 ? byte : running;
      if (!status) invalidScore();
      running = status < 0xf0 ? status : 0;
      if (status === 0xff) {
        const type = input.value();
        const body = input.take(input.number());
        if (type === 3 && !name) name = label(body);
        if (type === 0x51) {
          if (body.length !== 3) invalidScore();
          score.tempo(at, 60000000 / (body[0]! * 65536 + body[1]! * 256 + body[2]!));
        }
        if (type === 0x2f) {
          if (body.length) invalidScore();
          ended = true;
          break;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        input.take(input.number());
      } else {
        if (status >= 0xf0) invalidScore();
        const code = status >> 4;
        const channel = channels[status & 15]!;
        const a = byte < 128 ? byte : input.value();
        if (code === 12 || code === 13) continue;
        const b = input.value();
        if (code === 8 || (code === 9 && !b)) channel.off(a);
        else if (code === 9) {
          if (++started > 100000) scoreLimit();
          channel.on({ start: at, pitch: a, velocity: b });
        } else if (code === 11) channel.control(a, b);
      }
    }
    if (!ended) invalidScore();
    if (!track) score.title = name;
    score.track(name);
    channels.forEach((channel) => channel.control(120, 0));
    score.extend(at);
  }
  return score.finish(fixed);
}
