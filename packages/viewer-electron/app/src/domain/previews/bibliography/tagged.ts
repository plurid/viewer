import type { Records, Reference } from './reference';

type Field = { tag: string; lines: string[] };

function reference(
  format: string,
  fields: Field[],
  offset: number,
  incomplete: boolean,
): Reference | undefined {
  const values = new Map<string, string[]>();
  for (const { tag, lines } of fields) {
    const value = lines.join(' ').trim();
    if (!value) continue;
    const repeated = values.get(tag);
    if (repeated) repeated.push(value);
    else values.set(tag, [value]);
  }
  const get = (...tags: string[]) => {
    for (const tag of tags) {
      const parts = values.get(tag);
      if (parts) return parts.join('; ');
    }
    return '';
  };
  const issues = incomplete ? ['Missing RIS end tag'] : [];
  if (format === 'nbib') {
    const doi = [...(values.get('AID') ?? []), ...(values.get('LID') ?? [])].find((value) =>
      /\[doi\]$/i.test(value),
    );
    return {
      offset,
      issues,
      type: get('PT') || 'PubMed',
      pmid: get('PMID'),
      title: get('TI', 'BTI'),
      authors: get('FAU', 'AU', 'CN'),
      date: get('DP', 'DEP'),
      publication: get('JT', 'TA'),
      volume: get('VI'),
      issue: get('IP'),
      pages: get('PG'),
      doi: doi?.replace(/\s*\[doi\]$/i, ''),
      keywords: get('OT', 'MH'),
      abstract: get('AB'),
    };
  }
  if (format === 'enw') {
    return {
      offset,
      issues,
      type: get('0') || 'EndNote',
      key: get('F'),
      title: get('T'),
      authors: get('A', 'E'),
      editorOnly: !get('A') && !!get('E'),
      date: get('D'),
      publication: get('J', 'B'),
      publisher: get('I'),
      volume: get('V'),
      issue: get('N'),
      pages: get('P'),
      doi: get('R'),
      url: get('U'),
      keywords: get('K'),
      abstract: get('X'),
      isbn: get('@'),
    };
  }
  return {
    offset,
    issues,
    type: get('TY') || 'RIS',
    key: get('ID'),
    title: get('TI', 'T1', 'CT'),
    authors: get('AU', 'A1', 'ED'),
    editorOnly: !get('AU', 'A1') && !!get('ED'),
    date: get('PY', 'Y1', 'DA'),
    publication: get('JF', 'JO', 'T2', 'JA', 'J2'),
    publisher: get('PB'),
    volume: get('VL'),
    issue: get('IS'),
    pages: [get('SP'), get('EP')].filter(Boolean).join('–'),
    doi: get('DO'),
    url: get('UR'),
    keywords: get('KW'),
    abstract: get('AB', 'N2'),
    isbn: get('SN'),
  };
}

/** Repeated author/keyword tags are distinct values. An indented continuation extends only
 * the last field. RIS closes with ER, while a new EndNote or PubMed header ends the prior item. */
export function* tagged(text: string, format: string): Records {
  const header = format === 'ris' ? 'TY' : format === 'enw' ? '0' : 'PMID';
  const pattern = format === 'enw' ? /^%(\S)\s*(.*)$/ : /^([A-Z0-9]{2,4})\s*-\s*(.*)$/;
  let fields: Field[] = [];
  let offset = 0;
  let cursor = 0;
  while (cursor < text.length) {
    const end = text.indexOf('\n', cursor);
    const line = text.slice(cursor, end === -1 ? text.length : end).trimEnd();
    const start = cursor;
    cursor = end === -1 ? text.length : end + 1;
    if (!line) continue;
    const match = pattern.exec(line);
    if (!match) {
      if (fields.length) fields.at(-1)!.lines.push(line.trim());
      continue;
    }
    const tag = match[1]!;
    if (tag === header || (tag === 'ER' && format === 'ris')) {
      if (fields.length) yield reference(format, fields, offset, format === 'ris' && tag !== 'ER');
      fields = [];
      offset = start;
    }
    if (tag === header || fields.length) fields.push({ tag, lines: [match[2]!] });
  }
  if (fields.length) yield reference(format, fields, offset, format === 'ris');
}
