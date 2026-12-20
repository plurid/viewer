# Audio and video inputs: capture, device control and live pipes

Proposals for opening live audio and video inputs as controllable planes in Viewer and piping them
into live transcription, translation, code scanning, visual OCR or file recording. None of these
features is in Viewer yet: [what exists](#what-exists) is two parts of the first step, with nothing
calling them. Current behavior is in the [speech reference](../reference/speech.md),
[media reference](../reference/media.md) and [models and agents](../reference/models-and-agents.md).

## Why

- Viewer already keeps folders, documents, notes, browsers and terminals side by side, and already
  bundles local speech recognition (`whisper.cpp`) and model providers. Yet live input stops at a
  60-second microphone clip for dictation, and cameras and system audio cannot be opened at all.
- Everyday tasks cross that gap constantly: following a lecture, call or video in another language
  with live translated text beside your notes; speaking across two languages with a rolling
  transcript; recording a quick voice memo or bench-camera clip straight into the open project
  folder; or pointing a webcam or iPhone camera at a part label, slide or QR code.
- Today people stitch those flows together across three or four separate apps, virtual audio kernel
  drivers and cloud tabs. Viewer can treat a live input as an explicit, permissioned plane whose
  stream feeds a clear chain of local or approved model stages and saves ordinary files in the
  folder when you want to keep them.

## Where Viewer stands

Existing owners establish strong boundaries to extend without creating parallel permission systems:

- [renderer/speech/capture.ts](../../packages/viewer-electron/app/src/renderer/speech/capture.ts)
  captures 0.1 to 60 seconds of 16 kHz mono PCM through an `AudioWorklet`, stops the microphone
  before inference begins, and refuses to switch silently when a chosen microphone is missing.
- [tools/speech-recognizer.cpp](../../packages/viewer-electron/app/tools/speech-recognizer.cpp)
  loads a verified GGML Whisper model (`whisper.cpp` 1.9.5, bundled in both direct and Store macOS
  builds), reads one utterance from standard input with `params.translate = false`, prints JSON and
  exits.
- [desktop/speech/media-policy.ts](../../packages/viewer-electron/app/src/desktop/speech/media-policy.ts)
  and `src/main.ts` grant Electron's `media` permission only for `audio` in the trusted top-level
  frame during an active person-started session. Browser planes, canvases, document frames and
  camera requests are unconditionally denied.
- [tools/bundle-trim.ts](../../packages/viewer-electron/app/tools/bundle-trim.ts) strips
  `NSCameraUsageDescription` and `NSAudioCaptureUsageDescription` from Electron's template
  `Info.plist`, and
  [tools/mas-configuration.ts](../../packages/viewer-electron/app/tools/mas-configuration.ts) plus
  `assets/entitlements.mac.plist` include `com.apple.security.device.audio-input` without camera
  entitlements, because Viewer makes no camera or system-audio requests today.
- `desktop/models/providers.ts` owns local loopback and hosted reasoning/vision requests under
  provider-bound keys and data-level consent (`names`, `excerpts`, `full-text`, `images`).

Keep three lifetimes separate: **dictation** remains the lightweight push-to-talk draft tool
([window-owned speech](../adr/0009-window-owned-speech.md)), **file transcription**
([format roadmap](formats.md#videoaudio-to-text)) processes existing media files as resumable jobs,
and a **live input session** owns an active device stream, its visible controls and its downstream
pipe while open.

## Control audio and video inputs

A **Live Input** plane (opened from **⌘K**, **File → New Live Input…** or a task preset such as
**Translate Live Audio…** or **Open Camera…**) makes the source, its level or frame and its active
destinations unmistakable at a glance.

### Input sources

| Source                      | What it captures                                                                         | macOS mechanism and boundary                                                                                                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Microphone**              | Built-in mic, headset, USB interface or Continuity Microphone                            | `getUserMedia` (`audioinput`) in the owning top-level frame, or native `AVAudioEngine` when paired with a local helper; never switches silently if the chosen device disconnects      |
| **App or system audio**     | One chosen app (such as a browser call or player), a browser plane or system output      | Native Swift helper using CoreAudio process taps (`CATapDescription`, macOS 14.2+ behind `#available`, needing `NSAudioCaptureUsageDescription`) or `ScreenCaptureKit` audio on 14.0+ |
| **Microphone + app audio**  | Two separate channels: **You** (mic) and **Other side** (chosen app or system output)    | Keeps channels separate into transcription so two-way calls and interviews label speakers cleanly without guessing diarization                                                        |
| **Camera or video capture** | Built-in camera, USB webcam, document camera, HDMI UVC capture card or Continuity Camera | `getUserMedia` (`videoinput`) or `AVCaptureSession`, gated by a new active-camera policy, `NSCameraUsageDescription` and `com.apple.security.device.camera`                           |

Excluding Viewer's own process audio (`excludesCurrentProcessAudio` in `ScreenCaptureKit` or tap
exclusion in CoreAudio) is mandatory whenever app or system audio is captured, so spoken
translations or previews inside Viewer never feed back into the recognizer.

### Device controls in the plane

Every live input plane exposes direct transport and hardware controls without hiding them in global
settings:

- **Device picker** with live connection state; unplugging a chosen mic or camera pauses the session
  and asks instead of switching to a laptop mic or room camera unannounced.
- **Level meter, peak warning and input gain trim** (`-12 dB` to `+12 dB`) for audio, plus **Mute**
  (**M**) and **Push-to-talk** vs **Continuous** listening modes.
- **Pause** (freezes the stream and stops sending chunks downstream) and **Stop** (closes the device
  handle and ends helper processes at once).
- **Camera framing controls:** resolution and frame-rate cap matched to the job (`1080p30` for clip
  recording, `2 to 5 fps` or manual trigger for QR/OCR scanning to save power), mirror toggle,
  freeze frame and a **Region of interest** rectangle (for example, cropping an HDMI capture feed to
  its slide or subtitle strip).
- **Audio output device** (`setSinkId` / CoreAudio output selection) when monitoring or spoken
  translation is turned on, so translated speech plays in headphones while an open microphone
  listens in the room.

**What stays out of Viewer:** installing a system-wide virtual microphone (`AudioServerPlugIn` in
`/Library/Audio/Plug-Ins/HAL`) or virtual camera (`CMIOExtension`). Both require system-level
installation outside a normal app bundle and conflict with the Mac App Store sandbox. If a person
already has a loopback audio device installed (such as BlackHole) and wants to feed Viewer's spoken
translation into another app, choosing that device in Viewer's **Audio output** picker covers the
need without shipping a driver.

## Pipe inputs into translators and tools

### One clear bar, typed stages underneath

People should not have to wire a node graph to translate a stream or scan a label. A live input
plane starts with a plain header bar:

`Source` (for example, **App Audio · Safari**) → `Pipe to` (**Translate to Romanian**, **Live
Captions**, **Record to Folder** or **Scan Codes**) → `Output` (**Linked Plane**, **Note**,
**Headphones**, **Save `.srt` / `.m4a`**).

Underneath, the desktop coordinates a short pipeline of **typed stream stages**, matching the
typed-connection model in [file workflows](actions.md#typed-results-and-connections) instead of
piping untrusted raw text through a shell:

| Stage kind          | Consumes            | Emits                      | Local option                                                         | Hosted option                                                      |
| ------------------- | ------------------- | -------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `audio-capture`     | Device or app tap   | `PCMChunk` (16 kHz / 48 k) | WebAudio worklet or native `viewer-av-capture`                       | None (capture is always local)                                     |
| `vad-segmenter`     | `PCMChunk`          | `SpeechUtterance` + bounds | Local energy/Silero VAD with 350 ms lookback and max-chunk split     | Provider server-side VAD when streaming                            |
| `speech-to-text`    | `SpeechUtterance`   | `TimedSegment` (source)    | Session-lived `viewer-speech-recognizer` (`whisper.cpp` warm)        | Streaming Deepgram, OpenAI, Meta or loopback speech endpoint       |
| `speech-to-english` | `SpeechUtterance`   | `TimedSegment` (English)   | Whisper single-pass translation (`params.translate = true`)          | Provider speech-translation route where supported                  |
| `text-translate`    | `TimedSegment`      | `TranslatedSegment`        | Local loopback model in **Settings → Models** (Ollama, MLX, llama)   | Permitted model in **Settings → Models** with rolling context      |
| `speech-synthesis`  | `TranslatedSegment` | `AudioOutput`              | macOS `AVSpeechSynthesizer` voices on a chosen output device         | Optional speech synthesis endpoint (separate voice consent)        |
| `video-sampler`     | `VideoFrame`        | Sampled `Frame` / crop     | Triggered on press, timer or local pixel-change threshold            | None                                                               |
| `frame-vision`      | Sampled `Frame`     | `DetectedCode` / `OCRText` | macOS `Vision` (`VNDetectBarcodesRequest`, `VNRecognizeTextRequest`) | Vision-capable model at the `images` consent level, on demand only |

### Pipe 1: Live speech translator and two-way interpreter

The flagship pipe turns live speech from a microphone, a playing video or an app call into readable
(and optionally spoken) translations in a linked plane:

1. Choose **Translate Live Audio…** (`translate-live-audio`) in **⌘K**.
2. Pick **Listen to** (**Microphone**, **App / System Audio** or **Both · Conversation**), **Spoken
   language** (specific language or **Detect**), **Translate into** (any target language) and
   **Engine**:
   - **Fully local:** warm `whisper.cpp` worker + either Whisper's built-in English translation
     (`params.translate = true`, zero extra model when the target is English) or a local loopback
     model in **Settings → Models** for any other target language. Nothing leaves the Mac.
   - **Hosted speech / model:** explicit per-provider badges showing where audio goes (**Settings →
     Speech**) and where recognized text goes (**Settings → Models**).
3. Press **Start**. Viewer opens a linked **Live Translation** plane beside your active folder,
   video, browser or note:
   - Each utterance appears first as a muted provisional line, then locks in as a confirmed pair:
     timestamp, speaker/channel badge (**Mic** vs **App**), original text and translated text.
   - A rolling context window of the last 6 to 10 confirmed segments (and an optional short
     **Glossary** field for names and technical terms) travels with each translation request so
     pronouns and domain terms stay consistent across sentences.
   - Selecting any passage copies it, inserts it into an open **Note**, or opens a timestamped quote
     chat.
4. Optional **Speak translations** reads confirmed target segments aloud through
   `AVSpeechSynthesizer` to a selected headphone output, ducking or queuing cleanly when sentences
   overlap.
5. When you press **Stop** (or during the session via **Save Transcript…**), save any combination of
   bilingual Markdown (`.md`), timed original and translated subtitles (`.srt` or `.vtt`) and the
   recorded `.m4a` or `.wav` audio into the folder through **File Operations** with Undo.

### Pipe 2: Live captions and lecture notes

Running the same chain without `text-translate` gives **Transcribe Live Audio…**: a rolling timed
transcript plane beside a browser plane, terminal or meeting app. Unlike one-shot 60-second
dictation, `viewer-speech-recognizer` stays warm for the duration of that one live session, reading
framed utterances over standard input so a 50-minute lecture never reloads 488 MB of Whisper Small
weights on every sentence, and exits immediately when the session stops.

### Pipe 3: Camera capture to folder and live QR scanner

- **Open Camera…** (`open-camera`) opens a camera plane linked to the active folder. **Take Photo**
  (**Space**) and **Record Clip** (**R**) write `Photo 001.jpg` (or `.png`) and `Clip 001.mp4`
  straight into that folder via **File Operations**, ready to inspect, lay out or attach to a
  fabrication or workshop note.
- **Scan Code from Camera…** pipes low-rate camera frames (`5 fps`) into the
  [barcode extractor](qr-codes.md#extract-codes-from-files-and-previews), highlights the detected
  quad live, freezes on the first valid read and stops the camera.

### Pipe 4: Camera and screen-region text translator (OCR first)

Pointing a camera or HDMI capture feed at printed manuals, labels or presentation slides should not
stream 30 fps video to a vision LLM:

1. Sample frames only on **Capture & Translate** press, or at `1 to 2 fps` when pixel changes
   settle.
2. Run local `Vision` OCR (`VNRecognizeTextRequest`) on the cropped region first.
3. Diff the recognized lines locally against the previous frame. When the text has not changed, make
   **zero** translation calls.
4. Pipe only new or changed text blocks into `text-translate` and overlay or list the translated
   text beside the frozen/live frame. Reserve full `images`-level multimodal model calls for an
   explicit **Ask Model About Frame** button.

### Optional local command stage (direct build, later)

Power users may want to pipe live `TimedSegment` JSON lines or 16 kHz PCM into their own local
script or binary (for example, `argos-translate` or a custom logger). If added after the built-in
pipes qualify, keep it in the direct build only, bind it to the exact first-run native fingerprint
approval in `desktop/actions/execution-confirmations.ts`, pass structured lines on standard input
with bounded output, and keep it unreachable by agents so Trash-only file safety cannot be bypassed.

## Backpressure, recovery and resource budgets

Live streams fail badly when a slow model queues minutes of stale work in memory. Enforce explicit
budgets in the desktop session owner:

- **Bounded audio ring buffer:** hold at most 90 seconds of unconfirmed PCM in memory. If local
  recognition falls behind real time (for example, Whisper Small on an older Intel Mac), coalesce
  queued chunks up to 25 seconds, show a plain **Recognition is behind live audio** indicator and
  suggest switching to Whisper Base/Tiny or pausing, never growing memory without bound.
- **Coalesced translation queue:** if `text-translate` is slower than speech segmentation, batch
  adjacent confirmed segments into one translation turn and drop superseded provisional previews.
- **Private crash-safe text checkpoints, never silent audio retention:** unless the person ticked
  **Record audio to folder**, raw PCM chunks are freed as soon as their segment finishes
  recognition. Confirmed transcript text can checkpoint privately like a Scratch buffer so an app
  reload does not lose an hour of notes.
- **Immediate teardown:** closing the live input plane asks whether to stop an active recording or
  keep a compact status pill in that window's title bar; closing the owning window, revoking
  permission or quitting Viewer stops every capture track, tap and helper process at once.

## Permissions, editions and agent boundaries

- **Visible live indicator:** any active microphone, app-audio or camera session shows a persistent
  source badge in the plane header and window title bar alongside macOS's own menu-bar indicator,
  with one-click **Stop**.
- **Never auto-start:** restoring a session, opening a `.viewer` workspace definition, running a
  watch rule or connecting an agent **never** opens a microphone, system-audio tap or camera. A
  saved live-input plane restores to its stopped **Start** state, matching command and server planes
  (`PRODUCT.md`).
- **Separate consents:**
  - macOS **Microphone** (`NSMicrophoneUsageDescription`), **System Audio**
    (`NSAudioCaptureUsageDescription`) and **Camera** (`NSCameraUsageDescription` +
    `com.apple.security.device.camera`) stay independent. Do not re-add `NSCameraUsageDescription`
    or `NSAudioCaptureUsageDescription` in `tools/bundle-trim.ts` and `forge.config.ts` until the
    corresponding feature ships in that build, so App Review never sees an unused privacy prompt.
  - Sending audio to a speech provider uses **Settings → Speech** endpoint-bound audio consent.
  - Sending recognized text (or an explicit frame snapshot) to a translation/vision model uses
    **Settings → Models** provider-bound data consent, disclosed together in the **Start** summary
    before the first byte leaves the Mac.
- **Agents and CLI:** neither connected agents nor `viewer` CLI commands can start, unmute, switch
  or read a live audio/video capture stream. Agents may only read saved transcript or media files in
  folders the person has granted.

## Questions to settle

- **Mac App Store sandbox and app/system audio:** check in a signed `mas-dev` build whether
  `CATapDescription` (macOS 14.2+) and `ScreenCaptureKit` audio work under the App Sandbox without
  an entitlement Apple restricts. Microphone and camera (`com.apple.security.device.camera`) are
  standard Store entitlements; if system-audio taps are refused in Store review, keep **App / System
  Audio** in the direct build and offer **Microphone** and **Camera** in both editions.
- **Streaming protocol coverage:** Deepgram and OpenAI offer low-latency WebSocket streaming, while
  Meta and generic OpenAI-compatible endpoints use chunked HTTP uploads. Start with VAD-segmented
  utterances (1.5 to 8 seconds) over the existing bounded HTTP adapters and warm local `whisper.cpp`
  worker, which works uniformly across every provider, then add WebSocket partials where qualified.
- **Whisper GPU / Metal option for live sessions:** one-shot dictation uses CPU/Accelerate in
  `speech-recognizer.cpp` to avoid per-utterance shader startup. In a long-lived live session, check
  measured latency, memory and battery draw of CPU/Accelerate vs Metal on Apple Silicon and Intel
  Macs before enabling GPU acceleration.

## Qualification cases

- **Local live translation (zero network):** microphone speech in Spanish, French and Romanian into
  English (`whisper.cpp` `translate = true`), and English speech into Romanian through a local
  loopback model, verifying zero outbound sockets, bounded memory over 30 minutes and immediate
  process exit on **Stop**.
- **App-audio translation without feedback:** a foreign-language video playing in a Viewer browser
  plane with **Speak translations** routed to headphones, verifying that Viewer's spoken output is
  excluded from the audio tap.
- **Device loss and overload:** unplugging a USB microphone and a USB webcam mid-session (must pause
  and warn without switching devices), throttling a mock translation endpoint (must coalesce
  segments without dropping confirmed source text or growing RAM), and closing the window
  mid-utterance.
- **Camera flows:** capturing photos and an MP4 clip into a folder with Undo, scanning a QR code
  from paper and stopping the camera on lock, and translating changing slide text via local Vision
  OCR diffing.

## What exists

Live captions from the microphone are built as a trial, off unless Viewer starts with
`VIEWER_LIVE_INPUT=1`. Recognition is local. Translation, app and system audio, cameras and hosted
providers are not built.

**In the window.** **Transcribe Live Audio…** opens a Live Transcript plane, one per workspace.
**Start** loads the model chosen in **Settings → Speech** and opens the microphone; the plane then
says **Listening** with the microphone's level, and writes each utterance with the time it began. A
stretch that was skipped is written as a line with its times. **Stop** lets go of the microphone at
once and still writes what was heard; **Continue** goes on after it. **Copy** takes the text;
**Save…** offers Markdown in the folder that was in front, and the plane's commands add SubRip and
WebVTT. **Clear…** asks first. The transcript is the window's: closing the plane ends the session,
and a plane restored with its workspace is empty and waits for **Start**. The commands are a
person's; agents and custom actions have none of them.

**On the desktop.** The rules for the microphone and the helper are in
[ADR 0036](../adr/0036-a-live-transcript-holds-the-microphone-while-it-recognizes.md).

- `viewer-speech-recognizer session` loads the model once and reads utterances as frames on standard
  input (`tools/speech-recognizer.cpp`, `desktop/speech/recognizer-session.ts`). An utterance is 0.1
  to 30 seconds; one that is quiet throughout is answered empty without asking the helper.
- `desktop/speech/live-transcript.ts` joins the segmenter, the backlog and the recognizer, one
  utterance at a time. It marks a line that goes on from an utterance cut at its longest length, and
  ends itself at 6 hours, 20,000 entries or 2,000,000 characters.
- The window sends audio in pieces of at most 2 seconds (`renderer/live-input/capture.ts`), and the
  service takes them only from the window that began the session, while it listens.
- `domain/live-input/transcript.ts` writes the transcript as text, Markdown, SubRip and WebVTT.

**Checked with a spoken recording (2026-12-20).** Recordings made by the macOS `say` voices were fed
at the pace of a microphone through the desktop side (segmenter, backlog, the bundled helper) with
Whisper Base on an Apple Silicon Mac:

- English, 30 seconds in five sentences: every sentence was written, each 0.2 to 0.9 seconds after
  it was said, and recognition never fell behind. The model loaded in 19 seconds the first time and
  in under a second after that.
- A sentence of 12 seconds without a pause was cut at 8 seconds, and Whisper Base lost the short
  word the second part began with ("replaced by half a file" was written as "replaced half a file").
- Romanian with Whisper Base is not usable: words are misheard in every sentence.
- With **Detect language**, the language is found again for each utterance: Whisper Base took a
  two-second greeting in Romanian for Italian. Setting the language in **Settings → Speech** avoids
  it. Keeping the language found at the start of a session would not have: the greeting was the
  first utterance.

The same recordings with Whisper Small (488 MB):

- English: every word of the five sentences was written apart from one ("was kept" for "is kept"),
  the word at the cut included, 1 to 2 seconds after each sentence was said, and recognition never
  fell behind.
- Romanian can be followed and is not right yet: each of the three sentences has a wrong word
  ("diminața", "fisierele", "recuperatorii când" for "recuperat oricând"). **Detect language** found
  Romanian in every utterance.

**Cuts read again (2026-12-20).** Six cuts in three recordings of long sentences without a pause
were handed to the recognizer in other ways, to see what keeps the word at a cut:

- As the segmenter cuts today, Whisper Base lost the first word after one of four English cuts and
  Whisper Small after none. One of two Romanian cuts fell inside a word ("astfel"), which neither
  part then had: the quietest frame of unbroken speech can be the closure of a consonant.
- A fifth of a second of quiet before the second part brought back the word Whisper Base had lost,
  and took the first sound off a word that had been right ("Scrie" became "Crie").
- Starting the second part a fifth of a second before the cut also brought the word back. It
  repeated a word at another cut and lost three words at a third.

Neither change is better than the cut as it is, so the segmenter was left alone. A cut placed by the
recognizer's own word times is the next thing to try, on a person's voice: a synthetic voice pauses
less than a person does, so these recordings cut more often and in worse places.

**Not checked yet.** A person's voice through a microphone, the window's capture and the listening
plane in the packaged app: a review capture has no microphone and no model, so it shows the plane
before it listens and without a model, and `tests/live-transcript-plane.test.tsx` holds the rest.
The tests use a stand-in for the helper, and the real helper with the untrained test model of
whisper.cpp, which hears nothing.

The two stages under it are in `src/domain/live-input/`:

- `segmenter.ts` is the `vad-segmenter` stage: it cuts a PCM stream into utterances by level. Speech
  starts when a 20 ms frame stands three times above the room's level and above a fixed floor, with
  350 ms kept from before it. It ends after 600 ms of quiet, once the utterance is 1.5 s long. An
  utterance still going at 8 s is cut at the quietest frame of its last 2 s, and one with under 120
  ms of speech is dropped as a click. The room's level follows a quieter frame at once and a louder
  one slowly, so a sound that never dips (a hum, a held note, music) becomes the room after a few
  seconds and speech has to stand above it. That is the limit of segmenting by level: speech over
  music needs a trained detector such as Silero.
- `backlog.ts` is the bounded queue between the segmenter and a recognizer. Utterances that wait are
  joined into one of at most 25 s, more than 10 s waiting counts as behind live audio, and past 90 s
  the oldest are skipped and reported as a gap for the transcript to show.

The frame, quiet, floor, ratio, click and behind values are first choices, checked on synthetic
signals only. Tune them on recordings before the first qualification case.

## Order and size

1. **Session-lived local Whisper + VAD live captions and microphone speech translator:** live
   captions [exist as a trial](#what-exists). Left: a run with real speech and the first
   qualification case, then the `translate` flag, the **Live Translation** plane and the
   `Settings → Models` text-translation pipe, two to three days (needs no new macOS privacy prompt
   beyond existing Microphone).
2. **App and system audio tap (`viewer-av-capture`):** three to four days (adds translating videos,
   lectures and calls playing on the Mac; re-enables `NSAudioCaptureUsageDescription` once wired).
3. **Camera input plane, folder photo/clip capture, live QR scan and OCR slide translator:** four to
   five days (updates `media-policy.ts`, `bundle-trim.ts`, `forge.config.ts` and Store entitlements
   for `com.apple.security.device.camera`).
4. **Two-channel conversation mode and optional `AVSpeechSynthesizer` headphone output:** two to
   three days.

**Related:** [Product priorities](roadmap.md) · [Further speech controls](speech.md) ·
[QR codes and barcodes](qr-codes.md) · [Format coverage](formats.md#videoaudio-to-text) ·
[File workflows](actions.md) · [Speech reference](../reference/speech.md)
