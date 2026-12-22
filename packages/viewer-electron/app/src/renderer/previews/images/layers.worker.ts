import { layerPixels, photoshopLayers } from '@/domain/previews/images/photoshop';
import { receiveSeries } from '@/renderer/previews/binary/receive-series';
import { picture } from './bitmap';

receiveSeries(async (source) => {
  const document = await photoshopLayers(source);
  return {
    info: document.layers.map(({ channels: _channels, ...layer }) => layer),
    async read(_dataset: number, index: number) {
      const pixels = await layerPixels(source, document, index);
      return picture(new ImageData(pixels, document.width, document.height));
    },
  };
});
