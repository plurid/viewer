import type { KeyboardEvent } from 'react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { MediaPane as Pane } from '@/domain/contracts';
import type { MediaTransform } from '@/domain/operations/transforms';
import { canCutFast, sequenceFormats, separateAudioProblem } from '@/domain/media/sequence';
import { mediaTime, transformExtension } from '@/domain/operations/transforms';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import { Failure, IconButton, Loading, tryAgainLabel } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { plural } from '@/domain/plural';
import { statusLabel } from '@/renderer/ui/status-labels';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { DestinationField } from '@/renderer/ui/DestinationField';
import { FileNameField, fileNameError } from '@/renderer/ui/FileNameField';
import { FormField } from '@/renderer/ui/FormField';
import { NumberField } from '@/renderer/ui/NumberField';
import { useHome } from '@/renderer/ui/PathLabel';
import { report, updatePane } from '@/renderer/state/store';
import { useExportJobs } from '@/renderer/operations/useExportJobs';
import { useWorkspace } from '@/renderer/workspace/context';
import { useResource } from '@/renderer/previews/useResource';
import { mediaDraft, mediaSession } from './drafts';
import { SourceStrip } from './SourceStrip';
import { Timecode } from './Timecode';
import './media.css';
import { isActiveJob } from '@/domain/operations/jobs';
import { errorMessage } from '@/domain/errors';
import { homeText } from '@/domain/files/path-label';

function detachMedia(item: HTMLMediaElement | null) {
  if (!item) return;
  item.pause();
  item.removeAttribute('src');
  item.load();
}

export default function MediaPlane({ pane, active }: { pane: Pane; active: boolean }) {
  const workspace = useWorkspace();
  const session = useMemo(() => mediaSession(pane.draftID), [pane.draftID]);
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot);
  const draft = snapshot.draft;
  const [source, setSource] = useState(0),
    [selected, setSelected] = useState(0),
    [position, setPosition] = useState(0);
  const [range, setRange] = useState({ start: 0, end: 1 });
  const [folder, setFolder] = useState(parentPath(pane.path)),
    [name, setName] = useState(baseName(pane.path).replace(/\.[^.]+$/, '') + ' edited');
  const [output, setOutput] = useState<'sequence' | 'segments' | 'frame'>('sequence');
  const separate = output === 'segments',
    frame = output === 'frame' && !!draft?.sources[source]?.info.video;
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const [jobs, setJobs] = useState<string[]>([]);
  const home = useHome();
  const extension = frame ? 'png' : transformExtension(draft?.plan.format ?? 'mp4');
  const player = useRef<HTMLMediaElement>(null),
    overlay = useRef<HTMLAudioElement>(null);
  const [playingSequence, setPlayingSequence] = useState(false);
  const [playbackAttempt, setPlaybackAttempt] = useState(0),
    [playbackError, setPlaybackError] = useState(''),
    [playbackReady, setPlaybackReady] = useState(false),
    [playbackSlow, setPlaybackSlow] = useState(false),
    [playing, setPlaying] = useState(false);
  const sourceFile = draft?.sources[source];
  const granted = useResource(
    snapshot.unavailable ? undefined : sourceFile?.path,
    undefined,
    active,
    playbackAttempt,
  );
  const overlayFile =
    draft?.plan.audio.source === undefined ? undefined : draft.sources[draft.plan.audio.source];
  const overlayGrant = useResource(
    snapshot.unavailable ? undefined : overlayFile?.path,
    undefined,
    active && !!draft && ['mix', 'replace'].includes(draft.plan.audio.mode),
    playbackAttempt,
  );
  const segment = draft?.plan.segments[selected];
  const selectedRange = segment?.source === source ? segment : range;
  const tracking = useExportJobs(jobs);
  const outputJobs = tracking.jobs;
  const destinations = outputJobs.flatMap((job) =>
    job.completed.flatMap((item) => (item.destination ? [item.destination] : [])),
  );
  const runningExport = outputJobs.find((job) => isActiveJob(job));
  const exportFailure = outputJobs.find((job) => job.status === 'failed');
  const exportNotice =
    tracking.problem ??
    (!jobs.length
      ? ''
      : exportFailure
        ? `Export failed${exportFailure.errors[0]?.message ? ` · ${exportFailure.errors[0].message}` : ''}`
        : runningExport
          ? `${runningExport.status === 'queued' ? 'Waiting to export' : 'Exporting'} · ${runningExport.detail || `${runningExport.itemsDone.toLocaleString('en-US')} of ${plural(runningExport.itemsTotal, 'file')}`}`
          : outputJobs.some((job) => job.status === 'cancelled')
            ? `Export canceled · ${plural(destinations.length, 'file')} made`
            : outputJobs.length === jobs.length
              ? `Exported ${plural(destinations.length, 'file')}${destinations.length === 1 ? ' · ' + baseName(destinations[0]!) : ''}`
              : 'Preparing export…');
  const retryPlayback = () => {
    setPlaying(false);
    setPlaybackError('');
    setPlaybackReady(false);
    setPlaybackSlow(false);
    setPlaybackAttempt((value) => value + 1);
  };
  useEffect(() => {
    setPlaybackReady(false);
    setPlaybackSlow(false);
    setPlaybackError('');
    setPlaying(false);
  }, [granted.resource?.id]);
  useEffect(() => {
    if (!active || playbackReady || playbackError) return;
    const timer = setTimeout(() => setPlaybackSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [active, playbackReady, playbackError, playbackAttempt, granted.resource?.id]);
  useEffect(() => {
    if (!active) {
      player.current?.pause();
      overlay.current?.pause();
    }
  }, [active]);
  useEffect(() => {
    const media = player.current;
    return () => detachMedia(media);
  }, [granted.resource?.id]);
  useEffect(() => {
    const media = overlay.current;
    return () => detachMedia(media);
  }, [overlayGrant.resource?.id]);
  useEffect(() => {
    setName(baseName(pane.path).replace(/\.[^.]+$/, '') + ' edited');
  }, [pane.path]);
  const chooseSegment = (index: number) => {
    const segment = draft?.plan.segments[index];
    if (!segment) return;
    setSelected(index);
    if (frame && !draft?.sources[segment.source]?.info.video) setOutput('sequence');
    setSource(segment.source);
    setPosition(segment.start);
    if (player.current && source === segment.source) player.current.currentTime = segment.start;
  };
  const seek = (seconds: number) => {
    setPosition(seconds);
    if (player.current) player.current.currentTime = seconds;
  };
  const changeRange = (next: { start: number; end: number }) => {
    if (selected >= 0 && segment?.source === source)
      session.plan((plan) => ({
        ...plan,
        segments: plan.segments.map((segment, index) =>
          index === selected ? { ...segment, ...next } : segment,
        ),
      }));
    else setRange(next);
  };
  const chooseMedia = async (kind: 'audio' | 'video') => {
    setBusy(true);
    setMessage('');
    try {
      await session.choose(kind);
    } catch (error) {
      setMessage(String(errorMessage(error) || error));
    } finally {
      setBusy(false);
    }
  };
  const syncAudio = () => {
    if (!draft || !overlay.current || !player.current) return;
    const base = draft.plan.segments
      .slice(0, Math.max(selected, 0))
      .reduce((time, segment) => time + segment.end - segment.start, 0);
    const at = base + player.current.currentTime - selectedRange.start - draft.plan.audio.offset;
    const sound = overlay.current;
    if (at < 0 || (overlayFile && at >= overlayFile.info.duration)) {
      sound.pause();
      return;
    }
    if (Math.abs(sound.currentTime - at) > 0.2) sound.currentTime = at;
    sound.volume = Math.min(1, draft.plan.audio.gain);
    if (!player.current.paused && sound.paused) void sound.play().catch(() => {});
  };
  const exportMedia = async () => {
    if (!draft || busy || tracking.working) return;
    setBusy(true);
    setMessage('');
    try {
      await session.flush();
      const value = await window.viewer.media({
        kind: 'export',
        id: draft.id,
        revision: session.snapshot().draft!.revision,
        destination: folder,
        name: name + '.' + extension,
        separate,
        ...(frame
          ? {
              frame: {
                source,
                seconds: Math.min(position, sourceFile!.info.duration - 0.001),
                format: 'png' as const,
              },
            }
          : {}),
      });
      if (!value || !('jobs' in value)) throw new Error('The export could not be started.');
      setJobs(value.jobs);
    } catch (error) {
      setMessage(String(errorMessage(error) || error));
    } finally {
      setBusy(false);
    }
  };
  if (snapshot.loading) return <Loading label="Opening media draft…" />;
  if (!draft || snapshot.unavailable)
    return (
      <Failure
        icon="warning"
        title="Can't open this media draft"
        detail={snapshot.error}
        onRetry={() => void session.reload()}
      >
        <p>
          Your edits are saved. Apply Saved Edits to Current Files uses them with the files as they
          are now.
        </p>
        <button
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void window.viewer
              .media({ kind: 'recover', id: pane.draftID })
              .then((reply) => {
                const recovered = mediaDraft(reply);
                updatePane(pane.id, { draftID: recovered.id });
              })
              .catch(report)
              .finally(() => setBusy(false));
          }}
        >
          Apply Saved Edits to Current Files
        </button>
        <button
          onClick={() =>
            void workspace
              .openMedia(draft?.sources.map((source) => source.path) ?? [pane.path], pane.id, true)
              .catch(report)
          }
        >
          New Draft from Current Files
        </button>
      </Failure>
    );
  const plan = draft.plan,
    info = sourceFile!.info;
  const step = info.video ? 1 / info.fps : 1 / (info.sampleRate || 48000);
  const total = plan.segments.reduce((total, segment) => total + segment.end - segment.start, 0);
  const formats = sequenceFormats(plan, draft.sources);
  const separateProblem = separate && separateAudioProblem(plan, draft.sources);
  const numberedSuffix = separate ? ' ' + plan.segments.length : '';
  const mediaProps = {
    src: granted.resource?.url,
    // Viewer's own transport below plays it: a native one beside it would be a second
    controls: false,
    preload: 'metadata' as const,
    muted: ['mute', 'replace'].includes(plan.audio.mode),
    onLoadedData: () => {
      setPlaybackReady(true);
      setPlaybackSlow(false);
    },
    onCanPlay: () => {
      setPlaybackReady(true);
      setPlaybackSlow(false);
    },
    onError: () => {
      setPlaying(false);
      setPlaybackError("Viewer can't play this file. Try again, or export it as MP4 or M4A.");
    },
    onLoadedMetadata: () => {
      if (player.current) {
        if (position > 0) player.current.currentTime = Math.min(position, info.duration);
        if (playingSequence) void player.current.play().catch(report);
      }
    },
    onPlay: () => {
      setPlaying(true);
      if (player.current)
        player.current.volume =
          plan.audio.mode === 'mix' ? Math.min(1, plan.audio.originalGain) : 1;
      if (
        player.current &&
        (player.current.currentTime < selectedRange.start ||
          player.current.currentTime >= selectedRange.end)
      )
        player.current.currentTime = selectedRange.start;
      syncAudio();
    },
    onPause: () => {
      setPlaying(false);
      overlay.current?.pause();
    },
    onTimeUpdate: () => {
      const time = player.current?.currentTime || 0;
      setPosition(time);
      syncAudio();
      if (time >= selectedRange.end && player.current) {
        if (playingSequence && selected + 1 < plan.segments.length) {
          chooseSegment(selected + 1);
        } else {
          player.current.pause();
          setPlayingSequence(false);
        }
      }
    },
  };
  const togglePlayback = () => {
    const media = player.current;
    if (!media || !playbackReady || playbackError) return;
    if (!media.paused) media.pause();
    else
      void media
        .play()
        .catch((error) => setPlaybackError(String(error.message || "Playback couldn't start.")));
  };
  const setIn = () =>
    changeRange({ ...selectedRange, start: Math.min(position, selectedRange.end - step) });
  const setOut = () =>
    changeRange({ ...selectedRange, end: Math.max(position, selectedRange.start + step) });
  // an editor's keys, as a Mac's video editors have them: Space plays, I and O mark the range,
  // ← → step a frame, with ⇧ a second; a field, a slider or a button keeps its own keys
  const editorKeys = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      target.closest('input, textarea, select, [contenteditable="true"]')
    )
      return;
    const key = event.key.toLowerCase();
    if (key === ' ' && !target.closest('button')) togglePlayback();
    else if (key === 'i') setIn();
    else if (key === 'o') setOut();
    else if (key === 'arrowleft' || key === 'arrowright')
      seek(
        Math.min(
          info.duration,
          Math.max(0, position + (key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 1 : step)),
        ),
      );
    else return;
    event.preventDefault();
  };
  return (
    // a click anywhere in it gives it the keys, as a player has them
    <section
      className="media-editor"
      aria-label="Media editor"
      tabIndex={-1}
      onKeyDown={editorKeys}
    >
      <div className="preview-toolbar media-editor-toolbar">
        <ChoiceButton
          label="Source"
          value={String(source)}
          choices={draft.sources.map((source, index) => ({
            value: String(index),
            label: baseName(source.path),
          }))}
          onChoose={(value) => {
            const index = Number(value);
            if (frame && !draft.sources[index]!.info.video) setOutput('sequence');
            setSource(index);
            setSelected(-1);
            setRange({ start: 0, end: draft.sources[index]!.info.duration });
            setPosition(0);
          }}
        />
        <button disabled={busy} onClick={() => void chooseMedia('video')}>
          Add Media…
        </button>
        <button disabled={busy} onClick={() => void chooseMedia('audio')}>
          Add Audio…
        </button>
        <span className="toolbar-spacer" />
        <span className="muted">
          {snapshot.saving || snapshot.dirty ? 'Saving draft…' : 'Draft saved'}
        </span>
      </div>
      {/* its line is always there, so a notice that comes and goes never moves the editor */}
      <p
        className="media-editor-notice"
        role="status"
        data-empty={!(snapshot.error || message || exportNotice) || undefined}
      >
        {homeText(snapshot.error || message || exportNotice || '', home)}
        {snapshot.error && (
          <button onClick={() => void session.flush().catch(report)}>{tryAgainLabel}</button>
        )}
      </p>
      <div className="media-editor-body">
        <div className="media-editor-main">
          <div className="media-editor-player">
            {granted.error || playbackError ? (
              <Failure
                icon="warning"
                title="Can't play this file"
                detail={granted.error || playbackError}
                onRetry={retryPlayback}
              />
            ) : info.video ? (
              <video
                key={granted.resource?.id}
                ref={player as React.RefObject<HTMLVideoElement>}
                {...mediaProps}
              />
            ) : (
              <>
                <Icon name="audio" size={42} />
                <audio
                  key={granted.resource?.id}
                  ref={player as React.RefObject<HTMLAudioElement>}
                  {...mediaProps}
                />
              </>
            )}
            {/* over the picture, so the transport and the list below never move as it comes and goes */}
            {!playbackReady && !granted.error && !playbackError && (
              <p className="media-player-status" role="status">
                {playbackSlow ? 'Playback is taking longer than expected.' : 'Loading playback…'}
                {playbackSlow && <button onClick={retryPlayback}>{tryAgainLabel}</button>}
              </p>
            )}
            {overlayGrant.resource && (
              <audio
                key={overlayGrant.resource?.id}
                ref={overlay}
                src={overlayGrant.resource.url}
                preload="metadata"
                onError={() =>
                  setPlaybackError(
                    "Viewer can't play the added audio. Try again, or choose another audio file.",
                  )
                }
              />
            )}
          </div>
          <div className="media-playback-controls">
            <button
              disabled={!playbackReady || !!playbackError}
              onClick={togglePlayback}
              className="swap-label"
            >
              {/* both labels hold the button's width, so the slider never moves as it toggles */}
              <span aria-hidden={!playing} style={playing ? undefined : { visibility: 'hidden' }}>
                Pause
              </span>
              <span aria-hidden={playing} style={playing ? { visibility: 'hidden' } : undefined}>
                Play
              </span>
            </button>
            <input
              aria-label="Seek playback"
              type="range"
              min={0}
              max={info.duration}
              step={step}
              value={Math.min(position, info.duration)}
              disabled={!playbackReady}
              onChange={(event) => seek(Number(event.target.value))}
            />
            <span className="readout media-time">
              {mediaTime(position)} / {mediaTime(info.duration)}
            </span>
          </div>
          <SourceStrip draft={draft} source={source} active={active} onSeek={seek} />
          <div className="media-range-controls">
            <Timecode
              label="In"
              value={selectedRange.start}
              max={Math.max(0, selectedRange.end - step)}
              onChange={(start) => changeRange({ ...selectedRange, start })}
            />
            <button onClick={setIn}>Set In</button>
            <Timecode
              label="Out"
              value={selectedRange.end}
              min={selectedRange.start + step}
              max={info.duration}
              onChange={(end) => changeRange({ ...selectedRange, end })}
            />
            <button onClick={setOut}>Set Out</button>
            <button
              disabled={plan.segments.length >= 32}
              onClick={() => {
                session.plan((plan) => ({
                  ...plan,
                  cut: 'exact',
                  segments: [...plan.segments, { source, ...selectedRange }],
                }));
                setSelected(plan.segments.length);
              }}
            >
              Add Segment
            </button>
          </div>
          <div className="media-range-sliders">
            <input
              type="range"
              aria-label="Range start"
              min={0}
              max={info.duration}
              step={step}
              value={selectedRange.start}
              onChange={(event) =>
                changeRange({
                  ...selectedRange,
                  start: Math.min(Number(event.target.value), selectedRange.end - step),
                })
              }
            />
            <input
              type="range"
              aria-label="Range end"
              min={0}
              max={info.duration}
              step={step}
              value={selectedRange.end}
              onChange={(event) =>
                changeRange({
                  ...selectedRange,
                  end: Math.max(Number(event.target.value), selectedRange.start + step),
                })
              }
            />
          </div>
          <div className="media-sequence-heading">
            <strong>Sequence</strong>
            <span className="muted">
              {plural(plan.segments.length, 'segment')} · {mediaTime(total)}
            </span>
            <button
              onClick={() => {
                chooseSegment(0);
                setPlayingSequence(true);
                if (source === plan.segments[0]!.source) void player.current?.play().catch(report);
              }}
            >
              Play Sequence
            </button>
          </div>
          <div className="media-segments" role="list" aria-label="Export sequence">
            {plan.segments.map((segment, index) => (
              <div
                className={`media-segment ${index === selected ? 'is-selected' : ''}`}
                role="listitem"
                key={index}
              >
                <button className="media-segment-label" onClick={() => chooseSegment(index)}>
                  <strong>{baseName(draft.sources[segment.source]!.path)}</strong>
                  <span>
                    {mediaTime(segment.start)} → {mediaTime(segment.end)}
                  </span>
                </button>
                <IconButton
                  icon="up"
                  label={`Move segment ${index + 1} up`}
                  disabled={!index}
                  onClick={() => {
                    session.plan((plan) => {
                      const segments = [...plan.segments];
                      [segments[index - 1], segments[index]] = [
                        segments[index]!,
                        segments[index - 1]!,
                      ];
                      return { ...plan, segments };
                    });
                    setSelected(index - 1);
                  }}
                />
                <IconButton
                  icon="down"
                  label={`Move segment ${index + 1} down`}
                  disabled={index === plan.segments.length - 1}
                  onClick={() => {
                    session.plan((plan) => {
                      const segments = [...plan.segments];
                      [segments[index], segments[index + 1]] = [
                        segments[index + 1]!,
                        segments[index]!,
                      ];
                      return { ...plan, segments };
                    });
                    setSelected(index + 1);
                  }}
                />
                <IconButton
                  icon="close"
                  label={`Remove segment ${index + 1}`}
                  disabled={plan.segments.length === 1}
                  onClick={() => {
                    session.plan((plan) => ({
                      ...plan,
                      segments: plan.segments.filter((_, position) => position !== index),
                    }));
                    setSelected(0);
                  }}
                />
              </div>
            ))}
          </div>
        </div>
        <aside className="media-export-options" aria-label="Export options">
          <div className="dialog-form media-export-fields">
            <FormField label="Format">
              <ChoiceButton
                label="Export format"
                value={plan.format}
                choices={formats.map((value) => ({
                  value,
                  label: (
                    {
                      mp4: 'MP4 video',
                      mov: 'QuickTime video',
                      m4a: 'AAC audio',
                      wav: 'WAV audio',
                      flac: 'FLAC audio',
                    } as Record<string, string>
                  )[value]!,
                }))}
                onChoose={(format) => {
                  if (frame) setOutput('sequence');
                  session.plan((plan) => ({
                    ...plan,
                    format: format as MediaTransform['format'],
                    cut: 'exact',
                    audio: {
                      ...plan.audio,
                      mode:
                        ['m4a', 'wav', 'flac'].includes(format) && plan.audio.mode === 'mute'
                          ? 'keep'
                          : plan.audio.mode,
                    },
                  }));
                }}
              />
            </FormField>
            <FormField label="Quality">
              <ChoiceButton
                label="Export quality"
                value={plan.quality}
                choices={[
                  { value: 'small', label: 'Smaller file' },
                  { value: 'balanced', label: 'Balanced' },
                  { value: 'high', label: 'High quality' },
                ]}
                onChoose={(quality) =>
                  session.plan((plan) => ({
                    ...plan,
                    quality: quality as MediaTransform['quality'],
                  }))
                }
              />
            </FormField>
            <FormField label="Cut">
              <ChoiceButton
                label="Cut accuracy"
                value={plan.cut}
                choices={[
                  { value: 'exact', label: 'Exact' },
                  ...(canCutFast(plan, draft.sources)
                    ? [{ value: 'keyframe', label: 'Fast' }]
                    : []),
                ]}
                onChoose={(cut) =>
                  session.plan((plan) => ({ ...plan, cut: cut as MediaTransform['cut'] }))
                }
              />
            </FormField>
            {plan.cut === 'keyframe' && (
              <p className="muted">Fast cuts can start a few seconds early.</p>
            )}
            <FormField label="Audio">
              <ChoiceButton
                label="Audio treatment"
                value={plan.audio.mode}
                choices={[
                  { value: 'keep', label: 'Keep original' },
                  ...(['mp4', 'mov'].includes(plan.format)
                    ? [{ value: 'mute', label: 'Remove audio' }]
                    : []),
                  ...(plan.audio.source !== undefined
                    ? [
                        { value: 'replace', label: 'Replace audio' },
                        { value: 'mix', label: 'Mix with original' },
                      ]
                    : []),
                ]}
                onChoose={(mode) =>
                  session.plan((plan) => ({
                    ...plan,
                    cut: 'exact',
                    audio: { ...plan.audio, mode: mode as MediaTransform['audio']['mode'] },
                  }))
                }
              />
            </FormField>
            {['mix', 'replace'].includes(plan.audio.mode) && (
              <>
                <span className="muted">{overlayFile && baseName(overlayFile.path)}</span>
                <FormField label="Audio offset (seconds)">
                  <NumberField
                    aria-label="Audio offset (seconds)"
                    kind="decimal"
                    min={-86400}
                    max={86400}
                    step={0.1}
                    value={plan.audio.offset}
                    onCommit={(offset) =>
                      session.plan((plan) => ({ ...plan, audio: { ...plan.audio, offset } }))
                    }
                  />
                </FormField>
                <FormField label="Added audio gain">
                  <input
                    aria-label="Added audio gain"
                    type="range"
                    min={0}
                    max={1}
                    step="0.05"
                    value={plan.audio.gain}
                    onChange={(event) =>
                      session.plan((plan) => ({
                        ...plan,
                        audio: { ...plan.audio, gain: Number(event.target.value) },
                      }))
                    }
                  />
                </FormField>
                {plan.audio.mode === 'mix' && (
                  <FormField label="Original gain">
                    <input
                      aria-label="Original gain"
                      type="range"
                      min={0}
                      max={1}
                      step="0.05"
                      value={plan.audio.originalGain}
                      onChange={(event) => {
                        if (player.current) player.current.volume = Number(event.target.value);
                        session.plan((plan) => ({
                          ...plan,
                          audio: { ...plan.audio, originalGain: Number(event.target.value) },
                        }));
                      }}
                    />
                  </FormField>
                )}
              </>
            )}
            <label className="dialog-field-toggle">
              <input
                type="checkbox"
                checked={separate}
                onChange={(event) => setOutput(event.target.checked ? 'segments' : 'sequence')}
              />
              Export each segment
            </label>
            {info.video && (
              <label className="dialog-field-toggle">
                <input
                  type="checkbox"
                  checked={frame}
                  onChange={(event) => setOutput(event.target.checked ? 'frame' : 'sequence')}
                />
                Export current frame as PNG
              </label>
            )}
            <FileNameField
              value={name}
              extension={extension}
              onChange={setName}
              folder={folder}
              disabled={busy || tracking.working}
              numberedSuffix={separate ? ' 1' : ''}
              longestSuffix={numberedSuffix}
            />
            <DestinationField
              path={folder}
              onChange={setFolder}
              disabled={busy || tracking.working}
            />
            {separateProblem ? (
              <p role="alert" className="error">
                {separateProblem}
              </p>
            ) : (
              separate && (
                <p className="muted">
                  File names start with {name} 1.{extension}.
                </p>
              )
            )}
          </div>
          <div className="media-export-actions">
            <button
              className="primary"
              disabled={
                busy ||
                !!separateProblem ||
                snapshot.saving ||
                tracking.working ||
                !!fileNameError(name, extension, numberedSuffix) ||
                !folder.trim()
              }
              onClick={() => void exportMedia()}
            >
              {busy
                ? 'Preparing…'
                : frame
                  ? 'Export Frame'
                  : separate
                    ? 'Export Segments'
                    : 'Export Sequence'}
            </button>
            {outputJobs.flatMap((job) =>
              job.completed.flatMap((item) =>
                item.destination
                  ? [
                      <button
                        key={item.destination}
                        onClick={() =>
                          void workspace
                            .openPath(item.destination!, {
                              paneID: pane.id,
                              linked: true,
                              activate: true,
                            })
                            .catch(report)
                        }
                      >
                        Open {baseName(item.destination)}
                      </button>,
                    ]
                  : [],
              ),
            )}
            {outputJobs
              .filter(
                (job) => isActiveJob(job) || job.status === 'failed' || job.status === 'cancelled',
              )
              .map((job) => (
                <div className="media-export-progress" key={job.id}>
                  <span role="status">
                    {statusLabel(job.status)} ·{' '}
                    {job.detail
                      ? homeText(job.detail, home)
                      : `${job.itemsDone.toLocaleString('en-US')} of ${plural(job.itemsTotal, 'file')}`}
                  </span>
                  {isActiveJob(job) && (
                    <>
                      <progress max={1} value={job.progress} />
                      <button onClick={() => void window.viewer.cancelJob(job.id).catch(report)}>
                        Cancel Export
                      </button>
                    </>
                  )}
                  {job.errors.map((error, index) => (
                    <p className="error" key={index}>
                      {homeText(error.message, home)}
                    </p>
                  ))}
                </div>
              ))}
          </div>
        </aside>
      </div>
    </section>
  );
}
