import type { RemoteSample } from '../../tools/playground/types';

const whisper =
  'https://raw.githubusercontent.com/ggml-org/whisper.cpp/d1be6fde11ac6e0407606b4e42fe72d34add8037/';

/**
 * whisper.cpp's own test model: the layout of Whisper Tiny with no trained weights. It loads and
 * runs, and hears nothing, which is all the recognizer helper's own tests need. `pnpm test:samples`
 * fetches it with the other pinned samples.
 */
export const speechTestModel: RemoteSample = {
  path: 'speech/for-tests-ggml-tiny.bin',
  formats: ['bin'],
  preview: 'Not a preview sample: a model file for the recognizer helper’s tests.',
  description: 'The untrained test model of whisper.cpp, unmodified.',
  source: whisper + 'models/for-tests-ggml-tiny.bin',
  license: 'MIT; ' + whisper + 'LICENSE',
  url: whisper + 'models/for-tests-ggml-tiny.bin',
  sha256: 'c486fb9f14a28b1c1dc252741a431646cc573450c900b9d9c406e10294aa01e6',
  size: 575451,
};
