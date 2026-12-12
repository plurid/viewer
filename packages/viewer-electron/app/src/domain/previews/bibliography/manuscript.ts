export interface Citation {
  key: string;
  line: number;
  offset: number;
  excerpt: string;
}
export interface Manuscript {
  citations: Citation[];
  includeAll: boolean;
  notice?: string;
}

export const manuscriptFormats = ['tex', 'ltx', 'latex', 'md', 'markdown', 'mdx', 'qmd', 'rmd'];
const limit = 10000;
type Hit = { key: string; offset: number };

function* latex(text: string): Generator<Hit> {
  // Blanking comments keeps offsets intact, including a key on the next line.
  const source = text.replace(/\\[\s\S]|%[^\n]*/g, (match) =>
    match[0] === '%' ? ' '.repeat(match.length) : match,
  );
  const tokens =
    /\\(?:begin\{(verbatim\*?|lstlisting|minted|comment)\}|verb\*?(?![a-zA-Z])|([a-zA-Z]+)\*?|[\s\S])/g;
  const cite =
    /^(?:(?:auto|paren|text|foot|super|full|smart|no|page|footnote|footfull)?cite(?:s|p|t|al[tp]|author|year(?:par)?|title|num)?)$/i;
  const spaces = /\s*/y;
  const skip = (at: number) => {
    spaces.lastIndex = at;
    spaces.exec(source);
    return spaces.lastIndex;
  };
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    if (token[1]) {
      const close = '\\end{' + token[1] + '}';
      const end = source.indexOf(close, tokens.lastIndex);
      if (end < 0) return;
      tokens.lastIndex = end + close.length;
      continue;
    }
    const command = token[2];
    if (!command) {
      if (token[0].startsWith('\\verb')) {
        const at = tokens.lastIndex;
        let end = at + 1;
        while (end < source.length && source[end] !== source[at] && source[end] !== '\n') end++;
        tokens.lastIndex = end + 1;
      }
      continue;
    }
    if (!cite.test(command)) continue;
    do {
      let at = skip(tokens.lastIndex);
      while (source[at] === '[') {
        const end = source.indexOf(']', at + 1);
        if (end < 0) return;
        at = skip(end + 1);
        tokens.lastIndex = at;
      }
      if (source[at] !== '{') break;
      // Stop at the next command in a broken argument, without rescanning the file.
      const group = /\{([^\\{}]*)\}/y;
      group.lastIndex = at;
      const keys = group.exec(source)?.[1];
      if (keys === undefined) break;
      const end = group.lastIndex - 1;
      for (const match of keys.matchAll(/[^,\s]+/g)) {
        if (match[0] === '*' && command.toLowerCase() !== 'nocite') continue;
        yield { key: match[0], offset: at + 1 + match.index };
      }
      tokens.lastIndex = end + 1;
    } while (command.endsWith('cites'));
  }
}

function* markdown(text: string): Generator<Hit> {
  let fence = '',
    comment = false,
    ticks = 0,
    header = false;
  for (const row of text.matchAll(/[^\n]*(?:\n|$)/g)) {
    const line = row[0].trimEnd();
    if (row.index === 0 && line === '---' && /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.test(text)) {
      header = true;
      continue;
    }
    if (header) {
      if (line === '---' || line === '...') header = false;
      else if (/^nocite\s*:.*@\*/i.test(line))
        yield { key: '*', offset: row.index + line.indexOf('@') + 1 };
      continue;
    }
    const mark = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = '';
      continue;
    }
    if (!comment && mark) {
      fence = mark;
      ticks = 0;
      continue;
    }
    if (!line) {
      ticks = 0;
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) continue;
    const tokens =
      /<!--|-->|\\.|(?:https?:\/\/|www\.)[^\s<>]+|\x60+|@(?:\{([^{}\s]{1,256})\}|([\p{L}\p{N}_][\p{L}\p{N}_.:+/-]*))/gu;
    for (const match of line.matchAll(tokens)) {
      const token = match[0];
      if (comment) {
        if (token === '-->') comment = false;
        continue;
      }
      if (token[0] === '\x60') {
        if (!ticks) ticks = token.length;
        else if (ticks === token.length) ticks = 0;
        continue;
      }
      if (ticks) continue;
      if (token === '<!--') {
        comment = true;
        continue;
      }
      if (token[0] !== '@' || /[\p{L}\p{N}_@/]/u.test(line[match.index - 1] ?? '')) continue;
      let key = match[1] ?? match[2]!;
      if (!match[1]) {
        let end = key.length;
        while (end && '.:+/-'.includes(key[end - 1]!)) end--;
        key = key.slice(0, end);
      }
      yield { key, offset: row.index + match.index + (match[1] ? 2 : 1) };
    }
  }
}

/** Scan text only. Paths and macros from the manuscript are never resolved or run. */
export function readManuscript(text: string, extension: string): Manuscript {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const hits = ['tex', 'ltx', 'latex'].includes(extension.toLowerCase())
    ? latex(source)
    : markdown(source);
  const result: Manuscript = { citations: [], includeAll: false };
  let line = 1,
    start = 0,
    next = source.indexOf('\n');
  for (const { key, offset } of hits) {
    if (key === '*') {
      result.includeAll = true;
      continue;
    }
    if (result.citations.length === limit) {
      result.notice = 'Only the first 10,000 citations were checked.';
      break;
    }
    if (key.length > 256) {
      result.notice = 'Skipped citation keys over 256 characters.';
      continue;
    }
    while (next !== -1 && next < offset) {
      line++;
      start = next + 1;
      next = source.indexOf('\n', start);
    }
    const excerpt = source
      .slice(
        Math.max(start, offset - 60),
        Math.min(next < 0 ? source.length : next, offset + key.length + 60),
      )
      .trim();
    result.citations.push({ key, offset, line, excerpt });
  }
  return result;
}
