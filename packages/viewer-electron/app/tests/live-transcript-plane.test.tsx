// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stateSchema } from '../src/desktop/persistence/storage';
import { liveInputEnabled } from '../src/desktop/speech/live-input-switch';
import { agentCommandID } from '../src/domain/agents/safety';
import type { Bootstrap, DesktopEvent, TranscriptPane } from '../src/domain/contracts';
import { transcriptLimits } from '../src/domain/live-input/transcript';
import type { TranscriptLine } from '../src/domain/live-input/transcript';
import type { SpeechLiveEvent } from '../src/domain/speech/live';
import type { SpeechRequest } from '../src/domain/speech/recognition';
import { paneTitle } from '../src/domain/workspaces/planes';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import type { CommandContext } from '../src/renderer/commands/registry';
import { windowCommands } from '../src/renderer/commands/window';
import type { WindowActions } from '../src/renderer/commands/window';
import TranscriptPlane, { transcriptFile } from '../src/renderer/live-input/TranscriptPlane';
import {
  clearLiveTranscript,
  liveTranscript,
  liveTranscriptFullNote,
  resetLiveTranscript,
} from '../src/renderer/live-input/session';
import { addContentPane, addPane } from '../src/renderer/state/panes';
import {
  activeWorkspace,
  flushState,
  getState,
  initialize,
  setActivePane,
  useViewer,
} from '../src/renderer/state/store';
import { contentPlaneActions } from '../src/renderer/workspace/content-planes';
import type { WorkspaceController } from '../src/renderer/workspace/context';
import { paneRoute } from '../src/renderer/workspace/tree';

/** The microphone: what the plane asked of it, and the audio and failures a test sends as it. */
const microphone = vi.hoisted(() => ({
  opened: [] as {
    microphone: string;
    signal: AbortSignal;
    chunk(bytes: Uint8Array<ArrayBuffer>): void;
    failed(message: string): void;
    stopped: boolean;
  }[],
  refuse: undefined as string | undefined,
  /** Held until a test lets the microphone open. */
  gate: undefined as Promise<void> | undefined,
}));
vi.mock('../src/renderer/live-input/capture', () => ({
  captureLive: async (options: {
    microphone: string;
    signal: AbortSignal;
    chunk(bytes: Uint8Array<ArrayBuffer>): void;
    failed(message: string): void;
  }) => {
    await microphone.gate;
    if (microphone.refuse) throw new Error(microphone.refuse);
    const opened = { ...options, stopped: false };
    microphone.opened.push(opened);
    return {
      stop: () => {
        opened.stopped = true;
      },
    };
  },
}));

const home = '/Users/al';
const start = (changes: Partial<Bootstrap> = {}) =>
  initialize({
    home,
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    liveInputAvailable: true,
    ...changes,
  });

/** The desktop's speech service, as the window sees it. */
function desktop() {
  const requests: SpeechRequest[] = [];
  const listeners = new Set<(event: DesktopEvent) => void>();
  const answers = {
    begin: undefined as string | undefined,
    audio: undefined as string | undefined,
    /** Held until a test lets Stop be answered. */
    stop: undefined as Promise<void> | undefined,
  };
  const speech = vi.fn(async (request: SpeechRequest) => {
    requests.push(request);
    if (request.kind === 'live-begin') {
      if (answers.begin) throw new Error(answers.begin);
      return { id: request.id, microphone: 'built-in', language: 'auto', model: 'base' };
    }
    if (request.kind === 'live-audio' && answers.audio) throw new Error(answers.audio);
    if (request.kind === 'live-stop') await answers.stop;
    return null;
  });
  const viewer = {
    save: vi.fn(async () => {}),
    speech,
    onEvent: (listener: (event: DesktopEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clipboardWriteText: vi.fn(async (_text: string) => {}),
    textSaveAs: vi.fn(async (_text: string, _name: string, _session: string) => null),
    textEditEnd: vi.fn(async (_session: string) => {}),
    openSettings: vi.fn(async (_section: string) => {}),
  };
  Object.assign(window, { viewer });
  const kinds = () => requests.map((request) => request.kind);
  const id = () => (requests.find((request) => request.kind === 'live-begin') as { id: string }).id;
  const lastID = () =>
    (requests.findLast((request) => request.kind === 'live-begin') as { id: string }).id;
  const tell = (event: SpeechLiveEvent) =>
    act(() => {
      for (const listener of listeners) listener({ type: 'speech-live', event });
    });
  return { viewer, requests, answers, kinds, id, lastID, tell, listeners };
}

const line = (start: number, end: number, text: string, continues = false): TranscriptLine => ({
  kind: 'line',
  start,
  end,
  text,
  continues,
});

function Shown({ id }: { id: string }) {
  const pane = useViewer((state) => activeWorkspace(state).panes.find((item) => item.id === id));
  return pane?.type === 'transcript' ? <TranscriptPlane pane={pane} /> : null;
}
function open(path = home) {
  const id = crypto.randomUUID();
  act(() => addContentPane({ id, type: 'transcript', path }));
  const registry = new CommandRegistry();
  const view = render(
    <CommandsContext.Provider value={registry}>
      <Shown id={id} />
    </CommandsContext.Provider>,
  );
  return { id, registry, view };
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string) => act(async () => void fireEvent.click(button(name)));
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const lines = () =>
  [...document.querySelectorAll('.transcript-lines li')].map((item) =>
    item.textContent!.replace(/\s+/g, ' '),
  );
const pcm = (bytes = 6400) => new Uint8Array(bytes).fill(64);

let service: ReturnType<typeof desktop>;
beforeEach(() => {
  start();
  service = desktop();
  microphone.opened.length = 0;
  microphone.refuse = undefined;
  microphone.gate = undefined;
});
afterEach(async () => {
  cleanup();
  resetLiveTranscript();
  vi.restoreAllMocks();
  await flushState(false);
});

describe('a Live Transcript plane', () => {
  it('starts nothing by itself: it waits for Start', async () => {
    open();
    await settle();
    expect(service.requests).toEqual([]);
    expect(microphone.opened).toEqual([]);
    expect(screen.getByText('Nothing written yet')).toBeTruthy();
    expect(screen.getByText(/recognized on this Mac\. No audio is kept\./)).toBeTruthy();
    expect(button('Start').disabled).toBe(false);
    for (const name of ['Copy', 'Save…', 'Clear…']) expect(button(name).disabled, name).toBe(true);
  });

  it('asks the desktop first, then opens the microphone it names', async () => {
    open();
    await press('Start');
    expect(service.kinds()).toEqual(['live-begin']);
    expect(microphone.opened.map((item) => item.microphone)).toEqual(['built-in']);
    expect(button('Stop').disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toContain('Listening');
    expect(screen.getByLabelText('Microphone level')).toBeTruthy();
    expect(screen.getByText('Listening for speech')).toBeTruthy();
    expect(liveTranscript().model).toBe('base');
  });

  it('says it is loading the model until the microphone is open', async () => {
    let allow = () => {};
    microphone.gate = new Promise((done) => {
      allow = done;
    });
    open();
    await press('Start');
    expect(screen.getByRole('status').textContent).toBe('Loading the speech model…');
    expect(button('Stop').disabled).toBe(false);
    allow();
    await settle();
    expect(screen.getByRole('status').textContent).toContain('Listening');
  });

  it('sends the audio as it comes, under the session it began', async () => {
    open();
    await press('Start');
    const audio = pcm();
    await act(async () => microphone.opened[0]!.chunk(audio));
    await act(async () => microphone.opened[0]!.chunk(audio));
    expect(service.requests.slice(1)).toEqual([
      { kind: 'live-audio', id: service.id(), pcm: audio },
      { kind: 'live-audio', id: service.id(), pcm: audio },
    ]);
    expect(liveTranscript().level).toBeGreaterThan(0);
  });

  it('writes each line where it was said, and names what was not transcribed', async () => {
    open();
    await press('Start');
    const id = service.id();
    service.tell({ kind: 'line', id, line: line(0, 4, 'Good morning, everyone.') });
    service.tell({ kind: 'line', id, line: line(4, 29, 'Today we begin with', false) });
    service.tell({ kind: 'line', id, line: line(29, 40, 'the second chapter.', true) });
    service.tell({ kind: 'gap', id, gap: { kind: 'gap', start: 40, end: 135 } });
    service.tell({ kind: 'line', id, line: line(135, 140, 'Any questions?') });
    expect(lines()).toEqual([
      '0:00Good morning, everyone.',
      '0:04Today we begin with',
      '0:29the second chapter.',
      '0:40 to 2:15 was not transcribed: recognition was behind live audio.',
      '2:15Any questions?',
    ]);
    // a line that goes on with the one before keeps its time for a reader, and hides it
    expect(document.querySelectorAll('.transcript-continues')).toHaveLength(1);
    expect(button('Copy').disabled).toBe(false);
  });

  it('ignores what another session says', async () => {
    open();
    await press('Start');
    service.tell({ kind: 'line', id: crypto.randomUUID(), line: line(0, 1, 'Not this one.') });
    service.tell({ kind: 'ended', id: crypto.randomUUID() });
    expect(lines()).toEqual([]);
    expect(button('Stop')).toBeTruthy();
  });

  it('says when recognition is behind, and stops saying it when it has caught up', async () => {
    open();
    await press('Start');
    const state = { recognizing: true, waitingSeconds: 14, behind: true, skippedSeconds: 0 };
    service.tell({ kind: 'state', id: service.id(), state });
    expect(screen.getByText(/Recognition is behind live audio/)).toBeTruthy();
    service.tell({ kind: 'state', id: service.id(), state: { ...state, behind: false } });
    expect(screen.queryByText(/Recognition is behind live audio/)).toBeNull();
  });

  it('lets go of the microphone at once on Stop, and still writes what was heard', async () => {
    let answer = () => {};
    service.answers.stop = new Promise((done) => {
      answer = done;
    });
    open();
    await press('Start');
    const id = service.id();
    await press('Stop');
    expect(microphone.opened[0]!.stopped).toBe(true);
    expect(service.kinds()).toEqual(['live-begin', 'live-stop']);
    expect(screen.getByRole('status').textContent).toBe('Writing what was heard…');
    expect(button('Stop').disabled).toBe(true);
    // audio that was on its way is not sent to a session that is stopping
    await act(async () => microphone.opened[0]!.chunk(pcm()));
    service.tell({ kind: 'line', id, line: line(0, 3, 'The last words.') });
    service.tell({ kind: 'ended', id });
    answer();
    await settle();
    expect(lines()).toEqual(['0:00The last words.']);
    expect(button('Continue').disabled).toBe(false);
    expect(service.kinds()).toEqual(['live-begin', 'live-stop']);
  });

  it('goes on after what it holds when it is continued', async () => {
    open();
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 62, 'The first part.') });
    await press('Stop');
    service.tell({ kind: 'ended', id: service.id() });
    await settle();
    const began = liveTranscript().started;
    await press('Continue');
    expect(service.lastID()).not.toBe(service.id());
    service.tell({ kind: 'line', id: service.lastID(), line: line(1, 5, 'The second part.') });
    expect(lines()).toEqual(['0:00The first part.', '1:03The second part.']);
    expect(liveTranscript().started).toBe(began);
    // the first session has ended: nothing it says is written
    service.tell({ kind: 'line', id: service.id(), line: line(5, 6, 'Late.') });
    expect(lines()).toHaveLength(2);
  });

  it('shows why a session ended by itself, and lets go of the microphone', async () => {
    open();
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 2, 'Kept.') });
    service.tell({
      kind: 'ended',
      id: service.id(),
      reason: 'Local transcription stopped. Start the live transcript again.',
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Local transcription stopped. Start the live transcript again.',
    );
    expect(microphone.opened[0]!.stopped).toBe(true);
    expect(lines()).toEqual(['0:00Kept.']);
    expect(button('Continue').disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Open Speech Settings' })).toBeNull();
  });

  it('offers Speech Settings when no model is chosen, and opens no microphone', async () => {
    service.answers.begin = 'Choose an installed speech model in Settings → Speech.';
    open();
    await press('Start');
    expect(screen.getByRole('alert').textContent).toContain(
      'Choose an installed speech model in Settings → Speech.',
    );
    expect(microphone.opened).toEqual([]);
    await press('Open Speech Settings');
    expect(service.viewer.openSettings).toHaveBeenCalledWith('settings.speech');
    expect(button('Start').disabled).toBe(false);
  });

  it('ends the session on the desktop when the microphone cannot be opened', async () => {
    microphone.refuse = 'Microphone access is off for Viewer.';
    open();
    await press('Start');
    expect(screen.getByRole('alert').textContent).toBe('Microphone access is off for Viewer.');
    expect(service.requests).toEqual([
      { kind: 'live-begin', id: service.id() },
      { kind: 'live-cancel', id: service.id() },
    ]);
    expect(button('Start').disabled).toBe(false);
  });

  it('stops once when the desktop refuses the audio', async () => {
    open();
    await press('Start');
    service.answers.audio = 'This live transcript has ended or belongs to another window.';
    await act(async () => {
      microphone.opened[0]!.chunk(pcm());
      microphone.opened[0]!.chunk(pcm());
    });
    await settle();
    expect(microphone.opened[0]!.stopped).toBe(true);
    expect(service.kinds().filter((kind) => kind === 'live-cancel')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe(
      'This live transcript has ended or belongs to another window.',
    );
  });

  it('stops when the microphone goes away', async () => {
    open();
    await press('Start');
    await act(async () =>
      microphone.opened[0]!.failed(
        'The microphone disconnected. Choose an available microphone and start again.',
      ),
    );
    expect(service.kinds()).toEqual(['live-begin', 'live-cancel']);
    expect(screen.getByRole('alert').textContent).toContain('The microphone disconnected.');
    expect(button('Start').disabled).toBe(false);
  });

  it('cancels a session that is stopped while its model loads', async () => {
    let allow = () => {};
    microphone.gate = new Promise((done) => {
      allow = done;
    });
    open();
    await press('Start');
    await press('Stop');
    expect(service.kinds()).toEqual(['live-begin', 'live-cancel']);
    expect(button('Start').disabled).toBe(false);
    allow();
    await settle();
    // the microphone that opened after the session ended is let go
    expect(microphone.opened.map((item) => item.stopped)).toEqual([true]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stops its session when the plane is closed', async () => {
    const { view } = open();
    await press('Start');
    await act(async () => view.unmount());
    expect(microphone.opened[0]!.stopped).toBe(true);
    expect(service.kinds()).toEqual(['live-begin', 'live-stop']);
  });

  it('stops a session that fills the transcript, and does not start a full one', async () => {
    open();
    await press('Start');
    const id = service.id();
    service.tell({
      kind: 'line',
      id,
      line: line(0, transcriptLimits.seconds, 'A long day.'),
    });
    expect(service.kinds()).toEqual(['live-begin', 'live-stop']);
    service.tell({ kind: 'ended', id });
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(liveTranscriptFullNote);
    await press('Continue');
    expect(service.kinds()).toEqual(['live-begin', 'live-stop']);
    expect(screen.getByRole('alert').textContent).toBe(liveTranscriptFullNote);
  });

  it('copies the transcript as text', async () => {
    open();
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 4, 'Good morning.') });
    service.tell({ kind: 'line', id: service.id(), line: line(4, 9, 'Shall we begin?') });
    await press('Copy');
    expect(service.viewer.clipboardWriteText).toHaveBeenCalledWith(
      'Good morning.\nShall we begin?',
    );
    expect(getState().notice).toBe('Transcript copied.');
  });

  it('offers the transcript as Markdown in the folder of its plane, and ends that save', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 20, 9, 5).getTime());
    open('/Users/al/Lectures');
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 4, 'Good morning.') });
    await press('Save…');
    await settle();
    const [text, name, session] = service.viewer.textSaveAs.mock.calls[0]!;
    expect(name).toBe('/Users/al/Lectures/Live transcript 2026-12-20 09.05.md');
    expect(text).toBe('# Live transcript\n\nStarted 2026-12-20 09:05.\n\n**0:00** Good morning.\n');
    expect(service.viewer.textEditEnd).toHaveBeenCalledWith(session);
  });

  it('asks before clearing, only while nothing listens, and keeps on Keep', async () => {
    open();
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 4, 'Good morning.') });
    expect(button('Clear…').disabled).toBe(true);
    await press('Stop');
    service.tell({ kind: 'ended', id: service.id() });
    await settle();
    await press('Clear…');
    expect(screen.getByText('Clear the transcript?')).toBeTruthy();
    await press('Keep');
    expect(lines()).toEqual(['0:00Good morning.']);
    await press('Clear…');
    await press('Clear');
    expect(lines()).toEqual([]);
    expect(button('Start').disabled).toBe(false);
    expect(liveTranscript().started).toBeUndefined();
  });

  it('answers its buttons by name for its own plane, to a person only', async () => {
    const { id, registry } = open();
    const offered = (paneID: string = id) =>
      registry
        .list({ paneID, global: false })
        .map((command) => command.id)
        .sort();
    expect(offered()).toEqual(['live-transcript-start']);
    await act(async () => {
      await registry.invoke('live-transcript-start', { paneID: id });
    });
    expect(offered()).toEqual(['live-transcript-stop']);
    service.tell({ kind: 'line', id: service.id(), line: line(0, 4, 'Good morning.') });
    expect(offered()).toEqual([
      'live-transcript-copy',
      'live-transcript-save-markdown',
      'live-transcript-save-srt',
      'live-transcript-save-vtt',
      'live-transcript-stop',
    ]);
    expect(offered('another-plane')).toEqual([]);
    // asked about another plane, as a key's label is, its commands are not that plane's
    const about: CommandContext = {
      scope: 'window',
      workspaceID: activeWorkspace().id,
      paneID: 'another-plane',
      selection: [],
      clipboard: null,
      jobs: [],
    };
    expect(registry.list({ sources: ['transcript:' + id], context: about })).toEqual([]);
    await act(async () => {
      await registry.invoke('live-transcript-save-srt', { paneID: id });
    });
    await settle();
    const [text, name] = service.viewer.textSaveAs.mock.calls[0]!;
    expect(name).toMatch(/\/Live transcript \d{4}-\d\d-\d\d \d\d\.\d\d\.srt$/);
    expect(text).toBe('1\n00:00:00,000 --> 00:00:04,000\nGood morning.\n');
    const calls = service.requests.length;
    for (const command of registry.list({ paneID: id, global: false })) {
      // a custom action is not a person: it can neither stop the session nor take what was heard
      await expect(
        registry.invoke(command.id, { paneID: id, context: { invocation: 'custom-action' } }),
        command.id,
      ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
      expect(() => agentCommandID(command.id, []), command.id).toThrow();
    }
    expect(service.requests).toHaveLength(calls);
    expect(service.viewer.clipboardWriteText).not.toHaveBeenCalled();
    expect(service.viewer.textSaveAs).toHaveBeenCalledTimes(1);
  });

  it('keeps what it holds while a session adds to it', async () => {
    open();
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 4, 'Good morning.') });
    act(() => clearLiveTranscript());
    expect(lines()).toEqual(['0:00Good morning.']);
  });

  it('is off, with no commands, where live transcripts are not turned on', async () => {
    start({ liveInputAvailable: undefined });
    const { id, registry } = open();
    expect(screen.getByText('Live transcripts are off in this copy of Viewer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(registry.list({ paneID: id, global: false })).toEqual([]);
  });
});

describe('a transcript as a file', () => {
  const entries = [line(0, 4, 'Good morning.'), line(4, 9, 'Shall we begin?')];
  const began = new Date(2026, 11, 20, 14, 30).getTime();

  it('is named for when it began, in each form', () => {
    expect(transcriptFile(entries, 'markdown', began).name).toBe(
      'Live transcript 2026-12-20 14.30.md',
    );
    expect(transcriptFile(entries, 'srt', began).name).toBe('Live transcript 2026-12-20 14.30.srt');
    expect(transcriptFile(entries, 'vtt', undefined).name).toBe('Live transcript.vtt');
  });

  it('holds the same words in each form', () => {
    expect(transcriptFile(entries, 'markdown', began).text).toContain('Started 2026-12-20 14:30.');
    expect(transcriptFile(entries, 'markdown', undefined).text).not.toContain('Started');
    expect(transcriptFile(entries, 'srt', began).text).toContain(
      '2\n00:00:04,000 --> 00:00:09,000\nShall we begin?',
    );
    expect(transcriptFile(entries, 'vtt', began).text.startsWith('WEBVTT\n')).toBe(true);
  });
});

describe('opening a live transcript', () => {
  function planes() {
    const controller = {
      focusPane: vi.fn<WorkspaceController['focusPane']>(),
      rootID: vi.fn<WorkspaceController['rootID']>(() => 'root'),
      openDiff: vi.fn<WorkspaceController['openDiff']>(),
      open: vi.fn<WorkspaceController['open']>(),
      existingPaneID: vi.fn<WorkspaceController['existingPaneID']>(),
    };
    const actions = contentPlaneActions({
      controller: () => controller,
      registerContent: (pane, parentID) => addContentPane(pane, !parentID),
    });
    return { controller, actions };
  }
  const transcripts = () =>
    activeWorkspace().panes.filter((pane) => pane.type === 'transcript') as TranscriptPane[];

  it('opens one plane a workspace, and starts nothing', async () => {
    const { controller, actions } = planes();
    actions.openTranscript();
    expect(transcripts()).toEqual([{ id: expect.any(String), type: 'transcript', path: home }]);
    const id = transcripts()[0]!.id;
    actions.openTranscript();
    expect(transcripts()).toHaveLength(1);
    expect(controller.focusPane).toHaveBeenLastCalledWith(id, { activate: true });
    expect(controller.focusPane).toHaveBeenCalledTimes(2);
    expect(service.requests).toEqual([]);
  });

  it('offers its file in the folder that was in front', () => {
    const { actions } = planes();
    act(() => setActivePane(addPane('/Users/al/Lectures', 'folder', true, { remember: false }).id));
    actions.openTranscript();
    expect(transcripts().map((pane) => pane.path)).toEqual(['/Users/al/Lectures']);
  });

  it('offers its file in the home folder when a server folder was in front', () => {
    const { actions } = planes();
    const server = `viewer-sftp://${crypto.randomUUID()}/srv/lectures`;
    act(() => setActivePane(addPane(server, 'folder', true, { remember: false }).id));
    actions.openTranscript();
    expect(transcripts().map((pane) => pane.path)).toEqual([home]);
  });

  it('is one command in the window, for a person, only where it is turned on', () => {
    const openTranscript = vi.fn();
    const actions = {
      workspace: new Proxy({} as Record<string, unknown>, {
        get: (_target, name) => (name === 'openTranscript' ? openTranscript : vi.fn()),
      }),
      ready: true,
      tool: null,
    } as unknown as WindowActions;
    const context = {
      scope: 'window',
      workspaceID: '',
      selection: [],
    } as unknown as CommandContext;
    const command = windowCommands(actions).find((item) => item.id === 'live-transcript')!;
    expect([command.label, command.group, command.humanOnly]).toEqual([
      'Transcribe Live Audio…',
      'Speech',
      true,
    ]);
    expect(command.when(context)).toBe(true);
    expect(command.when({ ...context, scope: 'sidebar' })).toBe(false);
    void command.run(context);
    expect(openTranscript).toHaveBeenCalledTimes(1);
    expect(() => agentCommandID('live-transcript', [])).toThrow();
    start({ liveInputAvailable: undefined });
    expect(command.when(context)).toBe(false);
  });

  it('is turned on by VIEWER_LIVE_INPUT=1 and nothing else', () => {
    expect(liveInputEnabled({ VIEWER_LIVE_INPUT: '1' })).toBe(true);
    for (const value of ['0', 'true', '', undefined])
      expect(liveInputEnabled({ VIEWER_LIVE_INPUT: value }), String(value)).toBe(false);
  });
});

describe('a Live Transcript plane in the saved workspace', () => {
  it('is saved as a plane and a folder, with none of what it heard', async () => {
    const { id } = open('/Users/al/Lectures');
    await press('Start');
    service.tell({ kind: 'line', id: service.id(), line: line(0, 4, 'Good morning.') });
    const saved = stateSchema.parse(getState().saved);
    const pane = saved.workspaces[0]!.panes.find((item) => item.id === id);
    expect(pane).toEqual({ id, type: 'transcript', path: '/Users/al/Lectures' });
    expect(JSON.stringify(getState().saved)).not.toContain('Good morning');
    expect(paneTitle(pane!)).toBe('Live Transcript');
    expect(paneRoute('transcript', id)).toBe(`/transcripts/${id}`);
  });

  it('is refused with anything more', () => {
    const { id } = open();
    const state = (changes: Record<string, unknown>) => {
      const saved = structuredClone(getState().saved);
      const space = saved.workspaces[0]!;
      space.panes = space.panes.map((pane) =>
        pane.id === id ? ({ ...pane, ...changes } as TranscriptPane) : pane,
      );
      return saved;
    };
    expect(stateSchema.safeParse(state({})).success).toBe(true);
    expect(stateSchema.safeParse(state({ entries: [] })).success).toBe(false);
    expect(stateSchema.safeParse(state({ text: 'Good morning.' })).success).toBe(false);
    expect(stateSchema.safeParse(state({ path: 'viewer-sftp://a/b' })).success).toBe(false);
  });

  it('starts nothing when it comes back with its workspace', async () => {
    const { id } = open('/Users/al/Lectures');
    const saved = structuredClone(getState().saved);
    cleanup();
    resetLiveTranscript();
    start({ state: saved });
    const registry = new CommandRegistry();
    render(
      <CommandsContext.Provider value={registry}>
        <Shown id={id} />
      </CommandsContext.Provider>,
    );
    await settle();
    expect(button('Start').disabled).toBe(false);
    expect(service.requests).toEqual([]);
    expect(microphone.opened).toEqual([]);
  });
});
