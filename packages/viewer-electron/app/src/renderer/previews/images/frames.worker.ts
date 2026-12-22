import { tr } from '@/domain/language/text';
import { receiveSeries } from '@/renderer/previews/binary/receive-series';
import { animationType } from '@/domain/previews/images/sequence';
import { picture } from './bitmap';
import type { Frame } from './frame-session';

interface Decoder {
  completed: Promise<void>;
  tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number; animated: boolean } };
  decode(options: { frameIndex: number }): Promise<{ image: VideoFrame }>;
}

declare const ImageDecoder: new (options: {
  data: Uint8Array;
  type: string;
  preferAnimation: boolean;
}) => Decoder;

receiveSeries<number, Frame>(async (source, extension) => {
  const type = await animationType(source, extension);
  if (!type) throw new Error(tr('Unsupported animation.'));
  const decoder = new ImageDecoder({
    data: await source.read(0, source.size),
    type,
    preferAnimation: true,
  });
  await Promise.all([decoder.completed, decoder.tracks.ready]);
  const track = decoder.tracks.selectedTrack;
  const count = track?.animated && track.frameCount <= 10000 ? track.frameCount : 0;
  return {
    info: count,
    async read(_dataset: number, frameIndex: number) {
      if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= count)
        throw new Error(tr('Invalid frame.'));
      const { image } = await decoder.decode({ frameIndex });
      try {
        const { displayWidth: w, displayHeight: h } = image;
        if (!w || !h || w * h > 24000000)
          throw new Error(tr('This animation frame exceeds the preview limit.'));
        return {
          ...(await picture(image)),
          time: image.timestamp / 1000000,
          duration: (image.duration ?? 0) / 1000000,
        };
      } finally {
        image.close();
      }
    },
  };
});
