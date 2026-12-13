import { expect, it } from 'vitest';
import { readLines, readRequests } from '../src/domain/previews/records/events';

it('keeps exact identifiers, nested source, sparse columns and physical line numbers', () => {
  const text =
    '{"ts":9007199254740993,"what":"read","__proto__":"inert"}\r\n\n{"what":"write","event":{"status": 8.00}}\nno JSON\nnull\n';
  const table = readLines(text);
  expect(table.headers).toEqual(['ts', 'what', '__proto__', 'event', 'Value', 'Issue']);
  expect(table.rows.map((row) => row.row)).toEqual([1, 3, 4, 5]);
  expect(table.rows[0]?.cells).toContainEqual({ column: 1, value: '9007199254740993' });
  expect(table.rows[1]?.cells).toContainEqual({ column: 4, value: '{"status": 8.00}' });
  expect(table.rows[2]?.cells).toContainEqual({ column: 6, value: 'Invalid JSON' });
  expect(table.rows[3]?.cells).toContainEqual({ column: 5, value: 'null' });
  expect(table.notice).toMatch(/1 invalid/);
});
it('shows duplicate field names explicitly and bounds the size of the table', () => {
  const rows = readLines(
    '{"k":true,"k":false}\n' +
      JSON.stringify(Object.fromEntries(Array.from({ length: 110 }, (_, i) => ['k' + i, i]))),
  );
  expect(rows.headers.length).toBeLessThanOrEqual(100);
  expect(rows.rows[0]?.cells.map((c) => c.value)).toContain('Repeated key');
  expect(rows.notice).toMatch(/limit/);
});
it('summarizes HTTP records without exposing user info, queries, bodies or headers in the table', () => {
  const requests = readRequests(
    JSON.stringify({
      log: {
        entries: [
          {
            request: {
              method: 'GET',
              url: 'https://test:secret@demo.example/hello?token=secret#secret',
              headers: [{ name: 'Authorization', value: 'secret' }],
            },
            time: 10.46,
            response: {
              status: 201,
              content: { mimeType: 'text/html', size: 1024, text: 'secret' },
            },
          },
        ],
      },
    }),
  );
  expect(JSON.stringify(requests)).not.toContain('secret');
  expect(requests.rows[0]?.cells.map((c) => c.value)).toEqual([
    'GET',
    '201',
    'https://demo.example/hello',
    '10.46',
    'text/html',
    '1024',
  ]);
});
