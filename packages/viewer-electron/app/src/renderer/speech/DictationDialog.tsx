import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef } from 'react';
import { Dialog } from '@/renderer/ui/primitives';
import { useDictation } from './useDictation';
import './speech.css';

export function DictationDialog({
  onClose,
  onUse,
  destination,
  held,
  autoStart = true,
  useLabel = tr('Insert Text'),
  maxLength = 16000,
}: {
  onClose(): void;
  onUse(text: string): void;
  destination: string;
  /** A defined value means the invocation came from a held shortcut. */
  held?: boolean;
  autoStart?: boolean;
  useLabel?: string;
  maxLength?: number;
}) {
  const speech = useDictation();
  const initial = useRef(true);
  const transcript = useRef<HTMLTextAreaElement>(null);
  const { start, finish } = speech;
  useEffect(() => {
    if (autoStart) void start();
  }, [autoStart, start]);
  useEffect(() => {
    if (initial.current) {
      initial.current = false;
      return;
    }
    if (held === false) void finish();
  }, [held, finish]);
  useEffect(() => {
    if (speech.phase === 'review') transcript.current?.focus();
  }, [speech.phase]);
  const active = ['preparing', 'listening', 'transcribing'].includes(speech.phase);
  const close = () => {
    speech.cancel();
    onClose();
  };
  return (
    <Dialog
      title={tr('Dictate')}
      className="speech-dialog"
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="speech-content">
        <p className="speech-destination">{destination}</p>
        <p className="speech-status" role="status" aria-live="polite">
          {speech.phase === 'preparing'
            ? tr('Preparing the microphone…')
            : speech.phase === 'listening'
              ? tr('Listening…')
              : speech.phase === 'transcribing'
                ? speech.processing?.kind === 'hosted'
                  ? tr('Transcribing with {providerName}…', {
                      providerName: speech.processing.providerName,
                    })
                  : tr('Transcribing on this Mac…')
                : speech.phase === 'review'
                  ? speech.text
                    ? tr('Review your words before inserting.')
                    : tr('No speech detected. Move closer to the microphone and try again.')
                  : tr('Record up to one minute at a time.')}
        </p>
        {(speech.phase === 'listening' || speech.phase === 'transcribing') && (
          <div className="speech-level-row">
            <meter min="0" max="0.3" value={speech.level} aria-label={tr('Microphone level')} />
            <span className="readout" style={{ '--readout-width': '8ch' } as React.CSSProperties}>
              {Math.floor(speech.seconds)} / 60 s
            </span>
          </div>
        )}
        {speech.error && (
          <p className="error" role="alert">
            {trMessage(speech.error)}
          </p>
        )}
        {speech.phase === 'review' && (
          <label className="speech-transcript">
            {tr('Transcript')}
            <textarea
              ref={transcript}
              data-autofocus
              aria-label={tr('Transcript')}
              maxLength={maxLength}
              rows={6}
              value={speech.text}
              onChange={(event) => speech.setText(event.target.value)}
            />
          </label>
        )}
        <p className="muted">
          {speech.processing?.kind === 'hosted'
            ? speech.phase === 'review' || speech.phase === 'transcribing'
              ? tr(
                  'This recording was sent to {providerName} at {endpoint} using {model} for transcription.',
                  {
                    providerName: speech.processing.providerName,
                    endpoint: speech.processing.endpoint,
                    model: speech.processing.model,
                  },
                )
              : tr(
                  'Finishing or releasing the shortcut sends this recording to {providerName} at {endpoint} using {model}.',
                  {
                    providerName: speech.processing.providerName,
                    endpoint: speech.processing.endpoint,
                    model: speech.processing.model,
                  },
                )
            : speech.processing?.kind === 'local'
              ? tr('Transcribed on this Mac. The audio is never saved.')
              : tr('Settings → Speech sets where this recording is transcribed.')}
        </p>
        {speech.phase === 'failed' && (
          <button
            type="button"
            onClick={() => {
              close();
              void window.viewer.openSettings('settings.speech');
            }}
          >
            {tr('Open Speech Settings')}
          </button>
        )}
      </div>
      <footer>
        <button type="button" onClick={close}>
          {active ? tr('Cancel Recording') : tr('Cancel')}
        </button>
        {speech.phase === 'listening' ? (
          <button type="button" className="primary" onClick={() => void speech.finish()}>
            {speech.processing?.kind === 'hosted'
              ? tr('Finish and Transcribe')
              : tr('Finish Recording')}
          </button>
        ) : (
          !active && (
            <button type="button" onClick={() => void speech.start()}>
              {speech.phase === 'review' ? tr('Record Again') : tr('Start Recording')}
            </button>
          )
        )}
        {speech.phase === 'review' && (
          <button
            type="button"
            className="primary"
            disabled={!speech.text.trim() || speech.text.trim().length > maxLength}
            onClick={() => {
              onUse(speech.text.trim());
              close();
            }}
          >
            {useLabel}
          </button>
        )}
      </footer>
    </Dialog>
  );
}
