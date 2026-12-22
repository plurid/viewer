import { tr } from '@/domain/language/text';
import type { PreviewContext } from '@/renderer/previews/contracts';
import TextPreview from './TextPreview';
import RecordBody from '@/renderer/previews/records/RecordBody';

const events = { name: tr('Table'), Body: RecordBody };
const accounts = { name: tr('Transactions'), Body: RecordBody };
const invoice = { name: tr('Invoice'), Body: RecordBody };
export default function RecordPreview(context: PreviewContext) {
  const ext = context.resource.entry.extension;
  const view =
    ext === 'ubl' ? invoice : ['qif', 'ofx', 'qfx', 'qbo'].includes(ext) ? accounts : events;
  return <TextPreview {...context} readingView={view} />;
}
