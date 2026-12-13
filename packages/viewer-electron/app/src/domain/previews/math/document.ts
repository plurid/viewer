export interface Equation {
  line: number;
  source: string;
  label?: string;
  heading: string;
  format: 'tex' | 'mathml';
}
export interface MathDocument {
  title: string;
  items: Equation[];
  incomplete: boolean;
  limited: boolean;
}
const maximum = 400;
const begin =
  /\\(?:title|(?:sub){0,2}section|chapter)\*?\{([^{}\r\n]{1,320})\}|\\begin\{(equation\*?|align\*?|gather\*?|displaymath|multline\*?|flalign\*?|eqnarray\*?|math|verbatim\*?|comment|lstlisting|minted)\}|\$\$?|\x5c(?:\[|\()|\\.|%[^\n]*/g;

/** Scan delimiters without expanding macros, opening other files or running a TeX engine. */
export function readMath(input: string, extension: string): MathDocument {
  const result: MathDocument = {
    title: '',
    items: [],
    incomplete: false,
    limited: input.length > 800_000,
  };
  const text = input.slice(0, 800_000).replace(/\r\n?/g, '\n');
  if (extension === 'mml' || extension === 'mathml') {
    result.items.push({ line: 1, source: text, heading: '', format: 'mathml' });
    return result;
  }
  const tokens = new RegExp(begin);
  let heading = '',
    line = 1,
    cursor = 0;
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(text))) {
    const [opening, title, environment] = token;
    if (title !== undefined) {
      if (opening.startsWith('\\title')) result.title = title;
      else heading = title;
      continue;
    }
    const closing = environment
      ? '\\end{' + environment + '}'
      : opening === '\\['
        ? '\\]'
        : opening === '\\('
          ? '\\)'
          : opening.startsWith('$')
            ? opening
            : undefined;
    if (!closing) continue;
    if (result.items.length >= maximum) {
      result.limited = true;
      break;
    }
    while (cursor < token.index) if (text[cursor++] === '\n') line++;
    const start = tokens.lastIndex;
    const ignore = environment && /^(?:verbatim|comment|lstlisting|minted)/.test(environment);
    let at = start,
      value = '',
      piece = start;
    for (; at < text.length; at++) {
      if (text.startsWith(closing, at)) break;
      if (ignore) continue;
      if (text[at] === '\\') {
        at++;
        continue;
      }
      if (text[at] === '%') {
        value += text.slice(piece, at);
        const end = text.indexOf('\n', at);
        if (end === -1) {
          at = text.length;
          break;
        }
        at = end;
        piece = end;
      }
    }
    if (at >= text.length) {
      result.incomplete = true;
      break;
    }
    tokens.lastIndex = at + closing.length;
    if (ignore) continue;
    value += text.slice(piece, at);
    const label = /\\label\{([^{}]{1,180})\}/.exec(value)?.[1];
    let source = value.replace(/\\label\{[^{}]{1,180}\}/g, '').trim();
    if (!source) continue;
    const group = environment?.startsWith('align')
      ? 'aligned'
      : environment?.startsWith('gather')
        ? 'gathered'
        : undefined;
    if (group) source = '\\begin{' + group + '}\n' + source + '\n\\end{' + group + '}';
    result.items.push({ line, source, heading, label, format: 'tex' });
  }
  if (
    !result.items.length &&
    !result.incomplete &&
    !/\\(?:begin|documentclass|section|input|include)\b/.test(text) &&
    /[_^=]|\\(?:sqrt|sum|frac|int)\b/.test(text) &&
    text.trim().length <= 4096
  )
    result.items.push({ line: 1, source: text.trim(), heading: '', format: 'tex' });
  return result;
}
