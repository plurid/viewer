import { expect, it } from 'vitest';
import { readStatement, readInvoice } from '../src/domain/previews/records/statements';

it('reads SGML and XML OFX with exact decimal totals, separate currency groups and repeated transaction IDs', () => {
  const header = 'OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n';
  const text =
    '<OFX><STMTRS><CURDEF>USD<BANKTRANLIST><STMTTRN><DTPOSTED>20260301120000.000[-5:EST]<TRNAMT>0.10<FITID>5<NAME>Station &amp; Cafe</STMTTRN><STMTTRN><TRNAMT>0.20<FITID>5</STMTTRN></BANKTRANLIST></STMTRS><STMTRS><CURDEF>EUR<BANKTRANLIST><STMTTRN><TRNAMT>-123456789012345.67</STMTTRN></BANKTRANLIST></STMTRS></OFX>';
  const table = readStatement(header + text, 'ofx');
  expect(table.rows).toHaveLength(3);
  expect(table.rows[0]!.cells.map((c) => c.value)).toEqual(
    expect.arrayContaining(['Station & Cafe', '0.10', '2026-03-01', 'USD']),
  );
  expect(table.facts).toEqual(['USD 0.30', 'EUR -123456789012345.67']);
  expect(table.notice).toMatch(/repeated/i);
  const xml =
    '<OFX><CCSTMTRS><CURDEF>GBP</CURDEF><BANKTRANLIST><STMTTRN><TRNAMT>-8.20</TRNAMT><NAME>Workshop</NAME></STMTTRN></BANKTRANLIST></CCSTMTRS></OFX>';
  expect(readStatement(xml, 'qfx').facts).toEqual(['GBP -8.20']);
});
it('keeps ambiguous QIF dates and splits in source form and excludes investment and category records', () => {
  const table = readStatement(
    '!Type:Cat\nNFood\n^\n!Type:Bank\nD1/2/26\nT-1,345.12\nPMarket\nSFood\n$-1000.00\nSTravel\n$-345.12\n^\n!Type:Invst\nT21\n^\n',
    'qif',
  );
  expect(table.rows).toHaveLength(1);
  expect(table.rows[0]!.cells.map((c) => c.value)).toEqual(
    expect.arrayContaining(['1/2/26', '-1,345.12', 'Market']),
  );
  expect(table.facts).toEqual(['No currency -1345.12']);
  expect(table.notice).toMatch(/split/i);
});
it('withholds totals if an amount is ambiguous or incomplete', () => {
  expect(readStatement('!Type:Bank\nT1,2\n^\nT12.50\n^', 'qif').facts).toEqual([]);
  expect(readStatement('!Type:Bank\nT12.50\n^\nT2.40', 'qif').facts).toEqual([]);
});
it('reads UBL invoice lines and checks their sum against the stated line extension only', () => {
  const body =
    '<Invoice><cbc:ID>M123</cbc:ID><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">15.00</cbc:LineExtensionAmount><cbc:PayableAmount currencyID="EUR">18.00</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="EA">3</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">15.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Hinge</cbc:Name></cac:Item></cac:InvoiceLine></Invoice>';
  const invoice = readInvoice(body);
  expect(invoice.rows[0]!.cells.map((x) => x.value)).toContain('Hinge');
  expect(invoice.facts).toContain('Payable EUR 18.00');
  expect(invoice.notice).toBeUndefined();
  expect(readInvoice(body.replace('15.00', '15.50')).notice).toMatch(/differ/);
  expect(readInvoice(body.replace('currencyID="EUR"', 'currencyID="USD"')).notice).toMatch(
    /currenc/i,
  );
});
