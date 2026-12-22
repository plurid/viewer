import { compoundEntry, compoundHeader } from '@/domain/files/signatures';

export interface CompoundStorage {
  streams: Map<string, Uint8Array>;
  storages: Map<string, CompoundStorage>;
}

const emptyStorage = (): CompoundStorage => ({ streams: new Map(), storages: new Map() });
const end = 0xfffffffe;
const absent = 0xffffffff;
const maxEntries = 65_536;
const maxBytes = 64_000_000;
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
function requireValid(value: unknown): asserts value {
  if (!value)
    throw new Error('The compound document has an invalid directory or allocation table.');
}

/** Every sector belongs to at most one chain. Follow the links before allocating output so a
 * declared size cannot turn a small damaged document into a large allocation. */
function allocation(data: Uint8Array, size: number, table: DataView, used: Uint8Array) {
  return (first: number, length?: number, limit = data.length) => {
    if (length === 0) return new Uint8Array();
    const sectors: number[] = [];
    let id = first;
    while (id !== end) {
      requireValid(id < used.length && !used[id] && id * 4 + 4 <= table.byteLength);
      used[id] = 1;
      sectors.push(id);
      requireValid(sectors.length * size <= limit + size - 1);
      id = table.getUint32(id * 4, true);
    }
    const bytes = length ?? sectors.length * size;
    requireValid(bytes <= limit && Math.ceil(bytes / size) === sectors.length);
    const result = new Uint8Array(bytes);
    for (const [index, sector] of sectors.entries()) {
      const start = sector * size;
      result.set(data.subarray(start, start + Math.min(size, bytes - index * size)), index * size);
    }
    return result;
  };
}

/** The header lists 109 FAT sectors directly. Additional DIFAT sectors reserve the last word
 * for the next sector number. */
function regularAllocation(source: DataView, data: Uint8Array, size: number) {
  const count = Math.floor(data.length / size);
  const used = new Uint8Array(count);
  const fatCount = source.getUint32(44, true);
  const extra = source.getUint32(72, true);
  const perSector = size / 4;
  requireValid(fatCount >= Math.ceil(count / perSector) && fatCount <= count);
  requireValid(extra <= Math.ceil(count / (perSector - 1)));
  const fat = new Uint8Array(count * 4);
  const sector = (id: number) => {
    requireValid(id < count && !used[id]);
    used[id] = 1;
    return data.subarray(id * size, (id + 1) * size);
  };
  let loaded = 0;
  const append = (id: number) => {
    const bytes = sector(id);
    const start = loaded++ * size;
    if (start < fat.length) fat.set(bytes.subarray(0, fat.length - start), start);
  };
  for (let index = 0; index < Math.min(fatCount, 109); index++)
    append(source.getUint32(76 + index * 4, true));
  let next = source.getUint32(68, true);
  for (let page = 0; page < extra; page++) {
    const list = view(sector(next));
    for (let word = 0; word < perSector - 1 && loaded < fatCount; word++)
      append(list.getUint32(word * 4, true));
    next = list.getUint32(size - 4, true);
  }
  requireValid(loaded === fatCount && (!extra || next === end));
  return allocation(data, size, view(fat), used);
}

/** MS-CFB storages and streams reachable from the root of one bounded, in-memory file. */
export function readCompound(bytes: Uint8Array): CompoundStorage {
  if (bytes.length > maxBytes) throw new Error('This compound document exceeds 64 MB.');
  const header = compoundHeader(bytes);
  requireValid(header && header.at + header.sector <= bytes.length);
  const source = view(bytes);
  const size = header.sector;
  const version = source.getUint16(26, true);
  requireValid(version === (size === 512 ? 3 : 4));
  requireValid(source.getUint16(32, true) === 6 && source.getUint32(56, true) === 4096);

  const read = regularAllocation(source, bytes.subarray(size), size);
  const directory = read(source.getUint32(48, true), undefined, maxEntries * 128);
  const entries = view(directory);
  const sizeOf = (offset: number) => {
    if (version === 4) requireValid(entries.getUint32(offset + 124, true) === 0);
    return entries.getUint32(offset + 120, true);
  };
  const root = compoundEntry(directory, 0);
  requireValid(root?.type === 5 && root.left === absent && root.right === absent);
  const miniStream = read(entries.getUint32(116, true), sizeOf(0));
  const miniTable = read(source.getUint32(60, true), source.getUint32(64, true) * size);
  const mini = allocation(
    miniStream,
    64,
    view(miniTable),
    new Uint8Array(Math.floor(miniStream.length / 64)),
  );

  const result = emptyStorage();
  const linked = new Set([0]);
  const pending = [{ id: root.child, parent: result }];
  while (pending.length) {
    const { id, parent } = pending.pop()!;
    if (id === absent) continue;
    const at = id * 128;
    requireValid(at < directory.length && !linked.has(id));
    linked.add(id);
    const entry = compoundEntry(directory, at);
    requireValid(entry?.name && !entry.name.includes('\0'));
    const { name, left, right, child } = entry;
    requireValid(!parent.storages.has(name) && !parent.streams.has(name));
    pending.push({ id: left, parent }, { id: right, parent });
    if (entry.type === 1) {
      const storage = emptyStorage();
      parent.storages.set(name, storage);
      pending.push({ id: child, parent: storage });
    } else {
      requireValid(entry.type === 2 && child === absent);
      const length = sizeOf(at);
      const first = entries.getUint32(at + 116, true);
      parent.streams.set(name, (length < 4096 ? mini : read)(first, length));
    }
  }
  return result;
}
