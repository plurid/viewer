import { describe, expect, it } from 'vitest';
import { readCompound } from '../src/domain/previews/data/compound';
import { sampleCompound } from '../tools/playground/samples/compound';

describe('compound document streams', () => {
  it('keeps storage scopes and reads both allocation tables, including the 4 KiB boundary', () => {
    const bytes = sampleCompound({
      Note: Buffer.from('short'),
      Empty: Buffer.alloc(0),
      Large: Buffer.alloc(4096, 73),
      Folder: { Note: Buffer.alloc(4095, 37), Photo: Buffer.alloc(4507, 217) },
    });
    const root = readCompound(bytes);
    expect(Buffer.from(root.streams.get('Note')!).toString()).toBe('short');
    expect(root.streams.get('Empty')).toHaveLength(0);
    expect(root.streams.get('Large')).toEqual(new Uint8Array(4096).fill(73));
    const nested = root.storages.get('Folder')!;
    expect(nested.streams.get('Note')).toEqual(new Uint8Array(4095).fill(37));
    expect(nested.streams.get('Photo')).toEqual(new Uint8Array(4507).fill(217));
  });

  it('refuses reused blocks, cycles, impossible sizes and truncated streams', () => {
    const source = sampleCompound({ Large: Buffer.alloc(4100), Note: Buffer.from('note') });
    const directory = (source.readUInt32LE(48) + 1) * 512;
    const table = (source.readUInt32LE(76) + 1) * 512;
    for (const [offset, value] of [
      [table, 0],
      [directory + 128 + 68, 1],
      [directory + 128 + 120, 0x7fffffff],
      [directory + 116, 0],
      [directory + 256 + 116, 77],
    ] as const) {
      const changed = Buffer.from(source);
      changed.writeUInt32LE(value, offset);
      expect(() => readCompound(changed)).toThrow(/compound/i);
    }
    expect(() => readCompound(source.subarray(0, -512))).toThrow(/compound/i);
    expect(() => readCompound(new Uint8Array(40))).toThrow(/compound/i);
  });
});
