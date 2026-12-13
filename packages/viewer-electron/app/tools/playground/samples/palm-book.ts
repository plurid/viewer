/** Compact Palm database samples, including genuine KF8 skeleton and fragment tables. */
function integer(value: number) {
  const bytes = [128 | (value & 127)];
  while ((value >>>= 7)) bytes.unshift(value & 127);
  return Buffer.from(bytes);
}

function indexTable(layout: number[], rows: { name: string; mask: number; values: number[] }[]) {
  const head = Buffer.alloc(204 + layout.length);
  head.write('INDX');
  head.writeUInt32BE(192, 4);
  head.writeUInt32BE(2, 12);
  head.writeUInt32BE(1, 24);
  head.writeUInt32BE(65001, 28);
  head.writeUInt32BE(rows.length, 36);
  head.write('TAGX', 192);
  head.writeUInt32BE(12 + layout.length, 196);
  head.writeUInt32BE(1, 200);
  head.set(layout, 204);
  const data = Buffer.alloc(192);
  data.write('INDX');
  data.writeUInt32BE(192, 4);
  data.writeUInt32BE(1, 12);
  data.writeUInt32BE(rows.length, 24);
  const offsets = Buffer.alloc(4 + rows.length * 2);
  offsets.write('IDXT');
  let at = data.length;
  const items = rows.map((row, i) => {
    offsets.writeUInt16BE(at, 4 + 2 * i);
    const bytes = Buffer.concat([
      Buffer.from([row.name.length]),
      Buffer.from(row.name),
      Buffer.from([row.mask]),
      ...row.values.map(integer),
    ]);
    at += bytes.length;
    return bytes;
  });
  data.writeUInt32BE(at, 20);
  return [head, Buffer.concat([data, ...items, offsets])];
}

function bookText(modern: boolean) {
  const sections = [
    '<h1>Winter</h1><p>Pears in the cellar.</p><p>The old trees stand above the stream.</p>',
    '<h1>Spring</h1><p>The first blossoms.</p><img ' +
      (modern ? 'src="kindle:embed:0001?mime=image/png"' : 'recindex="00001"') +
      '/>',
  ];
  if (!modern)
    return [Buffer.from('<html><body>' + sections.join('<mbp:pagebreak/>') + '</body></html>')];
  const prefix = '<html><body>';
  const shell = prefix + '</body></html>';
  const starts = [0, shell.length + sections[0]!.length];
  const text = Buffer.from(sections.map((part) => shell + part).join(''));
  const flows = Buffer.alloc(20);
  flows.write('FDST');
  flows.writeUInt32BE(12, 4);
  flows.writeUInt32BE(1, 8);
  flows.writeUInt32BE(text.length, 16);
  return [
    text,
    ...indexTable(
      [2, 1, 1, 0, 3, 1, 2, 0, 4, 1, 4, 0, 6, 2, 8, 0, 0, 0, 0, 1],
      starts.map((start, i) => ({
        name: String(start + prefix.length).padStart(10, '0'),
        mask: 15,
        values: [0, i, i, 0, sections[i]!.length],
      })),
    ),
    ...indexTable(
      [1, 1, 3, 0, 6, 2, 12, 0, 0, 0, 0, 1],
      starts.map((start, i) => ({
        name: 'SKEL' + String(i).padStart(10, '0'),
        mask: 10,
        values: [1, 1, start, shell.length, start, shell.length],
      })),
    ),
    flows,
  ];
}

const dot = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

export function samplePalmBook(format: string, picture: Uint8Array = dot) {
  const modern = format === 'azw3';
  const content = bookText(modern);
  const size = modern ? 264 : 232;
  const head = Buffer.alloc(512);
  head.writeUInt16BE(1);
  head.writeUInt32BE(content[0]!.length, 4);
  head.writeUInt16BE(1, 8);
  head.writeUInt16BE(4096, 10);
  head.write('MOBI', 16);
  head.writeUInt32BE(size, 20);
  head.writeUInt32BE(2, 24);
  head.writeUInt32BE(65001, 28);
  head.writeUInt32BE(41, 32);
  head.writeUInt32BE(modern ? 8 : 6, 36);
  head.fill(255, 40, 80);
  head.writeUInt32BE(2, 80);
  head.writeUInt32BE(400, 84);
  const title = 'The orchard';
  head.writeUInt32BE(title.length, 88);
  head.write(title, 400);
  head.writeUInt32BE(9, 92);
  head.writeUInt32BE(modern ? 8 : 6, 104);
  head.writeUInt32BE(content.length + 1, 108);
  head.writeUInt32BE(64, 128);
  head.writeUInt32BE(0xffffffff, 168);
  head.writeUInt32BE(0xffffffff, 244);
  if (modern) {
    head.writeUInt32BE(6, 192);
    head.writeUInt32BE(1, 196);
    head.writeUInt32BE(2, 248);
    head.writeUInt32BE(4, 252);
  }
  const exth = size + 16;
  head.write('EXTH', exth);
  head.writeUInt32BE(27, exth + 4);
  head.writeUInt32BE(1, exth + 8);
  head.writeUInt32BE(100, exth + 12);
  head.writeUInt32BE(15, exth + 16);
  head.write('A. Vale', exth + 20);
  const records = [head, ...content, picture];
  const database = Buffer.alloc(80 + 8 * records.length);
  database.write('The_orchard');
  database.write('BOOKMOBI', 60);
  database.writeUInt16BE(records.length, 76);
  let offset = database.length;
  for (const [i, record] of records.entries()) {
    database.writeUInt32BE(offset, 78 + i * 8);
    database.writeUInt32BE(i * 2, 82 + i * 8);
    offset += record.length;
  }
  return Buffer.concat([database, ...records]);
}
