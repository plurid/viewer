import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { matchesShortcut, resolvedShortcut } from '@/domain/preferences/shortcuts';
import { activeWorkspace, getState, report, useViewer } from '@/renderer/state/store';
import type { SpokenRequest } from '@/renderer/command-line/SpokenRequest';
import { onWindowEvent } from '@/renderer/app/window-events';
import { lazyComponent, preloadWhenIdle } from '@/renderer/ui/lazy';

const LateRequest = lazyComponent(() =>
  import('@/renderer/command-line/SpokenRequest').then((module) => module.SpokenRequest),
);

/**
 * One request, whose code can still be on its way. It then starts as it was asked for, and only
 * after that hears what happened meanwhile: keys let go or another plane chosen end the recording
 * as they always do, never leave it listening.
 */
function ArrivingRequest(props: ComponentProps<typeof SpokenRequest>) {
  const { onRecording, onClose } = props;
  const loaded = LateRequest.useLoaded();
  const [started, setStarted] = useState(loaded);
  const [asked] = useState({ target: props.target, held: props.held });
  useEffect(() => {
    if (loaded) return setStarted(true);
    // a second choice ends this request, as it does once the microphone is being prepared
    onRecording(true);
    LateRequest.preload().catch((error: unknown) => {
      onClose();
      report(error);
    });
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [loaded, onRecording, onClose]);
  return loaded ? <LateRequest {...props} {...(started ? {} : asked)} /> : null;
}

/**
 * Ask Viewer by voice: hold the Dictate shortcut, speak and release; or choose the microphone or
 * the command, speak, then Finish, or choose the microphone again. One request at a time: a new one
 * replaces the last.
 */
export function SpeechControls({ onEdit }: { onEdit(text: string): void }) {
  const shortcut = useViewer((state) => resolvedShortcut(state.settings.settings, 'dictate'));
  const target = useViewer((state) => {
    const space = activeWorkspace(state);
    const pane = space.panes.find((pane) => pane.id === state.activePane);
    return JSON.stringify([space.id, state.activePane, pane?.path]);
  });
  const [request, setRequest] = useState<{ opening: number; held?: boolean }>();
  const holding = useRef<string | undefined>(undefined);
  const recording = useRef(false);
  const openings = useRef(0);
  useEffect(() => preloadWhenIdle([LateRequest]), []);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (!matchesShortcut(shortcut, event, getState().settings.settings) || event.isComposing)
        return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || holding.current) return;
      holding.current = event.code || event.key;
      setRequest({ opening: ++openings.current, held: true });
    };
    const up = (event: KeyboardEvent) => {
      if (!holding.current) return;
      if (
        (event.code || event.key) === holding.current ||
        ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)
      ) {
        holding.current = undefined;
        setRequest((value) => (value ? { ...value, held: false } : undefined));
      }
    };
    // the microphone or the command: a second choice while it listens finishes the recording
    const invoke = () =>
      setRequest((value) =>
        value && recording.current ? { ...value, held: false } : { opening: ++openings.current },
      );
    const blur = () => {
      holding.current = undefined;
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    const stopDictate = onWindowEvent('viewer:dictate', invoke);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      stopDictate();
      window.removeEventListener('blur', blur);
    };
  }, [shortcut]);
  const onRecording = useCallback((value: boolean) => {
    recording.current = value;
  }, []);
  const close = useCallback(() => {
    holding.current = undefined;
    recording.current = false;
    setRequest(undefined);
  }, []);
  return request ? (
    <ArrivingRequest
      key={request.opening}
      target={target}
      held={request.held}
      onRecording={onRecording}
      onEdit={(text) => {
        close();
        onEdit(text);
      }}
      onClose={close}
    />
  ) : null;
}
