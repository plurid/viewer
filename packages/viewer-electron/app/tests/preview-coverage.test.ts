import { describe, expect, it } from 'vitest';
import {
  scorePreviews,
  type ViewingTask,
  type ViewingResult,
} from '../tools/qualification/preview-coverage';

const image: ViewingTask = {
  id: 'photo',
  audience: 'everyday',
  weight: 6,
  maxMs: 4000,
  repetitions: 2,
};
const opened: ViewingResult = {
  id: 'photo',
  attempt: 1,
  elapsedMs: 240,
  rendered: true,
  verified: true,
};
const reopened = { ...opened, attempt: 2 };

describe('viewing tasks', () => {
  it('keeps failures and missing tasks in the denominator, independently per audience', () => {
    const result = scorePreviews(
      [
        image,
        { ...image, id: 'slides', weight: 3 },
        { ...image, id: 'archive', weight: 1 },
        { ...image, id: 'volume', audience: 'radiology', weight: 80 },
      ],
      [opened, reopened, { ...opened, id: 'archive', verified: false }],
    );
    expect(result.groups.everyday).toMatchObject({
      passed: 1,
      planned: 3,
      passedWeight: 6,
      weight: 10,
      percent: 60,
    });
    expect(result.groups.radiology?.percent).toBe(0);
    expect(result.tasks.map((t) => t.verdict)).toEqual(['pass', 'missing', 'content', 'missing']);
  });
  it('requires every opening to meet the task, including navigation, fidelity and time limits', () => {
    for (const [second, verdict] of [
      [{ ...reopened, elapsedMs: 4200 }, 'slow'],
      [{ ...reopened, rendered: false }, 'render'],
      [{ ...reopened, verified: false }, 'content'],
    ] as const) {
      const summary = scorePreviews([image], [opened, second]);
      expect(summary.tasks[0]?.verdict).toBe(verdict);
      expect(summary.groups.everyday?.percent).toBe(0);
    }
    expect(scorePreviews([image], [opened]).tasks[0]?.verdict).toBe('missing');
  });
  it('cannot score an unregistered, repeated or malformed trial as success', () => {
    for (const bad of [
      { ...opened, id: 'wrong' },
      { ...opened, attempt: 3 },
      { ...opened, elapsedMs: NaN },
      opened,
    ])
      expect(() => scorePreviews([image], [opened, bad])).toThrow();
    for (const bad of [
      { ...image, weight: 0 },
      { ...image, weight: Infinity },
      { ...image, repetitions: 0 },
      { ...image, maxMs: NaN },
      { ...image, audience: '__proto__' },
    ])
      expect(() => scorePreviews([bad], [])).toThrow();
    expect(() => scorePreviews([image, image], [])).toThrow();
  });
});

it('can score every built-in trial, including compound extensions', async () => {
  const { viewingTasks } = await import('../tools/qualification/viewing-tasks');
  const scores = scorePreviews(viewingTasks, []);
  expect(scores.tasks.length).toBe(viewingTasks.length);
  expect(viewingTasks.find((t) => t.format === 'nii.gz')?.id).toBe('nii-gz');
});
it('allows local permissioned controls without accepting automation or path traversal', async () => {
  const { trialManifest } = await import('../tools/qualification/viewing-tasks');
  const entry = {
    ...image,
    file: 'sample.pdf',
    format: 'pdf',
    checks: [{ selector: '.pdf-sheet', text: ['Total'], button: 'Next page', pixels: 'page' }],
  };
  const manifest = {
    source: 'Internal regression set',
    weights: 'Occurrences per 1000 opens',
    tasks: [entry],
  };
  expect(trialManifest.parse(manifest).tasks).toEqual([entry]);
  const layer = {
    ...entry,
    file: 'sample.psd',
    format: 'psd',
    restored: 'Show Composite',
    checks: [{ selector: '.image-stage img', button: 'Next layer', pixels: 'image' }],
  };
  expect(trialManifest.parse({ ...manifest, tasks: [layer] }).tasks).toEqual([layer]);
  const vector = {
    ...entry,
    file: 'sample.mat',
    format: 'mat',
    checks: [{ selector: '.array-field', pixels: 'plot', width: 9 }],
  };
  expect(trialManifest.parse({ ...manifest, tasks: [vector] }).tasks).toEqual([vector]);
  for (const invalid of [
    { file: '../file.pdf' },
    { file: '/tmp/report.pdf' },
    { file: 'mismatch.exe' },
    { checks: [] },
    { checks: [{ selector: '.pdf-sheet' }] },
    { checks: [{ selector: '*', button: 'Trash', text: ['Saved'] }] },
  ]) {
    expect(
      trialManifest.safeParse({ ...manifest, tasks: [{ ...entry, ...invalid }] }).success,
    ).toBe(false);
  }
});
