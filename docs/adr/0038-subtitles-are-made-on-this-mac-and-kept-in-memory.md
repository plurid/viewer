# Subtitles are made on this Mac and kept in memory until they are saved

Status: accepted. Date: 2026-12-22.

## Context

Viewer shows a subtitle file that lies beside a recording. A recording without one could not be
searched or read. The bundled recognizer reads 30 seconds at a time, a recording may last hours, and
what it hears has mistakes that a person has to correct.

A recording often holds a private conversation.
[A live transcript](0036-a-live-transcript-holds-the-microphone-while-it-recognizes.md) already
keeps sound and words out of the desktop's storage.

## Decision

1. **Recognition is local.** The selected Whisper model reads the recording. A hosted speech
   provider is not used, whatever **Transcribe with** says.
2. **The sound is decoded a piece at a time**, by the bundled FFmpeg from an open file, and the next
   piece is decoded when the one before it is used. Nothing decoded is written to disk, and the
   length of a recording does not change how much memory it needs.
3. **A recording is cut in its quietest moments and loses nothing.** A live transcript drops what
   does not stand out from the room. A file can have music under its speech, which that rule would
   take for the room.
4. **The helper says when each phrase was said.** `viewer-speech-recognizer` gets a `timed` mode
   beside `session`. The protocol grew, so the bundled folder is `viewer-speech-v3-darwin-<arch>`.
5. **The lines live in the window** with their undo until the person saves a file. Closing the plane
   or the window and **Quit** ask about lines that are not saved, as they do for
   [a filled PDF](0037-a-filled-pdf-is-kept-in-memory-until-its-copy.md).
6. **One recording at a time in the whole app, for a person.** An agent, a custom action and the
   `viewer` command have no way to start one or read what it heard.
7. **A file beside the recording opens in the same editor**, as lines with a time, words and an
   optional speaker. What the lines cannot hold, such as styling, is named before saving, never
   dropped in silence.
8. **The recording never changes.** The subtitles are a file of their own, saved where the person
   chooses.

## Consequences

- A crash loses lines that were not saved. **Stop** keeps what was heard, and **Continue** goes on
  from there.
- Lines are corrected after the recording is heard, or after **Stop**: a new line while one is being
  typed would move it.
- Undo does not go back past the moment new lines arrived.
- Who is speaking is not told apart: a person types the names.

## Alternatives considered

- **The live transcript's cuts**, at most 8 seconds long. The recognizer pads each one to 30
  seconds, so a recording would take several times longer and lose the words around each cut.
- **Recovery files.** They would keep a private conversation on disk after the person had moved on.
