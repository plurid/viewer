import { tr } from '@/domain/language/text';
import { useMemo } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { readLines, readRequests } from '@/domain/previews/records/events';
import { readStatement, readInvoice } from '@/domain/previews/records/statements';
import { RecordGrid } from './RecordGrid';

function parse(text: string, extension: string) {
  switch (extension) {
    case 'jsonl':
    case 'ndjson':
    case 'jsonlines':
      return readLines(text);
    case 'har':
      return readRequests(text);
    case 'ubl':
    case 'xml':
      return readInvoice(text);
    default:
      return readStatement(text, extension);
  }
}
export default function RecordBody({ text, context }: { text: string; context: PreviewContext }) {
  const extension = context.resource.entry.extension;
  const table = useMemo(() => {
    try {
      return parse(text, extension);
    } catch {
      return undefined;
    }
  }, [text, extension]);
  if (!table)
    return (
      <p className="inline-warning">
        {tr('Viewer couldn’t read these records. Open Source to check the file.')}
      </p>
    );
  return <RecordGrid table={table} context={context} />;
}
