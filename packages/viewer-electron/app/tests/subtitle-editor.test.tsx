// @vitest-environment jsdom
/**
 * Making subtitles in the preview of a recording: what is heard arrives line by line, is corrected
 * with undo, saved beside the recording, and asked about while it is not saved.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, Pane, Resource } from '@/domain/contracts';
import { parseSubtitles, writeSubtitles } from '@/domain/previews/data/subtitles';
import type { SpeechRecordingEvent } from '@/domain/speech/recordings';
import type { SpeechRequest } from '@/domain/speech/recognition';
import { unsavedWorkQuestion } from '@/domain/editing/unsaved-work';
import { editingPlane } from '@/renderer/editing/planes';
import { prepareClose } from '@/renderer/editing/unsaved';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { PreviewCommandList } from '@/renderer/previews/controls';
import { discardSubtitleDraft, heldSubtitleDraft } from '@/renderer/previews/media/subtitle-drafts';
import MediaPreview from '@/renderer/previews/modules/MediaPreview';
import { PreviewFrameFixture } from './support/preview-frame';

vi.mock('@/renderer/ui/navigation/NativeOpenActions', () => ({ NativeOpenActions: () => null }));
vi.mock('@/renderer/state/store', async (original) => ({
  ...(await original<object>()),
  getState: () => ({ bootstrap: { platform: 'darwin' } }),
  announce: vi.fn(),
  report: vi.fn(),
}));

const talk: FileEntry = {
  path: '/Talks/Bridges.m4a',
  name: 'Bridges.m4a',
  parent: '/Talks',
  extension: 'm4a',
  mime: 'audio/mp4',
  size: 9_000_000,
  kind: 'file',
  directory: false,
  identity: 'talk',
  modified: 1,
  created: 1,
  hidden: false,
};
const pane = { id: 'plane', type: 'preview', path: talk.path } as Pane;
const listeners = new Set<(event: DesktopEvent) => void>();
const existing = new Set<string>();
const requests: SpeechRequest[] = [];
let refuse: string | undefined;
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  speech: vi.fn(async (request: SpeechRequest) => {
    requests.push(request);
    if (request.kind !== 'recording-begin') return null;
    if (refuse) throw new Error(refuse);
    return { id: request.id, duration: 90, language: 'en', model: 'Whisper Base' };
  }),
  stat: vi.fn(async (file: string) => {
    if (!existing.has(file)) throw new Error('No such file.');
    return talk;
  }),
  textSaveAs: vi.fn(async (_text: string, file: string, _session: string) => ({ file })),
  textEditEnd: vi.fn(async () => {}),
  textPrompt: vi.fn(async (): Promise<'save' | 'discard' | 'cancel'> => 'cancel'),
  unsavedWork: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
};

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  // the store keeps `window.viewer`; the page keeps its own window
  Object.assign(window, { viewer });
});
afterEach(() => {
  cleanup();
  discardSubtitleDraft(pane.id, talk.path);
  vi.clearAllMocks();
  requests.length = 0;
  existing.clear();
  refuse = undefined;
});

function open(paneID: string | null = pane.id, beside?: { file: FileEntry; text: string }) {
  const services = {
    list: vi.fn(async () => ({
      path: '/Talks',
      parent: '/',
      entries: beside ? [talk, beside.file] : [talk],
    })),
    resource: vi.fn(async () => ({ id: 'beside', url: '', entry: beside?.file })),
    read: vi.fn(async () => ({ text: beside?.text ?? '', truncated: false })),
    release: vi.fn(async () => {}),
  };
  const context = {
    resource: { id: 'one', url: 'viewer://one', entry: talk } as Resource,
    active: true,
    interactive: true,
    signal: new AbortController().signal,
    services,
    ...(paneID ? { editing: { paneID } } : {}),
  } as unknown as PreviewContext;
  const list = new PreviewCommandList();
  const view = render(
    <PreviewFrameFixture list={list}>
      <div data-pane={pane.id}>
        <MediaPreview {...context} />
      </div>
    </PreviewFrameFixture>,
  );
  fireEvent.loadedData(view.container.querySelector('audio')!);
  return { ...view, services, list };
}
const tell = (event: Partial<SpeechRecordingEvent>) =>
  act(async () => {
    const begin = requests.findLast((request) => request.kind === 'recording-begin')!;
    for (const listener of listeners)
      listener({ type: 'speech-recording', event: { id: begin.id, ...event } } as DesktopEvent);
  });
const heard = (seconds: number, ...texts: string[]) =>
  tell({
    kind: 'heard',
    seconds,
    lines: texts.map((text, index) => ({
      start: (seconds - texts.length * 2 + index * 2) * 1000,
      end: (seconds - texts.length * 2 + index * 2 + 2) * 1000,
      text,
    })),
  });
const make = () => act(async () => void (await heldSubtitleDraft(pane.id, talk.path)!.start()));
const fields = () => screen.queryAllByRole<HTMLTextAreaElement>('textbox');
const texts = () => fields().map((field) => field.value);
const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });

it('writes files that read back as the same lines', () => {
  const cues = [
    { start: 500, end: 2250, text: 'Fish & <chips>\n\n at noon' },
    { start: 2250, end: 2250, text: 'a --> b' },
    { start: 4000, end: 5000, text: '  ' },
  ];
  const srt = writeSubtitles(cues, 'srt');
  expect(srt).toBe(
    '1\n00:00:00,500 --> 00:00:02,250\nFish & <chips>\nat noon\n\n' +
      '2\n00:00:02,250 --> 00:00:02,251\na --> b\n',
  );
  const vtt = parseSubtitles(writeSubtitles(cues, 'vtt'), 'vtt');
  expect(vtt.skipped).toBe(0);
  expect(vtt.cues.map((cue) => [cue.start, cue.end, cue.text])).toEqual([
    [500, 2250, 'Fish & <chips>\nat noon'],
    [2250, 2251, 'a --> b'],
  ]);
});

it('shows what is heard as it comes, to correct when the recording ends', async () => {
  open();
  await make();
  expect(requests[0]).toMatchObject({ kind: 'recording-begin', path: talk.path, from: 0 });
  await heard(30, 'Good morning.', 'Today: bridges.');
  expect(screen.getByRole('status').textContent).toBe('Transcribing 0:30 of 1:30');
  expect(texts()).toEqual(['Good morning.', 'Today: bridges.']);
  expect(fields()[0]!.readOnly).toBe(true);
  expect(button('Save…')).toBeNull();
  await tell({ kind: 'ended' });
  expect(screen.getByRole('status').textContent).toBe('2 lines');
  expect(fields()[0]!.readOnly).toBe(false);
  // its time plays from the line
  fireEvent.click(button('0:28')!);
  expect(document.querySelector('audio')!.currentTime).toBeCloseTo(28.001, 3);
});

it('corrects, cuts, joins and removes lines, each with its undo', async () => {
  open();
  await make();
  await heard(30, 'Good mourning everyone.', 'Um.', 'Today: bridges.');
  await tell({ kind: 'ended' });
  const editor = editingPlane(pane.id)!.editor!;
  fireEvent.change(fields()[0]!, { target: { value: 'Good morning everyone.' } });
  const first = fields()[0]!;
  first.focus();
  first.setSelectionRange(13, 13);
  fireEvent.keyDown(first, { key: 'Enter' });
  expect(texts()).toEqual(['Good morning', 'everyone.', 'Um.', 'Today: bridges.']);
  expect(document.activeElement).toBe(fields()[1]);
  fireEvent.click(within(fields()[2]!.closest('li')!).getByLabelText('Remove this line'));
  expect(texts()).toEqual(['Good morning', 'everyone.', 'Today: bridges.']);
  const second = fields()[1]!;
  second.focus();
  second.setSelectionRange(0, 0);
  fireEvent.keyDown(second, { key: 'Backspace' });
  expect(texts()).toEqual(['Good morning everyone.', 'Today: bridges.']);
  expect(fields()[0]!.selectionStart).toBe(13);
  for (let step = 0; step < 4; step++) act(() => void editor.undo());
  expect(texts()).toEqual(['Good mourning everyone.', 'Um.', 'Today: bridges.']);
  // what was heard is no correction to undo
  expect(editor.undo()).toBe(false);
  act(() => void editor.redo());
  expect(texts()[0]).toBe('Good morning everyone.');
});

it('saves beside the recording, under a name that is free, and shows the file', async () => {
  const { services } = open();
  await make();
  await heard(30, 'Good morning.');
  await tell({ kind: 'ended' });
  expect(viewer.unsavedWork).toHaveBeenLastCalledWith([{ kind: 'subtitles', name: talk.name }]);
  const listed = services.list.mock.calls.length;
  await act(async () => fireEvent.click(button('Save…')!));
  expect(viewer.textSaveAs).toHaveBeenLastCalledWith(
    '1\n00:00:28,000 --> 00:00:30,000\nGood morning.\n',
    '/Talks/Bridges.srt',
    expect.any(String),
  );
  expect(viewer.unsavedWork).toHaveBeenLastCalledWith([]);
  expect(services.list.mock.calls.length).toBeGreaterThan(listed);
  existing.add('/Talks/Bridges.vtt');
  fireEvent.click(screen.getByRole('radio', { name: 'VTT' }));
  await act(async () => fireEvent.click(button('Save…')!));
  expect(viewer.textSaveAs.mock.calls.at(-1)![1]).toBe('/Talks/Bridges.transcript.vtt');
  // saved: Done asks nothing
  await act(async () => fireEvent.click(button('Done')!));
  expect(viewer.textPrompt).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Subtitles')).toBeNull();
});

it('stops, keeps what was heard, and goes on from there', async () => {
  open();
  await make();
  await heard(30, 'Good morning.');
  await act(async () => fireEvent.click(button('Stop')!));
  expect(requests.at(-1)!.kind).toBe('recording-stop');
  expect(screen.getByRole('status').textContent).toBe('Stopped at 0:30 of 1:30');
  await act(async () => fireEvent.click(button('Continue')!));
  expect(requests.at(-1)).toMatchObject({ kind: 'recording-begin', from: 30 });
  await heard(60, 'And good evening.');
  await tell({ kind: 'ended', reason: 'Local transcription stopped.' });
  expect(screen.getByRole('alert').textContent).toBe('Local transcription stopped.');
  expect(texts()).toEqual(['Good morning.', 'And good evening.']);
});

it('says what is missing, and opens the settings for it', async () => {
  refuse = 'Choose an installed speech model in Settings → Speech.';
  open();
  await make();
  fireEvent.click(button('Open Speech Settings')!);
  expect(viewer.openSettings).toHaveBeenCalledWith('settings.speech');
  refuse = undefined;
  await act(async () => fireEvent.click(button('Try Again')!));
  await tell({ kind: 'ended' });
  expect(screen.getByText('Nobody speaks in this recording.')).toBeTruthy();
});

it('asks before a closing plane loses them, and stops a transcription with its plane', async () => {
  open();
  await make();
  await heard(30, 'Good morning.');
  expect(await prepareClose([pane.id], [pane])).toBeUndefined();
  expect(viewer.textPrompt).toHaveBeenCalledWith('subtitles', talk.name);
  expect(heldSubtitleDraft(pane.id, talk.path)!.dirty).toBe(true);
  viewer.textPrompt.mockResolvedValueOnce('discard');
  const commit = await prepareClose([pane.id], [pane]);
  // nothing is dropped before the close is certain
  expect(heldSubtitleDraft(pane.id, talk.path)!.dirty).toBe(true);
  await act(async () => commit!());
  expect(heldSubtitleDraft(pane.id, talk.path)).toBeUndefined();
  await waitFor(() => expect(requests.at(-1)!.kind).toBe('recording-stop'));
});

it('is not offered where the recording is no file of the plane', () => {
  open(null);
  expect(heldSubtitleDraft(pane.id, talk.path)).toBeUndefined();
});

it('says what Quit would lose', () => {
  const form = { kind: 'form', name: 'Form.pdf' } as const;
  const subtitles = { kind: 'subtitles', name: 'Talk.m4a' } as const;
  expect(unsavedWorkQuestion([form]).message).toContain('“Form.pdf” is filled in');
  expect(unsavedWorkQuestion([subtitles]).message).toBe(
    'The subtitles of “Talk.m4a” aren’t saved.',
  );
  expect(unsavedWorkQuestion([subtitles, subtitles]).message).toContain('2 recordings');
  expect(unsavedWorkQuestion([form, subtitles]).message).toContain('PDFs and subtitles');
});

describe('subtitles and lyrics already beside the recording', () => {
  const beside = (extension: string, text: string) => ({
    file: {
      ...talk,
      path: `/Talks/Bridges.${extension}`,
      name: `Bridges.${extension}`,
      extension,
      identity: extension,
      size: text.length,
    },
    text,
  });
  const song = '[ti:Bridges]\n[00:01.00][00:09.00]Over the river\n[00:05.00]\n';
  /** Opens the file's lines, as the command does. */
  async function edit(extension: string, text: string) {
    URL.createObjectURL = vi.fn(() => 'blob:track');
    URL.revokeObjectURL = vi.fn();
    const view = open(pane.id, beside(extension, text));
    await waitFor(() => expect(view.services.read).toHaveBeenCalled());
    const command = await waitFor(() => {
      const found = view.list.snapshot().find((item) => item.id === 'media-edit-subtitles')!;
      expect(found.available).toBe(true);
      return found;
    });
    await act(async () => void (await command.run()));
    return typeof command.label === 'function' ? command.label() : command.label;
  }
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const shownTimes = () =>
    [...document.querySelectorAll('.subtitle-time')].map((item) => item.textContent);

  it('edits lyrics and saves them under their own name, tags and all', async () => {
    expect(await edit('lrc', song)).toBe('Edit Lyrics');
    expect(texts()).toEqual(['Over the river', 'Over the river']);
    expect(heldSubtitleDraft(pane.id, talk.path)!.dirty).toBe(false);
    fireEvent.click(button('Adjust…')!);
    type('Seconds, below zero for earlier', '-0,5');
    fireEvent.click(button('Move')!);
    expect(screen.getByText('Every line now starts 0.5 s earlier.')).toBeTruthy();
    await act(async () => fireEvent.click(button('Save…')!));
    expect(viewer.textSaveAs).toHaveBeenLastCalledWith(
      '[ti:Bridges]\n[00:00.50]Over the river\n[00:04.50]\n[00:08.50]Over the river\n[00:13.50]\n',
      '/Talks/Bridges.lrc',
      expect.any(String),
    );
  });

  it('starts lines at the player’s time from the keyboard, one after the other', async () => {
    await edit('lrc', song);
    const player = document.querySelector('audio')!;
    player.currentTime = 2;
    fields()[0]!.focus();
    fireEvent.keyDown(fields()[0]!, { key: 'Enter', altKey: true });
    expect(document.activeElement).toBe(fields()[1]);
    player.currentTime = 12;
    fireEvent.keyDown(fields()[1]!, { key: 'Enter', altKey: true });
    expect(shownTimes()).toEqual(['0:02', '0:12']);
    act(() => void editingPlane(pane.id)!.editor!.undo());
    expect(shownTimes()).toEqual(['0:02', '0:09']);
  });

  it('replaces a word everywhere as one change, and names who speaks', async () => {
    const srt =
      '1\n00:00:01,000 --> 00:00:02,000\n<i>Anna met Ana.</i>\n\n2\n00:00:02,000 --> 00:00:03,000\nAna left.\n';
    await edit('srt', srt);
    expect(screen.getByText(/keeps the words and times of Bridges\.srt/)).toBeTruthy();
    fireEvent.click(button('Adjust…')!);
    type('Words to replace', 'ana');
    type('Words to put there', 'Ioana');
    fireEvent.click(button('Replace All')!);
    expect(texts()).toContain('Anna met Ioana.');
    expect(texts()).toContain('Ioana left.');
    expect(screen.getByText('Replaced in 2 places.')).toBeTruthy();
    act(() => void editingPlane(pane.id)!.editor!.undo());
    expect(texts()).toContain('Ana left.');
    fireEvent.click(screen.getByLabelText('Name the speakers'));
    fireEvent.change(screen.getByLabelText('Speaker at 0:01'), { target: { value: 'Host' } });
    // the next line goes on with the same speaker
    expect(screen.getByLabelText<HTMLInputElement>('Speaker at 0:02').placeholder).toBe('Host');
    fireEvent.click(screen.getByRole('radio', { name: 'VTT' }));
    await act(async () => fireEvent.click(button('Save…')!));
    expect(viewer.textSaveAs.mock.calls.at(-1)![0]).toContain('<v Host>Ana left.');
    expect(viewer.textSaveAs.mock.calls.at(-1)![1]).toBe('/Talks/Bridges.vtt');
  });
});
