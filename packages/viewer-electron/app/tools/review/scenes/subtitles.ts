/**
 * Subtitles made from a recording. A capture has no speech model: the first scene shows what
 * Viewer says then, and the second hands the open panel lines as the recognizer would tell them.
 * Recognition itself is covered by tests/recording-transcripts.test.ts.
 */
import { planeInView } from '@tools/review/checks';
import { coverageVariants } from '@tools/review/variants';
import { pageCall } from '@tests/native/runtime/page-function';
import { sampleFolders } from '@tools/review/samples';
import { selectRow } from '@tests/native/runtime/select-row';
import type { ReviewPage } from '@tools/review/page';
import type { ReviewArea, Scene, SceneSetup } from '@tools/review/types';

const setup: SceneSetup = { folder: sampleFolders.kinds, view: 'list' };

async function recording(page: ReviewPage, name: string, player: 'audio' | 'video'): Promise<void> {
  await page.waitFor('.folder-explorer .file-scroll [data-file-path]');
  if (!(await page.evaluate(selectRow(page.path(sampleFolders.kinds, name)))))
    throw new Error('Missing media sample.');
  await page.settle();
  await page.palette('Open linked plane');
  await page.waitFor(`.media-preview ${player}`);
  await page.until(
    () =>
      page.evaluate<boolean>(
        pageCall(
          (selector: string) =>
            (document.querySelector<HTMLMediaElement>(selector)?.readyState ?? 0) >= 2,
          `.media-preview ${player}`,
        ),
      ),
    Boolean,
    'The recording is ready to play.',
    20_000,
  );
}

async function make(page: ReviewPage, name: string, player: 'audio' | 'video'): Promise<void> {
  await recording(page, name, player);
  await page.palette('Make Subtitles');
  await page.waitFor('.subtitle-bar [role="alert"]');
}

const noModel: Scene = {
  id: 'subtitles-no-model',
  title: 'Make Subtitles before local speech is set up',
  mustBeTrue: [
    'Under the player, one row says what local speech needs, with Open Speech Settings, Try Again and Done.',
    'No Save… shows: there is nothing to save. No Transcript button shows while the panel is open.',
    'The player keeps its place and its controls.',
  ],
  setup,
  variants: coverageVariants,
  covers: { commands: ['preview.media-subtitles'], previews: ['media'] },
  focus: [planeInView],
  async steps(page) {
    await make(page, 'Soft tone.wav', 'audio');
    await page.expectText('Settings → Speech', 'It says where a model is chosen.');
    await page.expectFullyVisible('.subtitle-bar', 'The panel’s controls');
  },
};

const lyrics: Scene = {
  id: 'lyrics-edit',
  title: 'The lyrics beside a recording, open to change',
  mustBeTrue: [
    'Under the player, each line of the file has its time and its words.',
    'LRC is the chosen format, beside SRT and VTT, and Save… is the one prominent button.',
    'The line being changed has two small buttons at its end: start it now, and remove it.',
  ],
  setup,
  variants: coverageVariants,
  covers: { commands: ['preview.media-edit-subtitles'], previews: ['media'] },
  focus: [planeInView],
  async steps(page) {
    await recording(page, 'Soft tone.wav', 'audio');
    await page.palette('Edit Lyrics');
    await page.waitFor('.subtitle-lines li');
    await page.evaluate(
      pageCall(() => document.querySelector<HTMLElement>('.subtitle-lines li textarea')!.focus()),
    );
    await page.expectNone('.subtitle-editor [role="alert"]', 'The file opened without a problem.');
    await page.expectFullyVisible('.subtitle-bar', 'The panel’s controls');
  },
};

const adjust: Scene = {
  id: 'subtitles-adjust',
  title: 'Every line moved, and speakers named',
  mustBeTrue: [
    'Under the panel’s row, one row moves every line by some seconds and one replaces words in every line.',
    'Name the speakers is on, and each line has a speaker field between its time and its words.',
    'A line without a name of its own shows the speaker who goes on, in gray.',
    'Fields, labels and buttons stand on common lines; nothing overlaps.',
  ],
  setup,
  variants: coverageVariants,
  covers: { commands: ['preview.media-edit-subtitles'], previews: ['media'] },
  focus: [planeInView],
  async steps(page) {
    await recording(page, 'Motion study.mov', 'video');
    await page.palette('Edit Subtitles');
    await page.waitFor('.subtitle-lines li');
    await page.button('Adjust…', '.subtitle-bar');
    await page.waitFor('.subtitle-adjust');
    await page.clickFirst('.subtitle-adjust > label input');
    await page.expectFullyVisible('.subtitle-adjust', 'The row that changes every line');
  },
};

/** Lines as the recognizer tells them, given to the open panel's own draft. */
const lines = [
  [0, 2600, 'Good morning, and welcome to the third lecture on bridges.'],
  [
    2600,
    6900,
    'Today we look at how a suspension bridge carries its own weight, and why its towers',
  ],
  [6900, 8800, 'stand where they do.'],
  [8800, 12_400, 'The main cable hangs in a curve that is almost a parabola.'],
  [12_400, 16_100, 'Each hanger pulls the deck up with nearly the same force.'],
  [16_100, 21_000, 'When a lorry crosses, the deck bends a little, and the cable moves with it.'],
  [21_000, 27_300, 'In 1940, the Tacoma Narrows bridge fell in a steady wind of only 64 km/h.'],
] as const;

const correct: Scene = {
  id: 'subtitles-correct',
  title: 'Subtitles of a recording, ready to correct',
  mustBeTrue: [
    'Under the video, each line has its time and its words, one under the other, and a long line wraps.',
    'The line being corrected has a border, and a small button to remove it at its end.',
    'The row above says how many lines there are, with SRT or VTT, Save… as the one prominent button, and Done.',
    'The line at the player’s time is marked.',
  ],
  setup,
  variants: coverageVariants,
  covers: { commands: ['preview.media-subtitles'], previews: ['media'] },
  focus: [planeInView],
  async steps(page) {
    await make(page, 'Motion study.mov', 'video');
    await page.evaluateContent(
      pageCall((told: typeof lines) => {
        interface Fiber {
          return: Fiber | null;
          memoizedProps?: { making?: { draft?: { receive(event: unknown): void } } };
        }
        const panel = document.querySelector('.subtitle-editor')!;
        const key = Object.keys(panel).find((name) => name.startsWith('__reactFiber$'))!;
        let fiber = (panel as unknown as Record<string, Fiber | null>)[key] ?? null;
        while (fiber && !fiber.memoizedProps?.making) fiber = fiber.return;
        const draft = fiber?.memoizedProps?.making?.draft;
        if (!draft) throw new Error('The panel has no subtitles.');
        draft.receive({
          kind: 'heard',
          seconds: 27.3,
          lines: told.map(([start, end, text]) => ({ start, end, text })),
        });
        draft.receive({ kind: 'ended' });
      }, lines),
    );
    await page.waitFor('.subtitle-lines li', lines.length);
    const shown = await page.evaluate<string[]>(
      pageCall(() =>
        [...document.querySelectorAll<HTMLTextAreaElement>('.subtitle-lines textarea')].map(
          (line) => line.value,
        ),
      ),
    );
    if (shown.join('\n') !== lines.map(([, , text]) => text).join('\n'))
      throw new Error('The lines are not the words that were heard.');
    await page.evaluate(
      pageCall(() =>
        document
          .querySelector<HTMLTextAreaElement>('.subtitle-lines li:nth-child(2) textarea')!
          .focus(),
      ),
    );
    await page.expectPresent('.subtitle-lines li[aria-current="time"]', 'The playing line.');
    await page.expectNone('.subtitle-editor [role="alert"]', 'The earlier message is gone.');
    await page.expectFullyVisible('.subtitle-bar', 'The panel’s controls');
  },
};

export const subtitles: ReviewArea = {
  id: 'subtitles',
  title: 'Subtitles from a recording',
  scenes: [noModel, correct, lyrics, adjust],
};
