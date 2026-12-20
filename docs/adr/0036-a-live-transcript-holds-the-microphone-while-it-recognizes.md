# A live transcript holds the microphone while it recognizes

Status: accepted for the trial behind `VIEWER_LIVE_INPUT=1`. Date: 2026-12-20.

## Context

Dictation is one recording of at most a minute. [Window-owned speech](0009-window-owned-speech.md)
gives it two rules that a transcript of a lecture cannot keep: the microphone is let go before the
recording is recognized, and the helper loads the model for one recording and exits. The window also
ends a dictation when it loses focus.

A live transcript listens for as long as a person lets it. Speech goes on while the sentence before
it is recognized, the person reads or types in another app meanwhile, and loading a model of several
hundred megabytes for every sentence would put the words minutes behind the speaker.

## Decision

A live transcript is a second kind of session in the same service (`desktop/speech/service.ts`),
with the dictation rules it can keep and three of its own.

What stays as it is:

- one capture at a time in the whole app: a live transcript refuses beside a recording, a recording
  refuses beside a live transcript, and a second window is told which window has it;
- the session is a person's, in a trusted top-level window, under an ID made for it. Another window
  can neither feed it nor stop it. An agent, a custom action and the `viewer` command have no way to
  start one, stop one or read what it heard;
- the session is reserved before the model, the microphone consent and the helper are asked for, so
  a cancel during the wait starts nothing late;
- no audio and no transcript enters the desktop's storage. The transcript lives in the window, and a
  person saves it as a file with **Save…**;
- a plane restored with its workspace waits for **Start**.

What is different for a live transcript:

1. **The microphone stays open while the session recognizes.** `allowsMicrophone` is true for the
   window of a session that is `listening`, and only then. **Stop** ends that at once: the session
   becomes `stopping`, the window's capture is refused from then on, and what was already heard is
   still recognized.
2. **It goes on when its window loses focus.** A dictation still ends there. The plane says
   **Listening** with the microphone's level for as long as it listens, beside the indicator macOS
   shows. Closing the plane or the window, a helper that exits and a full transcript each end the
   session.
3. **The helper stays for the session.** `viewer-speech-recognizer` gets a `session` mode: it loads
   the model once, says it is ready, then reads utterances as frames of a length and PCM on standard
   input and answers each with one line. An utterance is at most 30 seconds. It exits when its input
   closes. A recording still starts its own helper, which exits after it. The protocol changed, so
   the bundled folder is `viewer-speech-v2-darwin-<arch>`.

The desktop cuts the stream into utterances by level and keeps a bounded backlog
([Audio and video inputs](../research/media-inputs.md#what-exists)): at most 90 seconds of audio
wait, and what is skipped is written in the transcript as a gap with its times. A transcript ends by
itself at 6 hours, 20,000 entries or 2,000,000 characters.

Recognition is local. A hosted speech provider is not used for a live transcript.

## Consequences

- A person can leave a transcript listening behind other work. The plane's status and the macOS
  indicator are what say so; there is no badge in the title bar yet.
- Memory holds one loaded model for the length of the session, in place of loading it per recording.
- `tests/live-transcript-session.test.ts` holds the service to the rules above, with
  `tests/speech-recognizer-session.test.ts` for the helper's protocol and
  `tests/live-transcript-plane.test.tsx` for the window.
- The trial stays behind `VIEWER_LIVE_INPUT=1` until it has been run with a person's voice through a
  microphone: the thresholds of the segmenter are first choices and no qualification case has
  passed.

## Alternatives considered

- **Ending the session when the window loses focus, as dictation does.** A person taking notes in
  another app is the case the plane is for.
- **A recording per sentence through the existing helper.** The model loads each time: seconds per
  sentence for a small model, and the transcript falls behind from the first minute.
- **Recognizing in the window.** The model and the audio would sit in the renderer, outside the
  service that owns microphone authority and the verified runtime.
