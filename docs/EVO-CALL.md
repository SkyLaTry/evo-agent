# EVO voice call (`/call`)

Hands-free voice input: the TUI listens on the microphone, and only acts when
it hears the wake word. Speech after the wake word is transcribed locally and
placed in the composer; if the user does not edit it within 3 seconds it is
auto-sent. A clickable `● CALL` badge above the composer stops the call.

## Behavior

- `/call` runs a status check first. If a wake word is set and everything
  (ffmpeg, whisper-cli, model, microphone) is detected ready, the call starts
  immediately. Otherwise the setup submenu opens: microphone picker, wake word
  entry, TTS on/off + voice change (reuses the `/voice` config), status check,
  persist toggle, and Start/Stop. `/call setup` always opens the submenu;
  `/call stop` (or `off`) ends a call.
- Wake-word detection is a rolling 2-second window transcribed by local
  whisper.cpp, matched on word boundaries (case/punctuation-insensitive).
  Detection is suspended while a session run is active and during
  recording/transcription/the 3-second auto-send window; it resumes as soon as
  the session goes idle.
- After the wake word a chime plays, speech is captured until 1.2 s of silence
  (max 20 s), transcribed, and dropped into the composer. Auto-send is
  cancelled by any edit to the text.
- One call at a time, owned by a single TUI-wide provider. Closing the TUI
  kills the capture process. Call state is never persisted: every restart
  starts disabled, except when the **Persist call** tick is set, which runs a
  readiness-checked start when the TUI opens (a call needs the live TUI, so
  there is no login unit).

## Local backend (no cloud)

- Capture: `ffmpeg` PCM pipe — PulseAudio on Linux, AVFoundation on macOS,
  DirectShow on Windows (`captureArgs` in `packages/tui/src/call/engine.ts`).
  dshow captures by exact device name — an empty microphone selection resolves
  to the first enumerated device (`resolveCaptureMicrophone`); pulse and
  avfoundation keep their native defaults.
- Transcription: `whisper-cli` with a language-aware model — `ggml-base.en.bin`
  for English, the multilingual `ggml-base.bin` under GER (an `.en`-only model
  cannot transcribe `-l de`) — default under `~/.cache/evo/whisper/`
  (configurable via `call.model`). The setup download fetches the language's
  model. Utterance and dictation buffers are VAD-trimmed before transcription:
  whisper hallucinates ("you", "thank you") over silence tails, and a buffer
  with no speech frame skips transcription entirely instead of delivering one.
- TTS replies use the existing `voice` config (Edge/ElevenLabs/Voicebox);
  the `/call` submenu toggles it and reuses the `/voice` picker.

## Setup & install (click-only)

- The status view lists each prerequisite with a clickable fix; nothing has to
  be typed. `packages/tui/src/call/deps.ts` detects the system: `/etc/os-release`
  + PATH probes pick the package manager (pacman/apt/dnf/zypper/apk/xbps on
  Linux, brew/port on macOS, scoop/winget/choco on Windows), and each missing
  piece (ffmpeg, whisper.cpp) resolves to that manager's exact command.
- Privileged commands (sudo pacman/apt/dnf/zypper/apk/xbps, MacPorts, admin
  Chocolatey) are handed to the user's terminal with the command pre-filled —
  EVO never runs elevated commands itself; if no terminal emulator is found
  the command is copied to the clipboard instead. User-level installs (brew,
  scoop, winget) and source builds run in-process with progress.
- Arch's whisper.cpp is AUR-only: an installed AUR helper (yay/paru) is used
  when present; without one, whisper.cpp falls back to a source build into
  `~/.local/bin` (needs git + cmake + a compiler; the check offers that route).
- Wake word and microphone rows are clickable straight from the status view,
  and **Start call** appears once every check is green (it closes the modal).

## Limits, honestly

- whisper.cpp is batch transcription, not a streaming keyword spotter, so
  wake-word latency is up to one 2-second window plus transcription time.
  A dedicated keyword-spotting model (e.g. openWakeWord) would be faster and
  lower-CPU; the engine is isolated so one can replace the window check.
- Utterance ends are gated by an energy-based VAD (RMS ≥ 400 on 200 ms frames,
  1.2 s trailing silence, 20 s cap) in `call/engine.ts`; a neural VAD is
  optional robustness, not a requirement — whisper.cpp does the recognition.
- No model or binary ships with EVO; first setup downloads the model and
  installs ffmpeg + whisper-cli through the detected package manager (or a
  source build), all click-only. The whole recognition path stays local.

## Verification

- `bun test test/call-engine.test.ts test/call-deps.test.ts` — wake-word
  matching, device-list parsing, capture argv per platform, readiness gates,
  WAV encoding, VAD; package-manager detection and install-plan commands.
- Typecheck `packages/tui` (Bun 1.4.4).
