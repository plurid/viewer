import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TranscriptPane } from '@/domain/contracts';
import {
  clockTime,
  transcriptFormats,
  transcriptMarkdown,
  transcriptSRT,
  transcriptText,
  transcriptVTT,
} from '@/domain/live-input/transcript';
import type { TranscriptEntry, TranscriptFormat } from '@/domain/live-input/transcript';
import { useCommandSource } from '@/renderer/commands/context';
import type { CommandDefinition } from '@/renderer/commands/registry';
import { activeWorkspace, announce, report, useViewer } from '@/renderer/state/store';
import { Button, Empty } from '@/renderer/ui/primitives';
import {
  clearLiveTranscript,
  startLiveTranscript,
  stopLiveTranscript,
  useLiveTranscript,
} from './session';
import type { LivePhase } from './session';
import './transcript.css';

const two = (value: number) => String(value).padStart(2, '0');
/** `2026-12-20 13:04`, on this Mac's clock: for a transcript's first line and its file's name. */
function startedLabel(at: number): string {
  const date = new Date(at);
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}`
  );
}

/** The transcript in one of the forms it is saved in, and the name its file is offered under. */
export function transcriptFile(
  entries: readonly TranscriptEntry[],
  format: TranscriptFormat,
  started: number | undefined,
): { name: string; text: string } {
  const when = started === undefined ? undefined : startedLabel(started);
  const extension = transcriptFormats.find((item) => item.id === format)!.extension;
  const name = tr('Live transcript{value}.{extension}', {
    value: when ? ' ' + when.replace(':', '.') : '',
    extension,
  });
  if (format === 'srt') return { name, text: transcriptSRT(entries) };
  if (format === 'vtt') return { name, text: transcriptVTT(entries) };
  return {
    name,
    text: transcriptMarkdown(entries, {
      title: tr('Live transcript'),
      ...(when ? { started: when } : {}),
    }),
  };
}

const status: Record<LivePhase, string> = {
  idle: '',
  starting: tr('Loading the speech model…'),
  listening: tr('Listening'),
  stopping: tr('Writing what was heard…'),
};

interface TranscriptActions {
  paneID: string;
  phase(): LivePhase;
  any(): boolean;
  save(format: TranscriptFormat): void;
  copy(): void;
}

/** The plane's own commands: what its buttons do, by name. */
function transcriptCommands(actions: TranscriptActions): CommandDefinition[] {
  const own = (paneID: string | undefined) => paneID === actions.paneID;
  const command = (
    definition: Pick<CommandDefinition, 'id' | 'label' | 'when' | 'run'> &
      Partial<CommandDefinition>,
  ): CommandDefinition => ({
    group: 'Live Transcript',
    icon: 'microphone',
    // the microphone and what it heard are the person's
    humanOnly: true,
    remember: false,
    ...definition,
  });
  return [
    command({
      id: 'live-transcript-start',
      label: tr('Start Live Transcript'),
      aliases: ['listen', 'transcribe', 'captions'],
      when: (context) => own(context.paneID) && actions.phase() === 'idle',
      run: () => startLiveTranscript(),
    }),
    command({
      id: 'live-transcript-stop',
      label: tr('Stop Live Transcript'),
      when: (context) => own(context.paneID) && actions.phase() !== 'idle',
      run: () => stopLiveTranscript(),
    }),
    command({
      id: 'live-transcript-copy',
      label: tr('Copy Transcript'),
      icon: 'copy',
      when: (context) => own(context.paneID) && actions.any(),
      run: actions.copy,
    }),
    ...transcriptFormats.map((format) =>
      command({
        id: `live-transcript-save-${format.id}`,
        label: tr('Save Transcript as {label}…', { label: format.label }),
        icon: 'share',
        when: (context) => own(context.paneID) && actions.any(),
        run: () => actions.save(format.id),
      }),
    ),
  ];
}

/**
 * A live transcript: what the microphone hears, written here as it is said. Recognition runs on
 * this Mac and no audio is kept. The plane starts nothing by itself: one restored with its
 * workspace waits for Start.
 */
export default function TranscriptPlane({ pane }: { pane: TranscriptPane }) {
  const live = useLiveTranscript();
  const available = useViewer((state) => state.bootstrap.liveInputAvailable === true);
  const [clearing, setClearing] = useState(false);
  const scroller = useRef<HTMLOListElement>(null);
  /** Whether the list was at its end before the newest entry: it then follows the speech. */
  const following = useRef(true);
  const any = live.entries.length > 0;
  const idle = live.phase === 'idle';

  // the plane is where a session is seen: one that is closed does not keep listening
  useEffect(() => () => void stopLiveTranscript(), []);
  useLayoutEffect(() => {
    const list = scroller.current;
    if (list && following.current) list.scrollTop = list.scrollHeight;
  }, [live.entries.length]);
  useEffect(() => {
    if (!idle) setClearing(false);
  }, [idle]);

  const save = (format: TranscriptFormat) => {
    const file = transcriptFile(live.entries, format, live.started);
    const session = crypto.randomUUID();
    // offered in the plane's folder, under a name that says when it began
    void window.viewer
      .textSaveAs(file.text, `${pane.path.replace(/\/$/, '')}/${file.name}`, session)
      .catch(report)
      .finally(() => window.viewer.textEditEnd(session).catch(() => {}));
  };
  const copy = () => {
    void window.viewer
      .clipboardWriteText(transcriptText(live.entries))
      .then(() => announce(tr('Transcript copied.')))
      .catch(report);
  };

  const state = useRef({ phase: live.phase, any });
  state.current = { phase: live.phase, any };
  useCommandSource(
    `transcript:${pane.id}`,
    {
      context: () => ({
        scope: 'window',
        workspaceID: activeWorkspace().id,
        paneID: pane.id,
        selection: [],
        clipboard: null,
        jobs: [],
      }),
      definitions: () =>
        available
          ? transcriptCommands({
              paneID: pane.id,
              phase: () => state.current.phase,
              any: () => state.current.any,
              save,
              copy,
            })
          : [],
    },
    [pane.id, live.phase, any, available, live.entries.length],
  );

  if (!available) {
    return (
      <section className="transcript-plane" aria-label={tr('Live Transcript')}>
        <Empty
          icon="microphone"
          title={tr('Live transcripts are off in this copy of Viewer')}
          detail={tr('They are being tried out and are not turned on yet.')}
        />
      </section>
    );
  }
  const needsSettings = /Settings → Speech/.test(live.error);
  return (
    <section className="transcript-plane" aria-label={tr('Live Transcript')}>
      <header className="transcript-toolbar">
        {idle ? (
          <Button variant="primary" onClick={() => void startLiveTranscript()}>
            {any ? tr('Continue') : tr('Start')}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={live.phase === 'stopping'}
            onClick={() => void stopLiveTranscript()}
          >
            {tr('Stop')}
          </Button>
        )}
        <span className="transcript-status" role="status">
          {status[live.phase]}
          {live.phase === 'listening' && (
            <meter min="0" max="0.3" value={live.level} aria-label={tr('Microphone level')} />
          )}
        </span>
        {clearing ? (
          <>
            <span className="transcript-ask">{tr('Clear the transcript?')}</span>
            <Button
              variant="danger"
              onClick={() => {
                clearLiveTranscript();
                setClearing(false);
              }}
            >
              {tr('Clear')}
            </Button>
            <Button variant="secondary" onClick={() => setClearing(false)}>
              {tr('Keep')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" disabled={!any} onClick={copy}>
              {tr('Copy')}
            </Button>
            <Button variant="secondary" disabled={!any} onClick={() => save('markdown')}>
              {tr('Save…')}
            </Button>
            <Button variant="quiet" disabled={!any || !idle} onClick={() => setClearing(true)}>
              {tr('Clear…')}
            </Button>
          </>
        )}
      </header>
      {live.error && (
        <p className="transcript-note transcript-problem" role="alert">
          <span>{trMessage(live.error)}</span>
          {needsSettings && (
            <Button
              variant="secondary"
              onClick={() => void window.viewer.openSettings('settings.speech')}
            >
              {tr('Open Speech Settings')}
            </Button>
          )}
        </p>
      )}
      {live.recognition?.behind && (
        <p className="transcript-note" role="status">
          {tr(
            'Recognition is behind live audio. A smaller model in Settings → Speech keeps up better.',
          )}
        </p>
      )}
      {any ? (
        <ol
          className="transcript-lines"
          ref={scroller}
          tabIndex={0}
          aria-label={tr('Transcript')}
          onScroll={(event) => {
            const list = event.currentTarget;
            following.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
          }}
        >
          {live.entries.map((entry, index) =>
            entry.kind === 'gap' ? (
              <li key={index} className="transcript-gap">
                <p>
                  {tr(
                    '{clockTime} to {clockTime2} was not transcribed: recognition was behind live audio.',
                    { clockTime: clockTime(entry.start), clockTime2: clockTime(entry.end) },
                  )}
                </p>
              </li>
            ) : (
              <li key={index} className={entry.continues ? 'transcript-continues' : undefined}>
                <time>{clockTime(entry.start)}</time>
                <p>{entry.text}</p>
              </li>
            ),
          )}
        </ol>
      ) : (
        <Empty
          icon="microphone"
          title={idle ? tr('Nothing written yet') : tr('Listening for speech')}
          detail={
            idle
              ? tr(
                  'Start, and what the microphone hears is written here as it is said. The words are recognized on this Mac. No audio is kept.',
                )
              : tr('Words appear a moment after they are said.')
          }
        />
      )}
    </section>
  );
}
