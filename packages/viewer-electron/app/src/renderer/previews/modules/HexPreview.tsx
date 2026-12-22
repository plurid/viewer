import type { PreviewContext } from '@/renderer/previews/contracts';
import { HexView } from '@/renderer/previews/HexView';

/** Any file's bytes, shown in place of its preview with Show as hex. */
export default function HexPreview(context: PreviewContext) {
  return <HexView context={context} />;
}
