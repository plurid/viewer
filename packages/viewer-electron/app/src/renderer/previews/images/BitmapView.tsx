import { tr } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import { Loading } from '@/renderer/ui/primitives';
import type { ImagePart } from '@/domain/files/inspection';
import type { PreviewContext } from '@/renderer/previews/contracts';
import ImagePreview from '@/renderer/previews/modules/ImagePreview';
import type { PreviewBitmap } from './bitmap';

export function BitmapView({
  context,
  bitmap,
  part,
  label,
}: {
  context: PreviewContext;
  bitmap: PreviewBitmap;
  part?: ImagePart;
  label?: string;
}) {
  const [current, show] = useState<{ url: string; source: Blob }>();
  useEffect(() => {
    const url = URL.createObjectURL(bitmap.blob);
    show({ url, source: bitmap.blob });
    return () => URL.revokeObjectURL(url);
  }, [bitmap.blob]);
  if (current?.source !== bitmap.blob) return <Loading label={tr('Preparing image…')} />;
  const { resource } = context;
  return (
    <ImagePreview
      key={current.url}
      {...context}
      editImage={undefined}
      optimize={undefined}
      rotatedCopy={undefined}
      imagePart={part}
      partLabel={label}
      resource={{
        ...resource,
        url: current.url,
        dimensions: { width: bitmap.width, height: bitmap.height },
        entry: { ...resource.entry, size: bitmap.blob.size, mime: 'image/png' },
      }}
    />
  );
}
