/**
 * Live transcripts, as far as a capture can show them: the plane before it listens, and what it
 * says when no speech model is chosen. A capture has no microphone and no model, so the listening
 * plane is covered by tests/live-transcript-plane.test.tsx.
 */
import { planeInView } from '@tools/review/checks';
import { pageCall } from '@tests/native/runtime/page-function';
import { coverageVariants } from '@tools/review/variants';
import { sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene, SceneSetup } from '@tools/review/types';

const setup: SceneSetup = { folder: sampleFolders.samples, view: 'list', liveInput: true };

const idle: Scene = {
  id: 'live-transcript-idle',
  title: 'A Live Transcript plane before it listens',
  mustBeTrue: [
    'The plane is named Live Transcript and shows a microphone.',
    'Start is the one prominent button. Copy, Save… and Clear… are greyed out: nothing is written.',
    'The text says the words are recognized on this Mac and that no audio is kept.',
    'Nothing is listening: no level meter, no status.',
  ],
  setup,
  variants: coverageVariants,
  covers: { commands: ['live-transcript'] },
  focus: [planeInView],
  async steps(page) {
    await page.palette('Transcribe Live Audio…');
    await page.waitFor('.transcript-plane .empty-state');
    await page.expectText('Nothing written yet', 'The plane waits for Start.');
    await page.expectPresent(
      '.transcript-toolbar button:disabled',
      'There is nothing to copy or save yet.',
    );
    await page.expectNone('.transcript-status meter', 'No microphone level shows before Start.');
  },
};

const noModel: Scene = {
  id: 'live-transcript-no-model',
  title: 'Start in a Live Transcript plane before local speech is set up',
  mustBeTrue: [
    'The reason is one line under the toolbar, in the color of a problem.',
    'Open Speech Settings is beside it and stays inside the plane.',
    'Start is offered again. Nothing is listening.',
  ],
  setup,
  variants: coverageVariants,
  covers: { commands: ['live-transcript-start'] },
  focus: [planeInView],
  async steps(page) {
    const status = await page.evaluate(pageCall(() => window.viewer.speech({ kind: 'status' })));
    if (!status || !('models' in status) || status.models.models.some((model) => model.installed))
      throw new Error('The live transcript fixture needs local speech with no installed model.');
    const runtime = status.models.runtime;
    const reason = runtime.recognitionAvailable
      ? 'Choose an installed speech model in Settings → Speech.'
      : runtime.reason;
    await page.palette('Transcribe Live Audio…');
    await page.waitFor('.transcript-plane .empty-state');
    await page.button('Start', '.transcript-toolbar');
    await page.waitFor('.transcript-plane .transcript-problem');
    await page.expectText(reason, 'The plane says what local speech needs.');
    await page.expectNone('.transcript-status meter', 'No microphone was opened.');
  },
};

export const liveInput: ReviewArea = {
  id: 'live-input',
  title: 'Live inputs',
  scenes: [idle, noModel],
};
