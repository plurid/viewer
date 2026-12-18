import { domainToUnicode } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  codeFieldsText,
  codeSymbologyLabel,
  hostInLetters,
  readCodeContent,
  validCheckDigit,
  validIBAN,
  wifiCodeText,
  withoutSecrets,
} from '../src/domain/barcodes/content';
import type { CodeContent } from '../src/domain/barcodes/content';

const fields = (content: CodeContent) =>
  Object.fromEntries(content.fields.map((item) => [item.label, item.value]));
const secrets = (content: CodeContent) =>
  content.fields.filter((item) => item.secret).map((item) => item.label);

describe('a web link in a code', () => {
  it('shows its host, path and query, and may be opened', () => {
    const read = readCodeContent('https://example.com/tickets/42?seat=12A&gate=B');
    expect(read.kind).toBe('link');
    expect(read.summary).toBe('example.com/tickets/42');
    expect(fields(read)).toEqual({
      Address: 'https://example.com/tickets/42?seat=12A&gate=B',
      Host: 'example.com',
      Path: '/tickets/42',
      'Query: seat': '12A',
      'Query: gate': 'B',
    });
    expect(read.address).toBe('https://example.com/tickets/42?seat=12A&gate=B');
    expect(read.refusal).toBeUndefined();
    expect(read.cautions).toEqual([]);
  });

  it('shows a host in its own letters beside the form it is sent in', () => {
    const read = readCodeContent('https://xn--mnchen-3ya.example/');
    expect(fields(read)).toMatchObject({
      Host: 'münchen.example',
      'Host as sent': 'xn--mnchen-3ya.example',
    });
    const typed = readCodeContent('https://bücher.example/katalog');
    expect(fields(typed)).toMatchObject({
      Host: 'bücher.example',
      'Host as sent': 'xn--bcher-kva.example',
    });
    for (const host of [
      'xn--mnchen-3ya.de',
      'xn--bcher-kva.example',
      'xn--e1afmkfd.xn--p1ai',
      'xn--80ak6aa92e.com',
      'xn--fsqu00a.xn--0zwm56d',
      'xn--maana-pta.com',
      'plain.example.com',
    ])
      expect(hostInLetters(host)).toBe(domainToUnicode(host));
    // not a valid encoded label: left as it is
    expect(hostInLetters('xn--!!!.example')).toBe('xn--!!!.example');
  });

  it('warns when a host mixes alphabets that look alike', () => {
    // the first letter is the Cyrillic а
    const read = readCodeContent('https://аpple.example/login');
    expect(read.cautions).toEqual([
      'The host mixes Latin and Cyrillic letters, which can imitate another address.',
    ]);
    expect(readCodeContent('https://пример.example/').cautions).toEqual([]);
  });

  it('is shown and not opened when it carries a user name or password', () => {
    const read = readCodeContent('https://admin:hunter2@example.com/');
    expect(read.kind).toBe('link');
    expect(read.address).toBeUndefined();
    expect(read.refusal).toBe(
      'The address holds a user name or password, so Viewer does not open it.',
    );
  });

  it('is never fetched to see where a short link leads', () => {
    const read = readCodeContent('https://sho.rt/x9');
    expect(fields(read)).toEqual({ Address: 'https://sho.rt/x9', Host: 'sho.rt', Path: '/x9' });
  });
});

describe('other addresses in a code', () => {
  it('reads an email address with its subject and message', () => {
    const read = readCodeContent('mailto:orders@example.com?subject=Order%2042&body=Two%20more');
    expect(read.kind).toBe('email');
    expect(fields(read)).toEqual({
      To: 'orders@example.com',
      Subject: 'Order 42',
      Message: 'Two more',
    });
    expect(read.address).toContain('mailto:orders@example.com');
  });

  it('shows a phone number, a text message and a place without opening anything', () => {
    const phone = readCodeContent('tel:+40212345678');
    expect([phone.kind, fields(phone), phone.address]).toEqual([
      'phone',
      { Number: '+40212345678' },
      undefined,
    ]);
    expect(phone.refusal).toBe('Viewer opens web and email addresses only, not phone numbers.');
    for (const text of [
      'sms:+40712345678?body=On%20my%20way',
      'SMSTO:+40712345678:On my way',
      'sms:+40712345678:On my way',
    ]) {
      const message = readCodeContent(text);
      expect([message.kind, fields(message)]).toEqual([
        'message',
        { Number: '+40712345678', Message: 'On my way' },
      ]);
      expect(message.address).toBeUndefined();
    }
    const place = readCodeContent('geo:44.4268,26.1025,80?q=Old+Town');
    expect([place.kind, place.summary, fields(place)]).toEqual([
      'place',
      '44.4268, 26.1025',
      { Latitude: '44.4268', Longitude: '26.1025', Altitude: '80 m', Label: 'Old Town' },
    ]);
    expect(readCodeContent('geo:144.4,26.1').kind).toBe('app-link');
  });

  it('labels any other scheme as an app link that Viewer never opens', () => {
    const read = readCodeContent('bitcoin:bc1qexampleaddress?amount=0.01');
    expect([read.kind, read.summary, read.address]).toEqual([
      'app-link',
      'bitcoin link',
      undefined,
    ]);
    expect(read.refusal).toBe(
      'This link belongs to an app (bitcoin). Viewer never opens app links.',
    );
    expect(readCodeContent('javascript:alert(1)').kind).toBe('app-link');
    expect(readCodeContent('file:///etc/hosts').address).toBeUndefined();
  });
});

describe('a Wi-Fi code', () => {
  it('reads the network name, security and a masked password, in any order', () => {
    const read = readCodeContent('WIFI:T:WPA;S:Field office;P:correct horse;H:true;;');
    expect(read.kind).toBe('wifi');
    expect(read.summary).toBe('Field office');
    expect(fields(read)).toEqual({
      'Network name': 'Field office',
      Security: 'WPA',
      'Hidden network': 'Yes',
      Password: 'correct horse',
    });
    expect(secrets(read)).toEqual(['Password']);
    expect(fields(readCodeContent('WIFI:S:Field office;P:pw;T:WPA2;;'))).toMatchObject({
      'Network name': 'Field office',
      Security: 'WPA',
    });
    expect(fields(readCodeContent('wifi:T:SAE;S:Lab;P:pw;;')).Security).toBe('WPA3');
  });

  it('keeps escaped semicolons, colons, commas and backslashes in the name and password', () => {
    const read = readCodeContent('WIFI:T:WPA;S:Café\\; back\\:room;P:a\\;b\\:c\\,d\\\\e\\"f;;');
    expect(fields(read)).toMatchObject({
      'Network name': 'Café; back:room',
      Password: 'a;b:c,d\\e"f',
    });
  });

  it('says so when the network has no password or the broken WEP', () => {
    const open = readCodeContent('WIFI:T:nopass;S:Guests;;');
    expect(fields(open)).toEqual({ 'Network name': 'Guests', Security: 'None' });
    expect(open.cautions).toEqual(['This network has no password: others can read its traffic.']);
    expect(readCodeContent('WIFI:T:WEP;S:Old;P:12345;;').cautions).toEqual([
      'WEP security is broken: others can read this network’s traffic.',
    ]);
  });

  it('is written with its special characters escaped, and reads back the same', () => {
    const card = {
      name: 'Café; back:room',
      security: 'WPA' as const,
      password: 'a;b:c,d\\e"f',
      hidden: true,
    };
    const text = wifiCodeText(card);
    expect(text).toBe('WIFI:T:WPA;S:Café\\; back\\:room;P:a\\;b\\:c\\,d\\\\e\\"f;H:true;;');
    expect(fields(readCodeContent(text))).toEqual({
      'Network name': card.name,
      Security: 'WPA',
      'Hidden network': 'Yes',
      Password: card.password,
    });
    expect(
      wifiCodeText({ name: 'Guests', security: 'nopass', password: 'unused', hidden: false }),
    ).toBe('WIFI:T:nopass;S:Guests;;');
  });
});

describe('a contact or an event in a code', () => {
  it('reads a vCard through the card reader', () => {
    const read = readCodeContent(
      [
        'BEGIN:VCARD',
        'VERSION:3.0',
        'N:Ionescu;Ana;;;',
        'FN:Ana Ionescu',
        'ORG:Atelier Nord',
        'TEL;TYPE=CELL:+40 712 345 678',
        'EMAIL:ana@example.com',
        'END:VCARD',
      ].join('\r\n'),
    );
    expect(read.kind).toBe('contact');
    expect(read.summary).toBe('Ana Ionescu');
    expect(fields(read)).toEqual({
      Name: 'Ana Ionescu',
      Organization: 'Atelier Nord',
      'Phone (cell)': '+40 712 345 678',
      Email: 'ana@example.com',
    });
  });

  it('reads a MECARD', () => {
    const read = readCodeContent(
      'MECARD:N:Ionescu,Ana;TEL:+40712345678;EMAIL:ana@example.com;ADR:,,Str. Lungă 4,Brașov,,500035,RO;NOTE:Calls after 10\\; not Fridays;;',
    );
    expect([read.kind, read.summary]).toEqual(['contact', 'Ana Ionescu']);
    expect(fields(read)).toEqual({
      Name: 'Ana Ionescu',
      Phone: '+40712345678',
      Email: 'ana@example.com',
      Address: 'Str. Lungă 4, Brașov, 500035, RO',
      Note: 'Calls after 10; not Fridays',
    });
  });

  it('reads an event, bare or in a calendar, with its times as written', () => {
    const lines = [
      'BEGIN:VEVENT',
      'SUMMARY:Site visit',
      'DTSTART;TZID=Europe/Bucharest:20270315T093000',
      'DTEND;TZID=Europe/Bucharest:20270315T110000',
      'LOCATION:North gate',
      'END:VEVENT',
    ];
    const expected = {
      Summary: 'Site visit',
      Starts: '2027-03-15 09:30 Europe/Bucharest',
      Ends: '2027-03-15 11:00 Europe/Bucharest',
      Location: 'North gate',
    };
    const bare = readCodeContent(lines.join('\r\n'));
    expect([bare.kind, bare.summary, fields(bare)]).toEqual(['event', 'Site visit', expected]);
    const wrapped = readCodeContent(
      ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\n'),
    );
    expect(fields(wrapped)).toEqual(expected);
  });
});

describe('a two-factor setup code', () => {
  const text =
    'otpauth://totp/Example%20Cloud:ana@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example%20Cloud&digits=8&period=60&algorithm=sha256';

  it('shows issuer, account and settings, with the secret masked and nothing to open', () => {
    const read = readCodeContent(text);
    expect(read.kind).toBe('one-time-password');
    expect(read.summary).toBe('Example Cloud: ana@example.com');
    expect(read.summary).not.toContain('JBSWY3DPEHPK3PXP');
    expect(fields(read)).toEqual({
      Type: 'Time-based',
      Issuer: 'Example Cloud',
      Account: 'ana@example.com',
      Algorithm: 'SHA256',
      Digits: '8',
      Period: '60 s',
      Secret: 'JBSWY3DPEHPK3PXP',
    });
    expect(secrets(read)).toEqual(['Secret']);
    expect(read.address).toBeUndefined();
    expect(read.cautions).toHaveLength(1);
  });

  it('fills in the defaults, and reads a counter-based one', () => {
    expect(fields(readCodeContent('otpauth://totp/ana?secret=ABC'))).toEqual({
      Type: 'Time-based',
      Account: 'ana',
      Algorithm: 'SHA1',
      Digits: '6',
      Period: '30 s',
      Secret: 'ABC',
    });
    expect(fields(readCodeContent('otpauth://hotp/Shop:ana?secret=ABC&counter=7'))).toMatchObject({
      Type: 'Counter-based',
      Issuer: 'Shop',
      Counter: '7',
    });
  });

  it('loses its secret in text for the clipboard and in a copy for anyone but the person', () => {
    const read = readCodeContent(text);
    expect(codeFieldsText(read)).not.toContain('JBSWY3DPEHPK3PXP');
    expect(codeFieldsText(read)).toContain('Issuer: Example Cloud');
    const hidden = withoutSecrets(read);
    expect(JSON.stringify(hidden)).not.toContain('JBSWY3DPEHPK3PXP');
    expect(fields(hidden).Secret).toBe('[hidden]');
    const wifi = withoutSecrets(readCodeContent('WIFI:T:WPA;S:Lab;P:tr0ub4dor;;'));
    expect(JSON.stringify(wifi)).not.toContain('tr0ub4dor');
  });
});

describe('a payment slip in a code', () => {
  it('reads a European credit transfer and checks the IBAN', () => {
    const read = readCodeContent(
      [
        'BCD',
        '002',
        '1',
        'SCT',
        'BKAUATWW',
        'Atelier Nord GmbH',
        'AT611904300234573201',
        'EUR149.90',
        '',
        'RF18539007547034',
        '',
        'Invoice 2027-014',
      ].join('\n'),
    );
    expect(read.kind).toBe('payment');
    expect(read.summary).toBe('Atelier Nord GmbH, 149.90 EUR');
    expect(fields(read)).toEqual({
      Beneficiary: 'Atelier Nord GmbH',
      IBAN: 'AT61 1904 3002 3457 3201',
      BIC: 'BKAUATWW',
      Amount: '149.90',
      Currency: 'EUR',
      Reference: 'RF18539007547034',
      Note: 'Invoice 2027-014',
    });
    expect(read.cautions).toEqual([
      'These fields are read from the code. No bank has confirmed them.',
    ]);
    expect(read.address).toBeUndefined();
  });

  it('says when an IBAN’s check digits do not match', () => {
    const read = readCodeContent(
      ['BCD', '002', '1', 'SCT', '', 'Atelier Nord GmbH', 'AT621904300234573201', 'EUR10'].join(
        '\n',
      ),
    );
    expect(read.cautions[0]).toBe('The IBAN’s check digits do not match its other characters.');
    expect(validIBAN('AT61 1904 3002 3457 3201')).toBe(true);
    expect(validIBAN('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(validIBAN('DE89370400440532013000')).toBe(true);
    expect(validIBAN('DE89370400440532013001')).toBe(false);
    expect(validIBAN('not an iban')).toBe(false);
  });

  it('reads a Swiss QR-bill', () => {
    const lines = [
      'SPC',
      '0200',
      '1',
      'CH4431999123000889012',
      'S',
      'Max Muster & Söhne',
      'Musterstrasse',
      '123',
      '8000',
      'Seldwyla',
      'CH',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '1949.75',
      'CHF',
      'S',
      'Simon Muster',
      'Musterstrasse',
      '1',
      '8000',
      'Seldwyla',
      'CH',
      'QRR',
      '210000000003139471430009017',
      'Order of 15 June',
      'EPD',
    ];
    const read = readCodeContent(lines.join('\r\n'));
    expect(read.kind).toBe('payment');
    expect(fields(read)).toEqual({
      Beneficiary: 'Max Muster & Söhne, Musterstrasse, 123, 8000, Seldwyla (CH)',
      IBAN: 'CH44 3199 9123 0008 8901 2',
      Amount: '1949.75',
      Currency: 'CHF',
      Payer: 'Simon Muster, Musterstrasse, 1, 8000, Seldwyla (CH)',
      Reference: '210000000003139471430009017',
      Message: 'Order of 15 June',
    });
    expect(read.summary).toBe('Max Muster & Söhne, 1949.75 CHF');
  });
});

describe('a product code', () => {
  it('reads a retail number from its own symbol and checks its last digit', () => {
    const read = readCodeContent('4006381333931', 'EAN13');
    expect([read.kind, read.summary, read.cautions]).toEqual([
      'product',
      'EAN-13 4006381333931',
      [],
    ]);
    expect(readCodeContent('4006381333932', 'EAN13').cautions).toEqual([
      'The check digit does not match the number.',
    ]);
    const book = readCodeContent('9780306406157', 'EAN13');
    expect([book.summary, fields(book)]).toEqual([
      'ISBN 9780306406157',
      { ISBN: '9780306406157', Symbology: 'EAN-13', Kind: 'Book' },
    ]);
    expect(readCodeContent('96385074', 'EAN8').cautions).toEqual([]);
    // the same digits in a QR code are text
    expect(readCodeContent('4006381333931', 'QR').kind).toBe('text');
    expect(readCodeContent('4006381333931').kind).toBe('text');
    expect(validCheckDigit('036000291452')).toBe(true);
    expect(validCheckDigit('036000291453')).toBe(false);
  });

  it('reads GS1 element strings in their printed form', () => {
    const read = readCodeContent('(01)09501101530003(17)271231(10)AB-123(21)000451');
    expect(read.kind).toBe('product');
    expect(read.summary).toBe('GTIN 09501101530003');
    expect(fields(read)).toEqual({
      GTIN: '09501101530003',
      Expires: '2027-12-31',
      Batch: 'AB-123',
      'Serial number': '000451',
    });
    expect(read.cautions).toEqual([]);
    expect(readCodeContent('(01)09501101530004').cautions).toEqual([
      'The check digit of (01) does not match.',
    ]);
    expect(readCodeContent('(note) not a code (01)').kind).toBe('text');
  });
});

describe('anything else in a code', () => {
  it('is text, with its length', () => {
    const read = readCodeContent('Shelf B4, bin 12');
    expect([read.kind, read.summary]).toEqual(['text', 'Shelf B4, bin 12']);
    expect(fields(read)).toEqual({ Text: 'Shelf B4, bin 12', Length: '16 characters' });
    expect(fields(readCodeContent('Grüße')).Length).toBe('5 characters, 7 bytes');
    expect(fields(readCodeContent('x')).Length).toBe('1 character');
  });

  it('is labeled JSON when it parses as JSON', () => {
    const read = readCodeContent('{"part":"A-42","qty":3}');
    expect(read.kind).toBe('text');
    expect(read.fields[0]).toEqual({ label: 'JSON', value: '{"part":"A-42","qty":3}' });
    expect(readCodeContent('{not json').fields[0]!.label).toBe('Text');
  });

  it('never reads an address out of a sentence, or fields out of very long text', () => {
    expect(readCodeContent('See https://example.com/ for hours').kind).toBe('text');
    expect(readCodeContent('example.com').kind).toBe('text');
    expect(readCodeContent('Note: bring the keys').kind).toBe('text');
    expect(readCodeContent('https://example.com/' + 'a'.repeat(9000)).kind).toBe('text');
  });
});

describe('the name of a symbol', () => {
  it('is the one printed on packaging, or the decoder’s own for one not listed', () => {
    expect(codeSymbologyLabel('QR')).toBe('QR code');
    expect(codeSymbologyLabel('EAN13')).toBe('EAN-13');
    expect(codeSymbologyLabel('DataMatrix')).toBe('Data Matrix');
    expect(codeSymbologyLabel('Code39FullASCII')).toBe('Code 39');
    expect(codeSymbologyLabel('Future')).toBe('Future');
  });
});
