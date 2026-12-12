import type { Records } from './reference';

/** Braces in quoted values protect quotes. Backslashes escape a single delimiter.
 * Keep unknown TeX commands literal and never evaluate a preamble or follow a file field. */
function delimited(text: string, start: number): number {
  const opening = text[start];
  let depth = 0;
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') {
      i++;
      continue;
    }
    if (char === '{') depth++;
    else if (char === '}' && depth) depth--;
    else if (
      !depth &&
      (opening === '"' ? char === '"' : opening === '(' ? char === ')' : char === '}')
    )
      return i;
  }
  return -1;
}

function display(value: string) {
  return value
    .replace(/\\([{}&%_$#])|[{}]/g, (_match, escaped?: string) => escaped ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function* bibtex(text: string): Records {
  const start = /%[^\n\r]*|@([a-z][\w-]*)\s*([({])/gi;
  const word = /[^\s#=,{}()"%]+/y;
  const space = /(?:\s+|%[^\r\n]*)*/y;
  const strings = new Map<string, string>();
  let cursor = 0;
  function skip() {
    space.lastIndex = cursor;
    space.exec(text);
    cursor = space.lastIndex;
  }
  function token() {
    word.lastIndex = cursor;
    const value = word.exec(text)?.[0];
    if (value) cursor = word.lastIndex;
    return value;
  }
  // Limit expansion across the whole file, including @string definitions referring to earlier ones.
  let budget = 4_000_000;
  function readValue() {
    const parts: string[] = [];
    for (;;) {
      skip();
      let value: string;
      if (text[cursor] === '{' || text[cursor] === '"') {
        const end = delimited(text, cursor);
        if (end === -1) return;
        value = text.slice(cursor + 1, end);
        cursor = end + 1;
      } else {
        const ref = token();
        if (!ref) return;
        value = strings.get(ref.toLowerCase()) ?? ref;
      }
      budget -= value.length;
      if (budget < 0) return;
      parts.push(value);
      skip();
      if (text[cursor] !== '#') return parts.join('');
      cursor++;
    }
  }
  for (let head = start.exec(text); head; head = start.exec(text)) {
    if (!head[1]) continue;
    const type = head[1].toLowerCase();
    cursor = start.lastIndex;
    const close = head[2] === '{' ? '}' : ')';
    if (type === 'comment' || type === 'preamble') {
      const end = delimited(text, cursor - 1);
      if (end < 0) {
        yield undefined;
        return;
      }
      start.lastIndex = end + 1;
      continue;
    }
    skip();
    const key = type === 'string' ? undefined : token();
    skip();
    if (type !== 'string' && (!key || text[cursor] !== ',')) {
      yield undefined;
      continue;
    }
    if (key) cursor++;
    skip();
    const fields = new Map<string, string>();
    const issues: string[] = [];
    while (cursor < text.length && text[cursor] !== close) {
      const name = token()?.toLowerCase();
      skip();
      if (!name || text[cursor] !== '=') break;
      cursor++;
      const value = readValue();
      if (value === undefined) break;
      if (fields.has(name)) issues.push('Repeated field ' + name);
      else fields.set(name, value);
      if (text[cursor] !== ',') break;
      cursor++;
      skip();
    }
    if (budget < 0) throw new RangeError('String expansion limit');
    if (text[cursor] !== close || !fields.size) {
      yield undefined;
      // Do not repeatedly rescan an unterminated value in a damaged export.
      start.lastIndex = Math.max(start.lastIndex, cursor);
      if (text[cursor] === '{' || text[cursor] === '"') return;
      continue;
    }
    start.lastIndex = cursor + 1;
    if (type === 'string') {
      for (const [name, value] of fields) strings.set(name, value);
      continue;
    }
    const field = (name: string) => display(fields.get(name) ?? '');
    yield {
      offset: head.index,
      key,
      type,
      title: field('title'),
      authors: field('author') || field('editor'),
      date: field('year') || field('date'),
      publication:
        field('journaltitle') || field('journal') || field('booktitle') || field('series'),
      publisher: field('publisher') || field('institution') || field('school'),
      volume: field('volume'),
      issue: field('number'),
      pages: field('pages').replace(/--/g, '–'),
      doi: field('doi'),
      url: field('url'),
      keywords: field('keywords'),
      abstract: field('abstract'),
      isbn: field('isbn'),
      issues,
    };
  }
}
