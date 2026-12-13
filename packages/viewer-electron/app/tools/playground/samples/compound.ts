/** Small version 3 compound files for the playground. One FAT sector holds 128 entries. */
export interface Storage {
  [name: string]: Uint8Array | Storage;
}

const none = 0xffffffff;
const end = 0xfffffffe;

function allocation(size: number) {
  const sectors: Buffer[] = [];
  const table: number[] = [];
  const store = (data: Uint8Array) => {
    if (!data.length) return end;
    const start = sectors.length;
    for (let offset = 0; offset < data.length; offset += size) {
      const sector = Buffer.alloc(size);
      sector.set(data.subarray(offset, offset + size));
      sectors.push(sector);
      table.push(offset + size < data.length ? sectors.length : end);
    }
    return start;
  };
  return {
    store,
    body: () => Buffer.concat(sectors),
    table: () => {
      const bytes = Buffer.alloc(Math.ceil(table.length / 128) * 512, 0xff);
      table.forEach((value, index) => bytes.writeUInt32LE(value, index * 4));
      return bytes;
    },
  };
}

export function sampleCompound(root: Storage): Buffer {
  const blocks = allocation(512);
  const mini = allocation(64);
  const entries: Buffer[] = [];
  const entry = (name: string, type: number) => {
    const bytes = Buffer.alloc(128);
    entries.push(bytes);
    bytes.write(name, 'utf16le');
    bytes.writeUInt16LE(name.length * 2 + 2, 64);
    bytes[66] = type;
    bytes[67] = 1;
    bytes.fill(0xff, 68, 80);
    return bytes;
  };
  const chain = (record: Buffer, first: number, size: number) => {
    record.writeUInt32LE(first, 116);
    record.writeUInt32LE(size, 120);
  };
  function children(storage: Storage): number {
    const names = Object.keys(storage).sort(
      (a, b) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : 1),
    );
    const bottom = Math.floor(Math.log2(names.length));
    function branch(first: number, last: number, depth: number): number {
      if (first >= last) return none;
      const middle = Math.floor((first + last) / 2);
      const name = names[middle]!;
      const value = storage[name]!;
      const id = entries.length;
      const node = entry(name, ArrayBuffer.isView(value) ? 2 : 1);
      if (depth && depth === bottom) node[67] = 0;
      if (ArrayBuffer.isView(value)) {
        const writer = value.length < 4096 ? mini : blocks;
        chain(node, writer.store(value), value.length);
      } else {
        node.writeUInt32LE(children(value), 76);
      }
      node.writeUInt32LE(branch(first, middle, depth + 1), 68);
      node.writeUInt32LE(branch(middle + 1, last, depth + 1), 72);
      return id;
    }
    return branch(0, names.length, 0);
  }
  const main = entry('Root Entry', 5);
  main.writeUInt32LE(children(root), 76);
  const data = mini.body();
  chain(main, blocks.store(data), data.length);
  const header = Buffer.alloc(512);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  header.writeUInt16LE(0x3e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(1, 44);
  header.writeUInt32LE(blocks.store(Buffer.concat(entries)), 48);
  header.writeUInt32LE(4096, 56);
  const miniTable = mini.table();
  header.writeUInt32LE(blocks.store(miniTable), 60);
  header.writeUInt32LE(miniTable.length / 512, 64);
  header.writeUInt32LE(end, 68);
  header.fill(0xff, 76);
  const contents = blocks.body();
  const fat = contents.length / 512;
  if (fat >= 128) throw new Error('Compound sample needs more than one FAT sector.');
  header.writeUInt32LE(fat, 76);
  const table = blocks.table();
  table.writeUInt32LE(0xfffffffd, fat * 4);
  return Buffer.concat([header, contents, table]);
}
