import { countedText, currentLanguage } from '@/domain/language/text';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { cellLimit, recordLimit, rowOf, type RecordTable } from './table';

interface Field {
  name: string;
  type: string;
  from: number;
  length: number;
}
const invalid = () => new Error('Invalid dBASE table.');
const pages: Record<number, string> = {
  0x03: 'windows-1252',
  0x57: 'windows-1252',
  0xc8: 'windows-1250',
  0xc9: 'windows-1251',
  0xca: 'windows-1254',
  0xcb: 'windows-1253',
  0x7b: 'shift_jis',
  0x7c: 'windows-874',
  0x7d: 'windows-1255',
  0x7e: 'windows-1256',
  0x7a: 'gbk',
  0x78: 'big5',
};

/** dBASE III and IV with 32-byte field descriptors. Never open a companion memo or index. */
export async function readDBF(source: PreviewBytes): Promise<RecordTable> {
  const header = await source.read(0, 32);
  if (![0x03, 0x04, 0x83, 0x8b, 0x8e, 0xf5].includes(header[0]!)) throw invalid();
  const view = asView(header);
  const count = view.getUint32(4, true),
    start = view.getUint16(8, true),
    step = view.getUint16(10, true);
  if (start < 65 || start > source.size || !step || count * step > source.size - start)
    throw invalid();
  const codePage = pages[header[29]!];
  const decoder = new TextDecoder(codePage ?? 'windows-1252');
  const descriptions = await source.read(32, start - 32),
    fields: Field[] = [];
  let at = 0,
    from = 1,
    other = false;
  while (at < descriptions.length && descriptions[at] !== 0x0d) {
    if (at + 32 > descriptions.length || fields.length >= 255) throw invalid();
    const name = decoder
      .decode(descriptions.subarray(at, at + 11))
      .split('\0')[0]!
      .trim();
    const type = String.fromCharCode(descriptions[at + 11]!);
    const length = descriptions[at + 16]!;
    if (!name || !length || from + length > step) throw invalid();
    fields.push({ name, type, from, length });
    if (!'CNDFL'.includes(type)) other = true;
    from += length;
    at += 32;
  }
  if (!fields.length || descriptions[at] !== 0x0d) throw invalid();
  const rows = Math.min(
    count,
    recordLimit,
    Math.floor(cellLimit / fields.length),
    Math.floor(12_000_000 / step),
  );
  const data = await source.read(start, rows * step);
  const table: RecordTable = {
    label: 'dBASE',
    headers: fields.map((f) => f.name),
    rows: [],
    facts: [countedText(count, '{count} record', '{count} records'), decoder.encoding],
  };
  let deleted = 0;
  for (let i = 0; i < rows; i++) {
    const offset = i * step;
    if (data[offset] === 42) {
      deleted++;
      continue;
    }
    if (data[offset] !== 32) throw invalid();
    table.rows.push(
      rowOf(
        i + 1,
        fields.map((field) => {
          if (!'CNDFL'.includes(field.type))
            return '[' + (field.type === 'M' ? 'Memo' : 'Binary') + ']';
          const first = offset + field.from;
          const text = decoder
            .decode(data.subarray(first, first + field.length))
            .replace(/\0+$/, '')
            .trimEnd();
          if (field.type === 'D') return text.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
          return field.type === 'C' ? text : text.trimStart();
        }),
      ),
    );
  }
  const notices = [
    rows < count ? 'Showing the first ' + rows.toLocaleString(currentLanguage()) + ' records.' : '',
    deleted
      ? countedText(deleted, '{count} deleted record omitted.', '{count} deleted records omitted.')
      : '',
    !codePage ? 'Unknown character set. Check the text against the original.' : '',
    other ? 'Memo and binary values are omitted.' : '',
  ].filter(Boolean);
  if (notices.length) table.notice = notices.join(' ');
  return table;
}
