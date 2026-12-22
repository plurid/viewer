import { useCallback, useEffect, useRef, useState } from 'react';
import type { Note } from '@/domain/previews/music/timeline';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { usePreviewState } from '@/renderer/previews/state';
import { playNotes } from './playback';

export function usePlayback(context: PreviewContext, notes: Note[], duration: number) {
  const [saved, save] = usePreviewState(context, 'media.position', 0);
  const [current, update] = useState<number>();
  const [error, failed] = useState(false);
  const session = useRef<AbortController | undefined>(undefined);
  const latest = useRef(0);
  const position = current ?? (Number.isFinite(saved) ? Math.min(duration, Math.max(0, saved)) : 0);

  const stop = useCallback(() => {
    session.current?.abort();
    session.current = undefined;
    update(undefined);
  }, []);

  const pause = useCallback(() => {
    if (!session.current) return;
    stop();
    save(latest.current);
  }, [stop, save]);

  const seek = useCallback(
    (at: number) => {
      stop();
      save(Math.max(0, Math.min(at, duration)));
    },
    [stop, save, duration],
  );

  useEffect(() => {
    if (context.evidence?.anchor.kind === 'media') seek(context.evidence.anchor.seconds);
  }, [context.evidence, seek]);
  useEffect(() => {
    if (!context.active || !context.interactive) pause();
  }, [context.active, context.interactive, pause]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) pause();
    };
    document.addEventListener('visibilitychange', hide);
    context.signal.addEventListener('abort', pause);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      context.signal.removeEventListener('abort', pause);
    };
  }, [context.signal, pause]);
  useEffect(
    () => () => {
      session.current?.abort();
    },
    [],
  );

  function play() {
    if (context.signal.aborted || session.current || !context.interactive || document.hidden)
      return;
    const request = new AbortController();
    session.current = request;
    latest.current = position >= duration ? 0 : position;
    failed(false);
    update(latest.current);
    void playNotes(notes, latest.current, duration, request.signal, (value) => {
      latest.current = value;
      update(value);
    }).then(
      () => {
        if (!request.signal.aborted) seek(duration);
      },
      () => {
        if (!request.signal.aborted) {
          pause();
          failed(true);
        }
      },
    );
  }
  return { position, playing: current !== undefined, play, pause, seek, error };
}
