# Speech input

This page lists speech input's settings, local models, hosted providers, limits and permissions.

Speech is explicit dictation into an editable draft in Ask Viewer, a note, a chat or a tour stop's
caption, or a spoken request Viewer plans and runs, using local recognition or a selected hosted
provider. **Settings → Speech** owns setup, language and microphone choices. **Settings → Models**
separately owns the model used by Ask Viewer and chat.

## Settings

| Setting                               | Values                                                                                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Transcribe with**                   | **Local Whisper** (at first) or **Hosted provider**                                                                                                    |
| **Local speech model**                | **Download and Use**, **Import Weights…**, **Use Model**, **Cancel Download**                                                                          |
| **Hosted provider**                   | **Use provider**, **Add Speech Provider**, **Edit Provider**, **Remove Provider**                                                                      |
| API key                               | **Save Key**, **Clear Key**                                                                                                                            |
| **Connection and model**              | **Check connection and model**                                                                                                                         |
| **Audio access**                      | **Allow Recordings…** or **Revoke Audio Access**                                                                                                       |
| **Language**                          | **Detect language** (at first), or one of the languages below                                                                                          |
| **Microphone**                        | **System default** (at first), or a named input (listed once macOS grants microphone access); a missing one shows **Saved microphone · not connected** |
| **Test Microphone and Transcription** | Records a test whose transcript is not saved                                                                                                           |

Languages: English, Romanian, German, French, Spanish, Italian, Portuguese, Dutch, Polish,
Ukrainian, Russian, Chinese, Japanese, Korean, Arabic, Hindi, Turkish, Greek and Hungarian.

Hold the **Ask Viewer by Voice…** shortcut, **⌃⇧Space** at first, in the workspace to ask Viewer by
voice, and release it to transcribe. The microphone in the title bar, shown once **Settings → Space
→ Title bar icons → Microphone** is on, and **Ask Viewer by Voice…** start a recording that
**Finish** ends (**Finish and Transcribe** with a hosted provider), or the microphone chosen again.
**Settings → Shortcuts** changes the shortcut: reassigning **⌃⇧Space** to another command yields it
to that binding, and the dictate shortcut is ignored while a modal dialog is open. A missing
selected microphone never switches silently to another device, and capture failures report plain
guidance. [Ask Viewer by voice](models-and-agents.md#ask-viewer-by-voice) gives exactly what a
spoken request sends to a model and what it may run.

## Local recognition

Both the direct and Mac App Store macOS builds bundle whisper.cpp 1.9.5 (`libwhisper.dylib`) and the
Viewer inference helper (`viewer-speech-recognizer`). The Store build includes the microphone
entitlement (`com.apple.security.device.audio-input`), microphone usage description
(`NSMicrophoneUsageDescription`), sandbox-inheriting helper signing, container storage and
security-scoped model import; Store dictation is implemented and unit-tested, while signed
Store-build qualification is pending. Local speech runs on every macOS version Viewer supports and
requires a verified model. If a previously selected local model file is missing on disk, Settings
treats it as not installed, enables download and disables the test button. Missing or invalid
runtime resources report recognition unavailable. Browsing and typed commands remain available.
Windows and Linux remain unqualified and report
`"Local speech has not been bundled for this platform."`

| Model                       | Download bytes | In Settings                                                               |
| --------------------------- | -------------: | ------------------------------------------------------------------------- |
| Whisper Tiny                |     77,691,713 | Fastest and smallest; best for short English phrases                      |
| Whisper Base                |    147,951,465 | A small multilingual model for everyday dictation                         |
| Whisper Small · Recommended |    487,601,967 | More accurate multilingual dictation; more memory and a longer transcribe |

All three are multilingual, MIT-licensed GGML weights from a pinned upstream revision. **Download
and Use** and **Import Weights…** select a model only after its size and SHA-256 match. Scoped CLI
and agent setup proposals keep installation and selection separate; see
[CLI speech setup](cli.md#local-speech-model-weights). Neither agents nor CLI clients can open the
microphone or submit audio for recognition.

## Session and resource limits

- One recording or inference across Viewer windows at a time.
- 0.1 to 60 seconds of mono audio, resampled to 16 kHz PCM16: at most 1,920,000 bytes. Locally, a
  nearly silent recording returns no text without running inference.
- An AudioWorklet captures audio. The microphone stops before inference begins.
- Local inference uses a separate CPU process, four threads, with a 120-second timeout and 256 KiB
  of output. The process releases model memory when it exits. There is no continuously running
  recognition worker.
- Canceling or closing the owner stops its work. Losing capture focus stops recording. Late canceled
  results cannot replace a draft. Other windows cannot finish or cancel the session.
- Setup retains at most eight model downloads and runs at most four setup tasks. Downloads have a
  20-minute limit, pinned byte sizes and SHA-256 verification, and fetch over HTTPS from
  `huggingface.co`, `cdn-lfs.huggingface.co` and `*.hf.co` only, through at most five redirects
  among them. Unfinished downloads stay on disk and cannot be used. In **Settings → Speech →
  Unfinished downloads**, choose **Move to Trash…** and check the exact file in the system dialog.
  Viewer keeps installed models and the original files you imported. If the file is missing or
  changed, **Forget Record** frees a slot and leaves the disk contents alone.

## Subtitles from a recording

**Make Subtitles** (`preview.media-subtitles`) is a person's command in an audio or video plane of
its own, on macOS. The selected local model reads the recording in the language of **Settings →
Speech**; a hosted provider is never used.

| Limit          | Value                                                                          |
| -------------- | ------------------------------------------------------------------------------ |
| Recording      | Its first sound track, up to 6 hours; a longer one is read to that point       |
| At a time      | One recording in the whole app                                                 |
| Lines          | 20,000, each up to 84 characters; a longer phrase is cut at a sentence or word |
| Saved formats  | SubRip (`.srt`), WebVTT (`.vtt`) and lyrics (`.lrc`)                           |
| Kept on disk   | Nothing until **Save…**                                                        |
| Not told apart | Who is speaking                                                                |

The suggested name is the recording's own, such as `Interview.srt`, or `Interview.transcript.srt`
when that file exists. Times come from the recognizer; a line cut in two shares its time by the
length of each part.

## Subtitle and lyric editing

**Edit Subtitles** or **Edit Lyrics** (`preview.media-edit-subtitles`) is a person's command in the
plane of a recording with an SRT, WebVTT or LRC file beside it. It opens the file chosen in
**Subtitles** in the same editor. Speakers are named by hand: Viewer does not recognize voices.

| Format | Speaker                                            | Not kept                                                                                     |
| ------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| SRT    | `Name:` before the first line of each turn         | Styling and positions                                                                        |
| WebVTT | `<v Name>` on every line, and read back from there | Styling, positions, notes and regions                                                        |
| LRC    | `Name:` before the first line of each turn         | Times of single words. Title, artist and other tags stay; `offset` is counted into the times |

A line with several times in an LRC file opens as one line for each. An empty time is written where
a line ends before the next begins. LRC keeps hundredths of a second, SRT and WebVTT thousandths.
The panel says so when a file has something saving would lose.

## Hosted adapters

Up to eight providers can be saved independently of reasoning models. The named presets use fixed
API origins; **Compatible endpoint** accepts HTTPS, or HTTP on `localhost`, `127.0.0.1` or `[::1]`.
An endpoint cannot hold a user name, password, query or fragment. Redirects are rejected.

| Provider            | API base URL                  | Default model               | Request                                                                               |
| ------------------- | ----------------------------- | --------------------------- | ------------------------------------------------------------------------------------- |
| Meta                | `https://api.meta.ai/v1`      | `muse-voice-transcribe-1.0` | `/asr/transcribe`; JSON `request` part and WAV `audio` part                           |
| OpenAI              | `https://api.openai.com/v1`   | `gpt-4o-mini-transcribe`    | `/audio/transcriptions`; multipart file, model and JSON response format               |
| Deepgram            | `https://api.deepgram.com/v1` | `nova-3`                    | `/listen`; WAV body, with `model`, `smart_format` and `language` or `detect_language` |
| Compatible endpoint | Your HTTPS or loopback base   | Your model ID               | OpenAI Audio Transcriptions protocol                                                  |

Hosted requests contain a fixed-name mono PCM16 WAV recording, the selected model and the language
when one is chosen. They do not attach filenames, file contents, workspace context or vocabulary
hints. Meta's language bias covers English, German, French, Spanish, Italian, Portuguese, Dutch,
Polish, Chinese (as Mandarin Chinese), Japanese, Korean, Arabic, Hindi and Turkish; Romanian,
Ukrainian, Russian, Greek and Hungarian are refused before upload. Other providers' language
availability depends on the model.

Each request has a 120-second deadline. Responses are bounded to 256 KiB and 48,000 transcript
characters. There are no automatic retries, fallbacks or background uploads. Authentication and
server errors omit response bodies and credentials. Canceling, revoking consent, clearing a key or
editing a provider invalidates its active sessions and rejects late results.

**Check connection and model** uses only explicit GET requests. Meta and OpenAI-compatible adapters
request `/models` with the saved key. Deepgram checks `/auth/token`, then its public `/models`
catalog for recorded-audio support. An unlisted custom Deepgram model or an endpoint without
discovery remains unverified. A successful catalog check does not establish transcription support,
quality, quota or billing status and never grants audio access.

Checks have a 15-second deadline and a 2 MB response limit; a timeout records an inline
connection-error check result, while explicit cancellation aborts without storing one. Checks reject
redirects and omit provider error bodies. Checks are canceled on owner closure, key/model/endpoint
changes or revocation; late credential reads cannot trigger a request. Results last only for the
current session and clear on provider or key edits. Audio permission remains separate.

## Data and permissions

Only a trusted top-level Viewer or Settings window with an active person-started session can capture
audio. Once macOS grants microphone access, **Settings → Speech** may also enumerate connected
microphone names (preserving known names across redacted checks) while keeping capture denied until
you start a recording. Browser planes, document frames, camera requests and unsolicited media
requests remain denied. macOS microphone consent is still required.

Recordings and intermediate transcripts stay in memory in Viewer. Hosted recognition sends the
completed recording to the explicitly permitted endpoint. The speech service persists model
installation records, provider metadata, the selection, language and microphone identifier. It
retains no audio files. Provider-side retention is outside Viewer's local storage policy. Inserted
text follows its destination's normal persistence rules: notes autosave privately, chat retains its
draft, and Ask Viewer remains editable until submitted.

Speech credentials are encrypted in private storage, separate from chat keys and configuration
exports. Audio consent lives outside editable configuration and binds the provider ID, protocol,
endpoint and model. Changing the model or endpoint revokes it, revoking consent saves before any
credential change, and a new endpoint needs its own key. Microphone consent, chat data access,
configuration imports and agent grants cannot grant audio transmission. Keys are never returned in
speech status. Restart restores choices and consent without recording or uploading.

A spoken request runs at once only commands that change no file, and only on the folder and
selection captured when the recording began; every other step waits for the person's press. The
transcript reaches a model only as text, at the `names` level of **Settings → Models**; audio goes
only to the speech provider chosen here. Continuous listening, wake words, streamed partial
transcripts and translation are not implemented. There is no silent cloud fallback. Recognition can
mishear names and punctuation, so the panel shows the words it heard.

**Related:** [Dictate into Viewer](../guides/speech.md) · [Terminal CLI](cli.md) ·
[Agents](models-and-agents.md) · [Keyboard shortcuts](shortcuts.md) ·
[Platform status](platforms.md)
