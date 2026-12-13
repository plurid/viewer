import { describe, expect, it } from 'vitest';
import { readMessage, messagePage, messageAttachment } from '../src/domain/previews/mail/message';
import { outlookMessage } from '../src/domain/previews/mail/outlook';
import { sampleCompound } from '../tools/playground/samples/compound';

function attributes(encoding: number, language: number) {
  const values = Buffer.alloc(64);
  values.writeUInt32LE(0x3fde0003, 32);
  values.writeUInt32LE(encoding, 40);
  values.writeUInt32LE(0x3ff10003, 48);
  values.writeUInt32LE(language, 56);
  return values;
}

describe('Outlook property streams', () => {
  it.each([65001, 1251])(
    'keeps German message fields separate from the HTML code page %i',
    (encoding) => {
      const html = encoding === 65001 ? Buffer.from('<b>ü</b>') : Buffer.from([0xaf, 0xe6, 0xe0]);
      const source = outlookMessage(
        sampleCompound({
          '__properties_version1.0': attributes(encoding, 1031),
          '__substg1.0_0037001E': Buffer.from('Küste', 'latin1'),
          '__substg1.0_1000001E': Buffer.from('März', 'latin1'),
          '__substg1.0_10130102': html,
        }),
      );
      expect(readMessage(source)).toMatchObject({ subject: 'Küste', text: 'März' });
      expect(messagePage(source).html).toContain(encoding === 65001 ? '<b>ü</b>' : 'Їжа');
    },
  );

  it('does not follow a linked file or turn an embedded message into a byte attachment', () => {
    const source = outlookMessage(
      sampleCompound({
        '__properties_version1.0': attributes(65001, 1033),
        '__attach_version1.0_#00000000': {
          '__substg1.0_370D001F': Buffer.from('file:///unavailable', 'utf16le'),
        },
        '__attach_version1.0_#00000001': {
          '__substg1.0_3701000D': { '__properties_version1.0': attributes(65001, 1033) },
        },
      }),
    );
    expect(readMessage(source)).toMatchObject({ attachments: [], limited: true });
    expect(messageAttachment(source, 0)).toBeUndefined();
  });

  it('reads a directly attached message without placing it in the file save list', () => {
    const source = outlookMessage(
      sampleCompound({
        '__properties_version1.0': attributes(65001, 1033),
        '__attach_version1.0_#00000000': {
          '__substg1.0_3701000D': {
            '__properties_version1.0': Buffer.alloc(24),
            '__substg1.0_0037001F': Buffer.from('Forwarded estimate', 'utf16le'),
            '__substg1.0_1000001F': Buffer.from('Field report', 'utf16le'),
          },
        },
      }),
    );
    expect(readMessage(source)).toMatchObject({
      limited: false,
      attachments: [],
      attached: [{ subject: 'Forwarded estimate', text: 'Field report', html: false }],
    });
    expect(messageAttachment(source, 0)).toBeUndefined();
  });

  it('rejects other compound files and broken property lists', () => {
    expect(() => outlookMessage(sampleCompound({ Book: Buffer.alloc(12) }))).toThrow(/Outlook/);
    expect(() =>
      outlookMessage(sampleCompound({ '__properties_version1.0': Buffer.alloc(33) })),
    ).toThrow(/incomplete/);
  });
});
