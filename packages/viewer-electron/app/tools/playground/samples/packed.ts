import { crc32, gunzipSync, gzipSync, zstdCompressSync } from 'node:zlib';
import type { Sample } from '@tools/playground/types';
import { sample, tar } from './documents';

const note = 'Field notes\nA walk by the river.\n';

/** One stored member, constructed from the RAR 5 header layout at https://www.rarlab.com/technote.htm. */
function rarNote(filename = 'Field.txt', contents = Buffer.from(note)) {
  const name = Buffer.from(filename);
  if (contents.length >= 128 || name.length >= 80)
    throw new Error('Sample exceeds the short header size.');
  const checksum = (data: Buffer) => {
    const output = Buffer.alloc(4);
    output.writeUInt32LE(crc32(data));
    return output;
  };
  const header = (...fields: number[]) => {
    const data = Buffer.from([fields.length, ...fields]);
    return Buffer.concat([checksum(data), data]);
  };
  return Buffer.concat([
    Buffer.from('526172211a070100', 'hex'),
    header(1, 0, 0),
    header(
      2,
      2,
      contents.length,
      4,
      contents.length,
      32,
      ...checksum(contents),
      0,
      0,
      name.length,
      ...name,
    ),
    contents,
    header(5, 0, 0),
  ]);
}

// Each archive contains one Field.txt. Generated with libarchive and Python's lzma, bz2 and tarfile.
// The ISO is stored gzip-compressed here to keep its zero padding out of the source.
const encoded = (input: string) => Buffer.from(input, 'base64');
const bytes = {
  xz: encoded(
    '/Td6WFoAAATm1rRGAgAhARYAAAB0L+WjAQAgRmllbGQgbm90ZXMKQSB3YWxrIGJ5IHRoZSByaXZlci4KAAAAAAkbs9uecvzVAAE5Ic8oa2IftvN9AQAAAAAEWVo=',
  ),
  'tar.xz': encoded(
    '/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj4Cf/AHxdACMaSKbtgcAUFj/mpwhTxzpZVGvqyA+ELmh+gqCMnIrlJj0N1gd4IJQsfv1WQBsI2fdW3eiPrg55QrKZE3oE/BmUp28v4re1stbVCpDVYFGpr5HQwX/5S4id90wiGXfQMzhDv+B59OabGpwjEMy6jhVZzkt2H8+Kakl3sAAATs681+hG15EAAZgBgFAAAMjx5Y6xxGf7AgAAAAAEWVo=',
  ),
  bz2: encoded(
    'QlpoOTFBWSZTWV7X7HEAAATVgAAQQAEhADZtnaAgACIjQGTQ0PUKBpoZGTEeTIovy5BX24BOlW4npHEGsR8XckU4UJBe1+xx',
  ),
  'tar.bz2': encoded(
    'QlpoOTFBWSZTWU42l60AAHHfgOqQQAF3gCEAAIB2bZ/gCAggAHQaUyaAMgNMgGhtQZSND1NHqAAAAPuHB4ggI0gghd2IFkSEEEMAXh/XLP29W1uBSQEHoIIY1qG6OnnzN8ojquA7gIqHQzmcIU+oSmSJ8mruLErPEiID8XckU4UJBONpetA=',
  ),
  '7z': encoded(
    'N3q8ryccAAN1Ilv7LAAAAAAAAABGAAAAAAAAAKDCVqQAIxpIpu2Ba23IcLvPZyWnnd8xjH+EKpqWPMBn0Ee1jAiGR8sU63//+s2AAAEEBgABCSwABwsBAAEjAwEBBV0AAIAADCEACAoBv/E8qgAABQERFQBGAGkAZQBsAGQALgB0AHgAdAAAABUGAQAggKSBAAA=',
  ),
  cpio: encoded(
    'MDcwNzAxMDAwMDAwMDAwMDAwODFhNDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMjEwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDBhMDAwMDAwMDBGaWVsZC50eHQARmllbGQgbm90ZXMKQSB3YWxrIGJ5IHRoZSByaXZlci4KAAAAMDcwNzAxMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMTAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDBiMDAwMDAwMDBUUkFJTEVSISEhAAAAAA==',
  ),
  xar: encoded(
    'eGFyIQAcAAEAAAAAAAABZAAAAAAAAAKjAAAAAXicdVJJUsMwELzzCpfvRhrLW1IT58YL4AGKNLJVeEnZCmV4PZZiQ1HASd2tUc+iwfPSd9EbTbMdh1MMjzyOaFCjtkNzil+en5IqPtcPuMipfojQjWo9IlQTSbe+SJztqU55WiSQJiCegR9zOEKB7GdIeNSSep1vfTS7945O8dxKiP1NhKMxM7maI9tQUGf74c2RBeAt2O4RmLEdRVavZW82g1xTPVnq9KNbHLLAw417v1Lt45EFGEQ7jJp80jsIWh+kIsuQ9V/izWof5o/Amztvdq6lkwFF2NHQuLbOANkG7/rWV/qzxa1HIb57XLX9A/ZByeu1sypMky1J82GvMdtC5aRa+0Y6+Xu4AoBTXla60KnSXBSVMukBclGW6pAKKktjigOlyH4Z7bUsbpLK/ZsBirKSh0xkFy2AG+AVXCA3BMUl5/wiDJGRXOXIfjvdh8f26SHzH+TXjIU9Qxa27hO3YsoSHcrJEBjmA8lXcHS0eLVQVDsW4tx4nHPLTM1JUcjLL0kt5nJUKE/MyVZIqlQoyUhVKMosSy3S4wIAwd8LJHicdVJJUsMwELzzCpfvRhrLW1IT',
  ),
  iso: gunzipSync(
    encoded(
      'H4sIAAAAAAACE+3c32vbRhwA8FOgLGRdGaOMUvrjOrq34cXxUmj35MryIhZbRlK69mn0h6FhaTayrO1eBn0ae9tfs8f9R2VPfd5kO6br2iwMyhrcz0eWT5ZOdydZ8OXO5kIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJK0t7raTkKvW36VD+Oh0l5ZDA4/HOfl/fZC8i/1Nq/JGpaXw8ps18rp54c/nLx9FM7NPp0Ly5NkOfx08r2TnfeXl+bnR96ozfx6t0w38htZ7LTWW50Fv9y11bUr7bV2p7223m5fWV1dfmnH6j+El3J4aN92gg7HxtJB/A+9cDvshUdhO+yG+IolbXKUoQiDVx59Kf5//Gn2n+P/meeHz87i//nZp/OHxf9D2mL5v5ad5nm5M31y7ob7zfbDMG72dkIrrDdr51i08fVlEv8R/1kgf87jPwDw1siH/SJWP+zG3vhubHdie+3aevta+8p0rHNlZ/vO7b2797cfjmfju+4XACyCZPobu/4/AAAALHb/P0z+X28AAAAAABa6/38++P0fAAAAFr3/Hybz6xgAAAAAgAX265Fz7Fejd5Lf/whleSJ5Mrr5SfKgO8nXfbA0O2/p2XTsIHl2MHv/6Xl5df9scuqgsBeTNDuXXJjlujBvx9ODZPeo9iSvsSHhu3BxlunipVl6qZ8kS2Fa9aS2d/t5ttlr1Tfrz9uTen8ZDk4lob893rnX2n+8P2nF5SeT855cPuwGzyuo+ycMsgBwXBw9x/6ROZLPjoiiH4R+2A7jsBPuhVbYD4+bFQB4c7LyabJS/9z0qvPR1+2rV9vdeiOLZZF+Gcu890UW82GdlelGd9hsj8qiLtJic7JxI+9lVay2RqOirGO/KOOoqPKbsZ9vZrG6VdXZIFbZoDus87QabWbdKotpMay7aR17eZXG0db1zbzayMrpydUoS/N+nnbrvBjGqtgq06wVmxKyv2VsqmyKa/rkzeawaUQ+6Ja34o1ic2uQxaY5aXMRdTErcF7XZILjcjAttuXrBoCp6Vh23P12f/z9Sjc+ur3zTbzzY9y/P4572w/He60VtwgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgGPgL7N4++4AsAUA',
    ),
  ),
  ar: encoded(
    'ITxhcmNoPgpGaWVsZC50eHQgICAgICAgMCAgICAgICAgICAgMCAgICAgMCAgICAgMTAwNjQ0ICAzMyAgICAgICAgYApGaWVsZCBub3RlcwpBIHdhbGsgYnkgdGhlIHJpdmVyLgoK',
  ),
  rar: rarNote(),
  zst: zstdCompressSync(note),
  'tar.zst': zstdCompressSync(tar({ 'Field.txt': note })),
};
export function packedSamples(): Sample[] {
  const aliases = {
    txz: bytes['tar.xz'],
    tbz: bytes['tar.bz2'],
    tbz2: bytes['tar.bz2'],
    tzst: bytes['tar.zst'],
    zstd: bytes.zst,
    'tar.zstd': bytes['tar.zst'],
  };
  return Object.entries({ ...bytes, ...aliases }).map(([format, data]) => {
    const stream = ['xz', 'bz2', 'zst', 'zstd'].includes(format);
    return sample(
      'previews/archives/Field' + (stream ? '.txt' : '') + '.' + format,
      [format],
      stream ? 'Read the note' : 'List and read Field.txt',
      'One field note in a ' + format + ' file.',
      data,
    );
  });
}

function cabinet() {
  const data = Buffer.from(note),
    name = Buffer.from('Field.txt\0');
  // One folder, one file, one uncompressed data block.
  const body = 60 + name.length,
    header = Buffer.alloc(body + 8);
  header.write('MSCF');
  header.writeUInt32LE(header.length + data.length, 8);
  header.writeUInt32LE(44, 16);
  header.set([3, 1, 1, 0, 1, 0], 24);
  header.writeUInt32LE(body, 36);
  header.writeUInt16LE(1, 40);
  header.writeUInt32LE(data.length, 44);
  header.writeUInt16LE(0x5c21, 54);
  header.set(name, 60);
  header.writeUInt16LE(data.length, body + 4);
  header.writeUInt16LE(data.length, body + 6);
  return Buffer.concat([header, data]);
}
function debianPackage() {
  const control =
    'Package: viewer-field-notes\nVersion: 1.0\nMaintainer: Sample <sample@example.org>\nArchitecture: all\nDescription: One note\n';
  const file = (name: string, bytes: Buffer) => {
    const header =
      (name + '/').padEnd(16) +
      '0'.padEnd(12) +
      '0'.padEnd(6) +
      '0'.padEnd(6) +
      '100644'.padEnd(8) +
      String(bytes.length).padEnd(10) +
      '`\n';
    return Buffer.concat([Buffer.from(header), bytes, Buffer.from(bytes.length % 2 ? '\n' : '')]);
  };
  return Buffer.concat([
    Buffer.from('!<arch>\n'),
    file('debian-binary', Buffer.from('2.0\n')),
    file('control.tar.gz', gzipSync(tar({ control }))),
    file('data.tar.gz', gzipSync(tar({ 'usr/share/doc/viewer-field-notes/Field.txt': note }))),
  ]);
}
export function containerSamples(): Sample[] {
  // libarchive wrote the XAR and 7-Zip containers. Both comics use the same two-colour PNG page.
  const types = {
    cab: cabinet(),
    deb: debianPackage(),
    pkg: encoded(
      'eGFyIQAcAAEAAAAAAAABagAAAAAAAAKoAAAAAXicdVJLboMwEN3nFIg9tY2Ngcghm6onSA9g7IFY5ROBE5GcvthAqyjtym/ezLz5eMRxapvgBsNo+u4QkjccBtCpXpuuPoSfp48oC4/FTkxyKHaBsL2an0CoAaSdMyJrWihiHPOIxBGhJ4L3SbqnsUDPIT7pDOprvLbBaO8NHMLxLEnoPIHoq2oEW2CBVuTZ0TycuEAeOAm0aXirMg0ERs9trzKdnEu9m9EOpry64gJ5yjvt/QKFSxHIQ0+artfg6i7Ac62nOGMCtT/k1WgX5h5v14tdb7aWVnoUiAa62p4LQrlAK14c62zx85jrnCQjv4PO5PYL27bk5dIY5VeKpqh+mEuI1lA5qLO5gY7+3jBPc1bSROeQS1wCZ5RjlnGMM5pUScXSWGaxKpVAL0JbL5MdpLL/VsgZySiBtCqTnAFlleQSU5LmXKuUEs0TyOI0ma/iVWlZH9r2J5D7IndryB+bQP70vgGA7ctrPDO8BbyjePPM0jkHoeII9Zvvrzx4nG2OMQ7CMBAEv2JdHwzUjtPxAST6yCxw0tkOvjNCvJ5IQEc7Gu1smJ5Z3ANNuZaRdpstTTFwUZtF0IZr50FT48Vc5nJckE4/d08xGJsgHhhydqUaNPgPCnWx1VKXulrN/MJIBWuHXMO9c8N3Vke6zKIgH0O6VU7QoXYTLliJ//ckvgEFSUGueJx1UktugzAQ3ecUiD21jY2ByCE=',
    ),
    cbr: rarNote(
      'Page 1.png',
      encoded(
        'iVBORw0KGgoAAAANSUhEUgAAACAAAAAoCAIAAAAQS2/OAAAANUlEQVR4nO3NMQ0AMAgAMMTMyoTwIW/P/GGBh69J/8a5uSoEAoFAIBCMgvpvlUAgEAgEgpEGZex522gDOrUAAAAASUVORK5CYII=',
      ),
    ),
    cb7: encoded(
      'N3q8ryccAAO45tZhdQAAAAAAAABIAAAAAAAAADjbjmoARJQFxHon9vfuiY5QkIizqtVQKD5+bt9O4GIby86wXL7j9cg5msFj4NWRq7gWtJ2+2jifthxfO6Vg64p/icnRr48T7nstc1spTa20O4P4VE8j4pdmklhYfDRBWPF0m4UOX2OQuxPBk47cZntno/SZ//CalAABBAYAAQl1AAcLAQABIwMBAQVdAACAAAxuAAgKAecGOesAAAUBERcAUABhAGcAZQAgADEALgBwAG4AZwAAABUGAQAggKSBAAA=',
    ),
  };
  return Object.entries(types).map(([format, data]) =>
    sample(
      'previews/archives/Walk.' + format,
      [format],
      'Read the contents without installing or extracting',
      'A ' + format + ' sample with a single page or document and no executable code.',
      data,
    ),
  );
}
