import { useEffect, useState } from 'react';
import { animationType, maybeAnimated } from '@/domain/previews/images/sequence';
import { FrameInspector } from '@/renderer/previews/images/FrameInspector';
import { sourceBytes } from '@/renderer/previews/binary/source';
import type { PreviewContext } from '@/renderer/previews/contracts';
import ImagePreview from './ImagePreview';

export default function PicturePreview(context: PreviewContext) {
  const { active, resource, signal } = context;
  const [animated, set] = useState('');
  useEffect(() => {
    const { entry, dimensions } = resource;
    if (
      !active ||
      !context.interactive ||
      !('ImageDecoder' in globalThis) ||
      !maybeAnimated(entry.extension, entry.size) ||
      resource.id === animated ||
      (dimensions &&
        dimensions.width * dimensions.height >
          Math.min(24000000, context.limits?.maxImagePixels ?? 24000000))
    )
      return;
    const own = new AbortController();
    const activeSignal = AbortSignal.any([own.signal, signal]);
    const input = sourceBytes(resource.url, entry.size, activeSignal);
    void animationType(input, entry.extension).then(
      (type) => {
        if (!activeSignal.aborted && type) set(resource.id);
      },
      () => {},
    );
    return () => own.abort();
  }, [signal, active, animated, resource, context.interactive, context.limits?.maxImagePixels]);
  const image = <ImagePreview {...context} />;
  return animated === resource.id ? (
    <FrameInspector context={context} key={resource.id}>
      {image}
    </FrameInspector>
  ) : (
    image
  );
}
