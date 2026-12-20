import { audioReferenceSamples } from '../../tools/playground/audio-references';
import {
  cameraRawSamples,
  downloadSample,
  moreCameraRawSamples,
} from '../../tools/playground/camera-raw';
import { openPlayground } from '../../tools/playground/files';
import { officeLayoutSamples } from '../../tools/playground/office-layout';
import { holds, pinned, sampleCache } from './real-corpus';
import { speechTestModel } from './speech-test-model';

if (process.env.VIEWER_TEST_REAL_CORPUS)
  throw new Error('Unset VIEWER_TEST_REAL_CORPUS to prepare the local test sample cache.');

const samples = [
  ...officeLayoutSamples.filter((sample) => ['doc', 'xls', 'ppt'].includes(sample.formats[0]!)),
  ...audioReferenceSamples,
  ...cameraRawSamples,
  ...moreCameraRawSamples,
  speechTestModel,
];
const cache = await openPlayground(sampleCache);
for (const sample of samples) {
  try {
    if (!holds(sample)) {
      console.log('Downloading', sample.path);
      const result = await cache.put(sample.path, await downloadSample(sample));
      if (result.state === 'modified') throw new Error('Preserved a modified sample.');
    }
    await pinned(sample);
  } catch (error) {
    console.error(sample.path, error);
    process.exitCode = 1;
  }
}
if (!process.exitCode)
  console.log('Verified', samples.length, 'samples from the playground and', cache.root);
