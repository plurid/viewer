import { tr } from '@/domain/language/text';
import { parseXML, type XMLNode } from '@/domain/previews/data/xml';
import { decimalSum, equalDecimal } from './decimal';
import { rowOf, type RecordTable } from './table';

interface Statement {
  transactions: string[][];
  incomplete: boolean;
  split: boolean;
  ignored: boolean;
  repeated: boolean;
}
const transactionLimit = 30_000;
const empty = (): Statement => ({
  transactions: [],
  incomplete: false,
  split: false,
  ignored: false,
  repeated: false,
});

function readQIF(text: string) {
  const result = empty();
  let active = false;
  const fields = new Map<string, string>();
  for (const [part] of text.matchAll(/[^\n\r]+/g)) {
    const line = part.trim();
    if (line.startsWith('!')) {
      if (fields.size) result.incomplete = true;
      fields.clear();
      active = /^!type:(?:bank|cash|ccard|oth a|oth l)$/i.test(line);
      continue;
    }
    if (!active) {
      result.ignored = true;
      continue;
    }
    if (line === '^') {
      if (!fields.size) continue;
      if (result.transactions.length >= transactionLimit) {
        result.incomplete = true;
        break;
      }
      result.transactions.push([
        fields.get('D') ?? '',
        fields.get('P') ?? '',
        fields.get('T') ?? fields.get('U') ?? '',
        '',
        '',
        fields.get('M') ?? '',
        fields.get('L') ?? '',
        fields.get('N') ?? '',
      ]);
      fields.clear();
      continue;
    }
    const key = line[0] ?? '';
    if (key === 'S' || key === '$') result.split = true;
    if ('DPTUMLN'.includes(key)) {
      if (fields.has(key)) result.incomplete = true;
      fields.set(key, line.slice(1).trim());
    }
  }
  if (fields.size) result.incomplete = true;
  return result;
}
const unescapeText = (value: string) =>
  value.replace(
    /&(?:lt|gt|quot|apos|amp);/g,
    (s) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[s]!,
  );

/** OFX 1.x leaves scalar tags open. Transactions and their enclosing statements have end tags. */
function readOFX(text: string) {
  const result = empty(),
    ids = new Set<string>();
  if (!/<OFX\s*>/i.test(text) || /<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error('Unsupported statement.');
  let currency = '',
    transaction: Map<string, string> | undefined;
  const fields = new Set(['DTPOSTED', 'NAME', 'TRNAMT', 'TRNTYPE', 'MEMO', 'FITID', 'CHECKNUM']);
  for (const [, close, tag, raw] of text.matchAll(/<(\/?)([a-z0-9_.-]+)\s*>([^<]*)/gi)) {
    const key = tag!.toUpperCase();
    const value = unescapeText(raw!.trim());
    if (key === 'STMTRS' || key === 'CCSTMTRS') {
      if (transaction) result.incomplete = true;
      currency = '';
      transaction = undefined;
      ids.clear();
    } else if (key === 'CURDEF' && !close && !transaction) currency = value.toUpperCase();
    else if (key === 'STMTTRN') {
      if (!close) {
        if (transaction) result.incomplete = true;
        transaction = new Map();
        continue;
      }
      if (!transaction) {
        result.incomplete = true;
        continue;
      }
      if (result.transactions.length >= transactionLimit) {
        result.incomplete = true;
        break;
      }
      const field = (k: string) => transaction!.get(k) ?? '';
      const id = field('FITID');
      if (id && ids.has(id)) result.repeated = true;
      if (id) ids.add(id);
      const date = field('DTPOSTED').replace(/^(\d{4})(\d\d)(\d\d).*$/, '$1-$2-$3');
      if (!/^[A-Z]{3}$/.test(currency)) result.incomplete = true;
      result.transactions.push([
        date,
        field('NAME'),
        field('TRNAMT'),
        currency,
        field('TRNTYPE'),
        field('MEMO'),
        field('CHECKNUM'),
        id,
      ]);
      transaction = undefined;
    } else if (transaction && !close && fields.has(key)) {
      if (transaction.has(key)) result.incomplete = true;
      transaction.set(key, value);
    } else if (transaction && (key === 'CURRENCY' || key === 'ORIGCURRENCY'))
      result.incomplete = true;
  }
  if (transaction || !/<\/OFX\s*>/i.test(text)) result.incomplete = true;
  return result;
}

export function readStatement(text: string, extension: string): RecordTable {
  const qif = extension === 'qif';
  const data = qif ? readQIF(text) : readOFX(text);
  const totals = new Map<string, string[]>(),
    facts: string[] = [],
    notes: string[] = [];
  for (const row of data.transactions) {
    const currency = row[3] || 'No currency';
    if (!totals.has(currency)) totals.set(currency, []);
    totals.get(currency)!.push(row[2]!);
  }
  if (totals.size > 20) data.incomplete = true;
  if (!data.incomplete)
    for (const [currency, values] of totals) {
      const result = decimalSum(values, qif);
      if (result === undefined) {
        data.incomplete = true;
        break;
      }
      facts.push(currency + ' ' + result);
    }
  if (data.incomplete) notes.push('Incomplete or ambiguous amounts. Totals are hidden.');
  if (data.repeated) notes.push('Repeated transaction IDs. All rows are included.');
  if (data.split) notes.push('The table shows parent transactions. See Source for split details.');
  if (data.ignored) notes.push('Other QIF sections remain in Source.');
  return {
    label: tr('Transactions'),
    headers: [
      tr('Date'),
      tr('Name'),
      tr('Amount'),
      tr('Currency'),
      tr('Type'),
      tr('Memo'),
      qif ? tr('Category') : tr('Check{number}', { number: '' }),
      qif ? tr('Number') : tr('Transaction ID'),
    ],
    rows: data.transactions.map((row, i) => rowOf(i + 1, row)),
    facts: data.incomplete ? [] : facts,
    notice: notes.join(' ') || undefined,
  };
}

const localName = (node: XMLNode) => node.name.split(':').at(-1)!;
const children = (node: XMLNode | undefined, name: string) =>
  node?.children.filter(
    (child): child is XMLNode => typeof child !== 'string' && localName(child) === name,
  ) ?? [];
const one = (node: XMLNode | undefined, name: string) => children(node, name)[0];
const value = (node?: XMLNode) =>
  node?.children
    .filter((x) => typeof x === 'string')
    .join('')
    .trim() ?? '';
const field = (node: XMLNode | undefined, name: string) => value(one(node, name));

export function readInvoice(text: string): RecordTable {
  const root = parseXML(new TextEncoder().encode(text));
  const credit = localName(root) === 'CreditNote';
  if (!credit && localName(root) !== 'Invoice') throw new Error('Unsupported invoice.');
  const currency = field(root, 'DocumentCurrencyCode');
  const footer = one(root, 'LegalMonetaryTotal');
  const expected = one(footer, 'LineExtensionAmount'),
    pay = one(footer, 'PayableAmount');
  const lines = children(root, credit ? 'CreditNoteLine' : 'InvoiceLine');
  if (lines.length > transactionLimit) throw new Error('Too many invoice lines.');
  const amounts = lines.map((line) => one(line, 'LineExtensionAmount'));
  const sameCurrency =
    /^[A-Z]{3}$/.test(currency) &&
    [...amounts, expected].every((item) => item?.attributes.currencyID === currency);
  const sum = decimalSum(amounts.map(value));
  const warnings: string[] = [];
  if (!sameCurrency)
    warnings.push('Check missing or different currencies before comparing the lines.');
  else if (sum === undefined || decimalSum([value(expected)]) === undefined)
    warnings.push('Incomplete invoice line amounts.');
  else if (!equalDecimal(sum, value(expected)))
    warnings.push('The line amounts differ from the stated line total.');
  const facts = [field(root, 'ID'), field(root, 'IssueDate')].filter(Boolean);
  if (sameCurrency && sum) facts.push(tr('Lines {amount}', { amount: currency + ' ' + sum }));
  if (pay)
    facts.push(
      tr('Payable {amount}', { amount: (pay.attributes.currencyID ?? '') + ' ' + value(pay) }),
    );
  const rows = lines.map((line, i) => {
    const quantity = one(line, credit ? 'CreditedQuantity' : 'InvoicedQuantity');
    const item = one(line, 'Item');
    return rowOf(i + 1, [
      field(line, 'ID'),
      field(item, 'Name') || field(item, 'Description'),
      value(quantity),
      quantity?.attributes.unitCode ?? '',
      field(one(line, 'Price'), 'PriceAmount'),
      value(amounts[i]),
      amounts[i]?.attributes.currencyID ?? '',
    ]);
  });
  return {
    label: credit ? tr('Credit note') : tr('Invoice'),
    headers: [
      tr('Line'),
      tr('Item'),
      tr('Quantity'),
      tr('Unit'),
      tr('Unit price'),
      tr('Amount'),
      tr('Currency'),
    ],
    rows,
    facts,
    notice: warnings.join(' ') || undefined,
  };
}
