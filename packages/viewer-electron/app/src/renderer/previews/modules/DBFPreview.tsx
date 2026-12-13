import type { PreviewContext } from '../contracts';
import { BinaryDocument } from '../binary/BinaryDocument';
import { RecordGrid } from '../records/RecordGrid';
import { readDBF } from '../../../domain/previews/records/dbf';

export default function DBFPreview(context: PreviewContext) {
  return (
    <BinaryDocument context={context} label="dBASE table" load={readDBF}>
      {(table) => <RecordGrid table={table} context={context} />}
    </BinaryDocument>
  );
}
