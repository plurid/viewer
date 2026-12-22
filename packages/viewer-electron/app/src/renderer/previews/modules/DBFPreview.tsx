import { tr } from '@/domain/language/text';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { BinaryDocument } from '@/renderer/previews/binary/BinaryDocument';
import { RecordGrid } from '@/renderer/previews/records/RecordGrid';
import { readDBF } from '@/domain/previews/records/dbf';

export default function DBFPreview(context: PreviewContext) {
  return (
    <BinaryDocument context={context} label={tr('dBASE table')} load={readDBF}>
      {(table) => <RecordGrid table={table} context={context} />}
    </BinaryDocument>
  );
}
