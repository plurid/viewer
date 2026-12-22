import { tr } from '@/domain/language/text';
import { parseTree, type Node, type ParseError } from 'jsonc-parser';
import { z } from 'zod';
import { recordLimit, cellLimit, lineLimit, rowOf, type RecordTable } from './table';

function display(node: Node, source: string) {
  return node.type === 'string'
    ? String(node.value)
    : source.slice(node.offset, node.offset + node.length);
}

/** Preserve numbers verbatim, including leading precision in log IDs and nested values. */
export function readLines(text: string): RecordTable {
  const columns = new Map<string | symbol, number>();
  const result: RecordTable = { label: tr('JSON Lines'), headers: [], rows: [] };
  const issue = Symbol(),
    scalar = Symbol();
  const header = (key: string | symbol) => {
    if (columns.has(key)) return columns.get(key)!;
    if (typeof key === 'string' && (columns.size >= 98 || key.length > 240)) return 0;
    const label = key === issue ? 'Issue' : key === scalar ? 'Value' : String(key) || '(empty key)';
    const unique = result.headers.includes(label) ? label + ' [' + (columns.size + 1) + ']' : label;
    result.headers.push(unique);
    columns.set(key, columns.size + 1);
    return columns.size;
  };
  let line = 0,
    invalid = 0,
    cells = 0,
    limited = false;
  for (const [raw] of text.matchAll(/[^\n\r]*(?:\r\n|\n|\r|$)/g)) {
    line++;
    const source = raw.trim();
    if (!source) continue;
    if (
      result.rows.length >= recordLimit ||
      cells >= cellLimit ||
      line > 1_048_576 ||
      source.length > 256_000
    ) {
      limited = true;
      break;
    }
    const errors: ParseError[] = [];
    const row: RecordTable['rows'][number] = { row: line, cells: [] };
    function add(key: string | symbol, value: string) {
      const column = header(key);
      if (column && cells < cellLimit) {
        row.cells.push({ column, value });
        cells++;
      } else limited = true;
    }
    function problem(label: string) {
      invalid++;
      row.cells.push({ column: 101, value: label });
    }
    try {
      const data = parseTree(source, errors, { disallowComments: true, allowTrailingComma: false });
      if (!data || errors.length) problem('Invalid JSON');
      else if (data.type !== 'object') add(scalar, display(data, source));
      else if (!data.children?.length) add(scalar, '{}');
      else {
        const seen = new Set<string>();
        for (const field of data.children) {
          const [name, value] = field.children!;
          const key = String(name!.value);
          if (seen.has(key)) {
            problem('Repeated key');
            break;
          }
          seen.add(key);
          add(key, display(value!, source));
        }
      }
    } catch {
      problem('Invalid JSON');
    }
    row.cells.sort((a, b) => a.column - b.column);
    result.rows.push(row);
  }
  if (invalid) {
    const column = header(issue);
    for (const row of result.rows) {
      const last = row.cells.at(-1);
      if (last?.column === 101) last.column = column;
    }
  }
  if (invalid || limited)
    result.notice = [
      invalid ? invalid + ' invalid or ambiguous ' + (invalid === 1 ? 'line.' : 'lines.') : '',
      lineLimit(limited),
    ]
      .filter(Boolean)
      .join(' ');
  return result;
}

const requestSchema = z.object({
  request: z.object({ method: z.string().max(40), url: z.string().max(100_000) }),
  response: z.object({
    status: z.int(),
    content: z.object({ mimeType: z.string(), size: z.int() }).optional(),
  }),
  time: z.number().optional(),
});
function address(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin + url.pathname;
    return url.protocol;
  } catch {
    return 'Unrecognized URL';
  }
}
export function readRequests(text: string): RecordTable {
  const input = z
    .object({ log: z.object({ entries: z.array(z.unknown()) }) })
    .parse(JSON.parse(text));
  const result: RecordTable = {
    label: tr('HTTP requests'),
    headers: ['Method', 'Status', 'Address', 'Time (ms)', 'Type', 'Bytes'],
    rows: [],
  };
  let omitted = 0;
  input.log.entries.slice(0, recordLimit).forEach((value, i) => {
    const row = requestSchema.safeParse(value);
    if (!row.success) {
      omitted++;
      return;
    }
    const { request, response, time } = row.data;
    const content = response.content;
    result.rows.push(
      rowOf(i + 1, [
        request.method,
        String(response.status),
        address(request.url),
        time === undefined || time < 0 ? '' : String(time),
        content?.mimeType.split(';')[0] ?? '',
        content && content.size >= 0 ? String(content.size) : '',
      ]),
    );
  });
  const skipped = omitted ? omitted + ' incomplete. ' : '';
  result.notice =
    skipped +
    lineLimit(input.log.entries.length > recordLimit) +
    ' Source can contain passwords, headers, query strings and message bodies.';
  return result;
}
