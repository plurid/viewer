import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { SubtitleEditor } from '@/renderer/previews/media/SubtitleEditor';
import { Transcript } from '@/renderer/previews/media/Transcript';
import { useSubtitleDraft } from '@/renderer/previews/media/useSubtitleDraft';
import { editableFormat, editableSubtitles } from '@/domain/previews/data/subtitle-edits';
import type { SubtitleMaking } from '@/renderer/previews/media/useSubtitleDraft';
import { baseName, parentPath } from '@/domain/workspaces/planes';
import { PhotoCompanions } from '@/renderer/previews/images/PhotoCompanions';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  PreviewToolbar,
  usePreviewCommands,
  useSelectionReader,
} from '@/renderer/previews/controls';
import { headerItem } from '@/renderer/workspace/header-overflow';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { Failure } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { NativeOpenActions } from '@/renderer/ui/navigation/NativeOpenActions';
import { usePreviewState } from '@/renderer/previews/state';
import type { Resource } from '@/domain/contracts';
import { fileFamily } from '@/domain/files/entries';
import { editableMedia } from '@/domain/operations/transforms';
import { Loading } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import {
  useSubtitleSidecars,
  type SubtitleTrackSource,
  type VideoSubtitles,
} from '@/renderer/previews/useSubtitleSidecars';

export default function MediaPreview(context: PreviewContext) {
  const [requested, setRequested] = useState(false),
    [attempt, setAttempt] = useState(0);
  const [derived, setDerived] = useState<Resource>(),
    [error, setError] = useState('');
  const [audioAvailable, setAudioAvailable] = useState(false),
    [audioOnly, setAudioOnly] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const pending = useRef<string | undefined>(undefined);
  const fallback = useCallback((hasAudio = false) => {
    setAudioAvailable(hasAudio);
    setRequested(true);
  }, []);
  const { resource, services } = context;
  // found beside the original, so a compatibility copy shows them too
  const subtitles = useSubtitleSidecars(context);
  const making = useSubtitleDraft(context);
  const saved = making.draft?.file;
  const showSaved = useEffectEvent((file: string) => {
    if (parentPath(file) === resource.entry.parent) subtitles.added(baseName(file));
    // shown once: another choice made later stays
    making.draft?.shown();
  });
  useEffect(() => {
    if (saved) showSaved(saved);
  }, [saved]);
  useEffect(() => {
    if (!requested || cancelled) return;
    let live = true,
      owned: Resource | undefined;
    const requestID = crypto.randomUUID();
    pending.current = requestID;
    setError('');
    setDerived(undefined);
    void services
      .videoRendition(resource.id, requestID)
      .then((value) => {
        if (!live || pending.current !== requestID) {
          void services.release(value.id);
          return;
        }
        owned = value;
        setDerived(value);
      })
      .catch((value: Error) => {
        if (live && pending.current === requestID)
          setError(previewProblem(value, tr("Viewer couldn't convert this file for playback.")));
      });
    return () => {
      live = false;
      pending.current = undefined;
      void services.cancelDocument(resource.id, requestID);
      if (owned) void services.release(owned.id);
    };
  }, [requested, attempt, resource.id, services, cancelled]);
  const isAudio = fileFamily(resource.entry) === 'audio';
  const editMedia = editableMedia(resource.entry) ? context.editMedia : undefined;
  if (audioOnly)
    return (
      <MediaPlayer
        {...context}
        editMedia={editMedia}
        audioOnly
        subtitles={subtitles}
        making={making}
      />
    );
  if (requested && (!derived || cancelled)) {
    if (error || cancelled)
      return (
        <Failure
          icon={isAudio ? 'audio' : 'video'}
          title={
            cancelled
              ? isAudio
                ? tr('Audio conversion canceled')
                : tr('Video conversion canceled')
              : isAudio
                ? tr("Can't convert this audio to play here")
                : tr("Can't convert this video to play here")
          }
          detail={cancelled ? undefined : error}
          onRetry={() => {
            setError('');
            setDerived(undefined);
            setCancelled(false);
            setAttempt((value) => value + 1);
          }}
        >
          <NativeOpenActions path={resource.entry.path} />
          {audioAvailable && (
            <button onClick={() => setAudioOnly(true)}>{tr('Play Audio Only')}</button>
          )}
        </Failure>
      );
    return (
      <div className="media-converting">
        <Loading
          label={
            isAudio ? tr('Converting audio to play here…') : tr('Converting video to play here…')
          }
        />
        <button
          onClick={() => {
            if (pending.current) void services.cancelDocument(resource.id, pending.current);
            pending.current = undefined;
            setCancelled(true);
          }}
        >
          {tr('Cancel')}
        </button>
      </div>
    );
  }
  return (
    <MediaPlayer
      {...context}
      editMedia={editMedia}
      key={derived?.id ?? resource.id}
      resource={
        derived ? { ...derived, entry: { ...derived.entry, name: resource.entry.name } } : resource
      }
      onFallback={!derived && typeof services.videoRendition === 'function' ? fallback : undefined}
      compatible={!!derived}
      subtitles={subtitles}
      making={making}
    />
  );
}

/** A video selects its `default` track once, as it loads: a track added later is shown here. */
function SubtitleTrack({ source }: { source: SubtitleTrackSource }) {
  const ref = useRef<HTMLTrackElement>(null);
  useEffect(() => {
    const track = ref.current?.track;
    if (track) track.mode = 'showing';
  }, []);
  return (
    <track
      ref={ref}
      kind="subtitles"
      src={source.url}
      srcLang={source.language}
      label={source.name}
      default
    />
  );
}

function MediaPlayer(
  context: PreviewContext & {
    onFallback?(audioAvailable?: boolean): void;
    compatible?: boolean;
    audioOnly?: boolean;
    subtitles?: VideoSubtitles;
    making?: SubtitleMaking;
  },
) {
  const { resource, active } = context;
  const ref = useRef<HTMLMediaElement>(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [pictureUnavailable, setPictureUnavailable] = useState(!!context.audioOnly);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mark, setMark] = useState<number>();
  const subtitles = context.subtitles;
  const transcript = subtitles?.track?.transcript;
  const [showText, toggleText] = useState(false);
  const { making } = context;
  const maker = making?.draft;
  const draft = making?.open ? maker : undefined;
  const track = subtitles?.track;
  const editable = useMemo(
    () =>
      track && !track.truncated && editableFormat(track.format)
        ? { name: track.name, format: track.format, text: track.text }
        : undefined,
    [track],
  );
  const showing = !draft && showText && !!transcript?.length;
  useSelectionReader(() => {
    const media = ref.current;
    if (!media || !ready || !Number.isFinite(media.currentTime)) return;
    const time = media.currentTime;
    const seconds = Math.min(mark ?? time, time);
    const end = Math.max(mark ?? time, time);
    const captions: string[] = [];
    if (transcript) {
      for (const cue of transcript) {
        if (cue.start > end * 1000 || captions.length >= 120) break;
        if (cue.end > seconds * 1000)
          captions.push((cue.start / 1000).toFixed(2) + ' s · ' + cue.text.slice(0, 1000));
      }
    } else
      for (const track of Array.from(media.textTracks ?? [])) {
        if (track.mode === 'disabled' || !track.cues) continue;
        for (let i = 0; i < track.cues.length && captions.length < 120; i++) {
          const cue = track.cues[i]!;
          if (cue.startTime > end) break;
          if (cue.endTime >= seconds && 'text' in cue && typeof cue.text === 'string')
            captions.push(cue.startTime.toFixed(2) + ' s · ' + cue.text.slice(0, 1000));
        }
      }
    const label = mark === undefined ? tr('Playback position') : tr('Media range');
    return {
      name: label,
      text: [
        label +
          ' · ' +
          (mark === undefined
            ? tr('{start} seconds', { start: seconds.toFixed(3) })
            : tr('{start} to {end} seconds', { start: seconds.toFixed(3), end: end.toFixed(3) })),
        ...captions,
      ].join('\n'),
      anchor: { kind: 'media', seconds },
    };
  });
  const [position, setPosition] = usePreviewState(context, 'media.position', 0);
  const restored = useRef(false);
  const state = context.state;
  useEffect(() => {
    const media = ref.current;
    const save = () => {
      if (media && restored.current && Number.isFinite(media.currentTime))
        state?.set('media.position', media.currentTime);
    };
    window.addEventListener('pagehide', save);
    window.addEventListener('viewer-preview-flush', save);
    return () => {
      save();
      window.removeEventListener('pagehide', save);
      window.removeEventListener('viewer-preview-flush', save);
    };
  }, [state, resource.id, error, attempt, pictureUnavailable]);
  useEffect(() => {
    if (ready && context.evidence?.anchor.kind === 'media' && ref.current)
      ref.current.currentTime = context.evidence.anchor.seconds;
  }, [ready, context.evidence]);
  const audio = fileFamily(resource.entry) === 'audio' || !!context.audioOnly;
  const onFallback = context.onFallback;
  const markReady = useCallback(() => {
    const media = ref.current;
    if (!audio && media instanceof HTMLVideoElement && media.videoWidth === 0) {
      if (onFallback) {
        onFallback(true);
        return;
      }
      restored.current = false;
      setPictureUnavailable(true);
      setReady(false);
      return;
    }
    setReady(true);
    setSlow(false);
  }, [audio, onFallback]);
  const markFailed = useCallback(() => {
    if (onFallback) onFallback();
    else setError(tr("Viewer can't play this format. Open it in another app."));
  }, [onFallback]);
  useEffect(() => {
    if (ready || error || !active) return;
    // A player loads as soon as React makes it, before it is on the page, and React drops an event
    // that comes in between: a refused file would show a dead player. So its own state is read
    // until it is ready or slow, then ordinary media events are left in charge.
    const synchronize = () => {
      if (ref.current?.error) markFailed();
      else if ((ref.current?.readyState ?? 0) >= 2) markReady();
    };
    synchronize();
    const poll = setInterval(synchronize, 200);
    const timer = setTimeout(() => {
      synchronize();
      clearInterval(poll);
      setSlow(true);
      if (!audio) onFallback?.();
    }, 8000);
    return () => {
      clearTimeout(timer);
      clearInterval(poll);
    };
  }, [
    ready,
    error,
    active,
    attempt,
    pictureUnavailable,
    resource.id,
    markReady,
    markFailed,
    audio,
    onFallback,
  ]);
  useEffect(() => {
    if (!active) ref.current?.pause();
  }, [active]);
  useEffect(() => {
    const media = ref.current;
    return () => {
      if (media) {
        media.pause();
        media.removeAttribute('src');
        media.load();
      }
    };
  }, [error, attempt, resource.id, pictureUnavailable]);
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'media-playback',
          label: () => (playing ? tr('Pause') : tr('Play')),
          aliases: ['pl'],
          primary: true,
          available: ready && !error,
          run: async () => {
            const media = ref.current;
            if (media) {
              if (media.paused) await media.play();
              else media.pause();
            }
          },
        },
        {
          id: 'media-mark-start',
          label: () => (mark === undefined ? tr('Mark Range Start') : tr('Clear Range Start')),
          available: ready && !error,
          aliases: ['select time range', 'mark video', 'mark audio'],
          run: () => {
            setMark(mark === undefined ? ref.current?.currentTime : undefined);
          },
        },
        {
          id: 'media-transcript',
          label: () => (showing ? tr('Hide Transcript') : tr('Show Transcript')),
          aliases: ['search captions', 'lyrics', 'search transcript'],
          available: !draft && !!transcript?.length,
          run: () => toggleText(!showing),
        },
        {
          id: 'media-subtitles',
          label: 'Make Subtitles',
          aliases: ['transcribe', 'captions', 'speech to text', 'srt', 'vtt', 'write what is said'],
          humanOnly: true,
          available: !!maker && !draft && ready && !error,
          run: () => maker?.start(),
        },
        {
          id: 'media-edit-subtitles',
          label: () => (editable?.format === 'lrc' ? tr('Edit Lyrics') : tr('Edit Subtitles')),
          aliases: [
            'correct subtitles',
            'time lyrics',
            'shift subtitles',
            'subtitle timing',
            'lrc',
          ],
          humanOnly: true,
          available: !!maker && !draft && ready && !error && !!editable,
          run: () => {
            if (editable)
              maker?.edit(
                editable.name,
                editable.format,
                editableSubtitles(editable.text, editable.format),
              );
          },
        },
        {
          id: 'media-restart',
          label: 'Restart Playback',
          available: ready && !error,
          run: () => {
            if (ref.current) ref.current.currentTime = 0;
          },
        },
      ],
      [playing, ready, error, mark, transcript, showing, maker, draft, editable],
    ),
  );
  if (error)
    return (
      <Failure
        icon={audio ? 'audio' : 'video'}
        title={tr("Can't play this file")}
        detail={error}
        onRetry={() => {
          setError('');
          setReady(false);
          setSlow(false);
          setAttempt((value) => value + 1);
        }}
      >
        <NativeOpenActions path={resource.entry.path} />
      </Failure>
    );
  const props = {
    src: resource.url,
    controls: true,
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onLoadedData: markReady,
    onCanPlay: markReady,
    onLoadedMetadata: () => {
      const media = ref.current;
      if (media && !restored.current) {
        media.currentTime = Math.min(
          position,
          Number.isFinite(media.duration) ? media.duration : position,
        );
        restored.current = true;
      }
    },
    onTimeUpdate: () => {
      const seconds = ref.current?.currentTime;
      if (seconds !== undefined && Math.abs(seconds - position) >= 1) setPosition(seconds);
    },
    preload: 'metadata' as const,
    onError: markFailed,
  };
  const media =
    audio || pictureUnavailable ? (
      <div className="audio-viewer">
        <Icon name="audio" size={64} />
        <h2>{resource.entry.name}</h2>
        <audio ref={ref as React.RefObject<HTMLAudioElement>} {...props} />
      </div>
    ) : (
      <div className="video-viewer">
        <video ref={ref as React.RefObject<HTMLVideoElement>} {...props}>
          {subtitles?.track && <SubtitleTrack key={subtitles.track.url} source={subtitles.track} />}
        </video>
      </div>
    );
  return (
    <div className={showing || draft ? 'media-preview with-transcript' : 'media-preview'}>
      {(context.editMedia || context.compatible || !!subtitles?.files.length) && (
        <PreviewToolbar context={context}>
          {context.compatible && (
            <span className="muted" {...headerItem('compatibility', 9, 'detail')}>
              {audio ? tr('Playing a compatible copy') : tr('Playing a 720p copy')}
            </span>
          )}
          {!!subtitles?.files.length && (
            <ChoiceButton
              label={tr('Subtitles')}
              value={subtitles.chosen}
              choices={[
                { value: '', label: tr('Subtitles off') },
                ...subtitles.files.map((file) => ({ value: file.name, label: file.name })),
              ]}
              onChoose={subtitles.choose}
            />
          )}
          {!draft && !!transcript?.length && (
            <button
              {...headerItem('transcript', 4, ['media-transcript'])}
              aria-pressed={showing}
              onClick={() => toggleText(!showing)}
            >
              {tr('Transcript')}
            </button>
          )}
          {context.editMedia && (
            <button {...headerItem('edit-media', 5, ['edit-media'])} onClick={context.editMedia}>
              {tr('Edit Media…')}
            </button>
          )}
        </PreviewToolbar>
      )}
      {media}
      {making && draft && <SubtitleEditor making={{ ...making, draft }} media={ref} />}
      {!draft && !!transcript?.length && (showing || audio || pictureUnavailable) && (
        <Transcript
          key={subtitles?.track?.url}
          media={ref}
          cues={transcript}
          audio={audio || pictureUnavailable}
          open={showing}
          close={() => toggleText(false)}
        />
      )}
      <PhotoCompanions context={context} />
      {ready && pictureUnavailable && (
        <p className="inline-warning" role="status">
          {tr("Viewer can't show this video's picture. Its sound plays.")}
        </p>
      )}
      {subtitles?.problem && (
        <p className="inline-warning" role="status">
          {trMessage(subtitles.problem)}
        </p>
      )}
      {subtitles?.track?.truncated && (
        <p className="inline-warning" role="status">
          {tr('Showing the first {cues} subtitles of {name}.', {
            cues: subtitles.track.cues.toLocaleString(currentLanguage()),
            name: subtitles.track.name,
          })}
        </p>
      )}
      {/* over the player, so the player keeps its full height; the ways to open it elsewhere
          show only once loading is slow, never as a flash on every video */}
      {!ready && (
        <div className="media-loading" role="status">
          <span>{slow ? tr('Media is taking longer to load.') : tr('Loading media…')}</span>
          {slow && <NativeOpenActions path={resource.entry.path} />}
        </div>
      )}
    </div>
  );
}
