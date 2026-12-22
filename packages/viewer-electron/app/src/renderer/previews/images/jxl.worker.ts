import decode, { init } from '@jsquash/jxl/decode.js';
import wasmURL from '@jsquash/jxl/codec/dec/jxl_dec.wasm?url';
import { jpegXL } from '@/domain/previews/images/jpeg-xl';
import { receiveBinary } from '@/renderer/previews/binary/receive';
import { picture } from './bitmap';

receiveBinary(async (source) => {
  const pixels = await jpegXL(source, async (bytes) => {
    await init({ locateFile: () => wasmURL });
    return decode(bytes);
  });
  return picture(pixels);
});
