import type { Sample } from '@tools/playground/types';
import { sample } from './documents';

export function dbfSample() {
  const fields: [string, string, number][] = [
    ['PART', 'C', 18],
    ['PRICE', 'N', 12],
    ['RECEIVED', 'D', 8],
  ];
  const start = 33 + 32 * fields.length,
    step = 39;
  const bytes = Buffer.alloc(start + 3 * step + 1);
  bytes.set([3, 126, 3, 11], 0);
  bytes.writeUInt32LE(3, 4);
  bytes.writeUInt16LE(start, 8);
  bytes.writeUInt16LE(step, 10);
  bytes[29] = 0x03;
  fields.forEach(([name, kind, width], i) => {
    const at = 32 + i * 32;
    bytes.write(name, at);
    bytes.write(kind, at + 11);
    bytes[at + 16] = width;
    if (kind === 'N') bytes[at + 17] = 2;
  });
  bytes[start - 1] = 13;
  for (const [i, name] of ['Panneau', 'Deleted part', 'Spacer'].entries()) {
    bytes.write(
      (i === 1 ? '*' : ' ') + name.padEnd(18) + (i ? '5.00' : '120.40').padStart(12) + '20260310',
      start + i * step,
    );
  }
  bytes[bytes.length - 1] = 26;
  return bytes;
}
const statement =
  '<?xml version="1.0" encoding="UTF-8"?><?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR</CURDEF><BANKTRANLIST><DTSTART>20260301</DTSTART><DTEND>20260331</DTEND><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260311</DTPOSTED><TRNAMT>-45.70</TRNAMT><FITID>evt-001</FITID><NAME>Stationery</NAME></STMTTRN><STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260312</DTPOSTED><TRNAMT>83.40</TRNAMT><FITID>evt-002</FITID><NAME>Refund</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>';
const invoice =
  '<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"><cbc:ID>INV-104</cbc:ID><cbc:IssueDate>2026-03-11</cbc:IssueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">40.80</cbc:LineExtensionAmount><cbc:PayableAmount currencyID="EUR">40.80</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="EA">4</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">40.80</cbc:LineExtensionAmount><cac:Item><cbc:Name>Print paper</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">10.20</cbc:PriceAmount></cac:Price></cac:InvoiceLine></Invoice>';
const operations = '{"event":"open","id":9007199254740993}\n{"event":"preview","format":"pdf"}\n';
const http = JSON.stringify({
  log: {
    version: '1.2',
    creator: { name: 'Viewer playground', version: '1' },
    entries: [
      {
        startedDateTime: '2026-03-01T10:00:00Z',
        time: 12.45,
        request: {
          method: 'GET',
          url: 'https://example.org/Field.txt?file=1',
          httpVersion: 'HTTP/2',
          cookies: [],
          headers: [],
          queryString: [{ name: 'file', value: '1' }],
          headersSize: -1,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: 'OK',
          httpVersion: 'HTTP/2',
          headers: [],
          cookies: [],
          content: { mimeType: 'text/plain', size: 10 },
          redirectURL: '',
          headersSize: -1,
          bodySize: 10,
        },
        cache: {},
        timings: { send: 1, wait: 10, receive: 1.45 },
      },
    ],
  },
});

export function recordSamples(): Sample[] {
  return [
    ...['ofx', 'qfx', 'qbo'].map((ext) =>
      sample(
        'previews/data/Bank.' + ext,
        [ext],
        'Transaction table',
        'An OFX transaction list without account numbers.',
        statement,
      ),
    ),
    ...['ubl', 'xml'].map((ext) =>
      sample(
        'previews/data/Order.' + ext,
        [ext],
        'Invoice lines',
        'One illustrative UBL invoice line with a stated total.',
        invoice,
      ),
    ),
    sample(
      'previews/data/Account.qif',
      ['qif'],
      'Transaction table',
      'A bank transaction in a Quicken export.',
      '!Type:Bank\nD03/11/26\nT-45.70\nPStationery\nLOffice\n^\n',
    ),
    ...['jsonlines', 'ndjson'].map((ext) =>
      sample(
        'previews/data/Events.' + ext,
        [ext],
        'Filter events',
        'An event log with a long integer ID.',
        operations,
      ),
    ),
    sample(
      'previews/data/Requests.har',
      ['har'],
      'Request table',
      'A single illustrative HTTP request.',
      http,
    ),
    sample(
      'previews/data/Inventory.dbf',
      ['dbf'],
      'Inventory table',
      'Two visible records and one deleted marker.',
      dbfSample(),
    ),
  ];
}
