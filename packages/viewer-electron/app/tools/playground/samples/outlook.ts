import type { Storage } from './compound';
import { sampleCompound } from './compound';

function properties(
  fields: Record<string, string | number | bigint | Uint8Array>,
  attachments?: number | 'embedded',
) {
  const size = attachments === undefined ? 8 : attachments === 'embedded' ? 24 : 32;
  const header = Buffer.alloc(size + Object.keys(fields).length * 16);
  if (typeof attachments === 'number') {
    header.writeUInt32LE(attachments, 12);
    header.writeUInt32LE(attachments, 20);
  }
  const storage: Storage = { '__properties_version1.0': header };
  for (const [index, [tag, value]] of Object.entries(fields).entries()) {
    const at = size + index * 16;
    header.writeUInt32LE(Number.parseInt(tag, 16), at);
    header.writeUInt32LE(6, at + 4);
    if (typeof value === 'number') header.writeUInt32LE(value, at + 8);
    else if (typeof value === 'bigint') header.writeBigUInt64LE(value, at + 8);
    else {
      const data = typeof value === 'string' ? Buffer.from(value, 'utf16le') : value;
      storage['__substg1.0_' + tag] = data;
      header.writeUInt32LE(data.length + (typeof value === 'string' ? 2 : 0), at + 8);
    }
  }
  return storage;
}

/** A Unicode Outlook message with a plain body, an HTML alternative and two file attachments. */
export function outlookSample(picture: Uint8Array) {
  const html =
    '<h2>Harbor survey</h2><p>Meet at <b>09:30</b> by the west pier.</p>' +
    '<img src="cid:sketch@survey" alt="Sketch"><img src="https://remote.invalid/logo">' +
    '<script>untrusted()</script>';
  return sampleCompound({
    ...properties(
      {
        '001A001F': 'IPM.Note',
        '0037001F': 'Harbor survey',
        '00390040': BigInt(Date.UTC(2026, 2, 14, 8, 30) + 11644473600000) * 10000n,
        '0C1A001F': 'Zoë Rivers',
        '0C1F001F': 'zoe@example.invalid',
        '0E04001F': 'Field team',
        '1000001F': 'Meet at 09:30 by the west pier.',
        '10130102': Buffer.from(html),
        '3FDE0003': 65001,
        '340D0003': 0x40000,
      },
      3,
    ),
    '__attach_version1.0_#00000000': properties({
      '37050003': 1,
      '3707001F': 'Notes.txt',
      '370E001F': 'text/plain',
      '37010102': Buffer.from('Bring a notebook.\r\n'),
    }),
    '__attach_version1.0_#00000001': properties({
      '37050003': 1,
      '3707001F': 'Sketch.png',
      '370E001F': 'image/png',
      '3712001F': 'sketch@survey',
      '37010102': picture,
    }),
    '__attach_version1.0_#00000002': {
      ...properties({ '37050003': 5 }),
      '__substg1.0_3701000D': properties(
        {
          '001A001F': 'IPM.Note',
          '0037001F': 'Earlier schedule',
          '0C1A001F': 'Iris Walker',
          '0E04001F': 'Zoë Rivers',
          '1000001F': 'The tide will turn at 10:15. Allow twenty minutes for the walk.',
        },
        'embedded',
      ),
    },
  });
}
