# EVO sounds and voice

Two separate systems: short sound effects (attention + celebration) and
spoken text-to-speech (voice). Attention + celebration sounds are on by
default (owner request 2027-01-01 — disable in Settings → attention or
`cli.json`); voice stays opt-in. Both are TUI-local.

## Completion and attention sounds (already existed)

`attention.sound` enables attention sounds; `attention.volume` sets their
volume and `attention.sounds.<name>` overrides a file per event. Built-in
names: `default`, `question`, `permission`, `error`, `done`, `subagent_done`.
The notifications plugin plays `done` when a root session finishes and
`subagent_done` for child sessions (it stays quiet while a child is still
running), and the question/permission/error events have their own sounds.
Settings: `/settings` → Alerts → Sounds / Volume.

## Celebration sound and the `celebrate` tool (new)

- `attention.celebration` (default on) enables a separate celebration sound.
  It is independent of `attention.sound`, and uses the
  `celebration` sound name, so `attention.sounds.celebration` can point at a
  custom file.
- The agent gets a `celebrate` tool. It publishes the ephemeral TUI command
  `evo.celebrate` with the session's location; the TUI's hidden command calls
  `attention.celebrate()`, which checks the toggle and plays the sound.
- The tool is always registered; before publishing it reads the TUI's
  `cli.json` (`attention.celebration`) and returns `{ requested: false }` when
  the toggle is off. An unreadable or unparseable file means off. It never
  claims the sound played.
- Settings: `/settings` → Alerts → Celebration sounds.

## Text-to-speech voice (new)

`voice.enabled` (default off) speaks assistant replies; `voice.auto_speak`
(default on, but only effective while `voice.enabled` is on) speaks each
reply when its execution succeeds in the active session.
Markdown is reduced to plain spoken text and capped at 5,000 characters.

**Mode:** `voice.mode` picks *what* is read. `full` (default) reads the final
reply once it lands. `short` switches to a spoken summary: the agent calls
the `speak` tool with a one-to-three-sentence coda as the last step before
its final written reply, so the summary is read aloud while the long reply
is still being composed. The full written reply still appears in the
transcript; the spoken text never does. `/voice mode full|short` switches.
Short mode applies everywhere voice applies, including `/call`. In short
mode the auto-speak handler stands down and only the tool drives speech.

While speech plays, the session bar shows a 🔊 glyph on the speaking
session's tab (the tab's leading indicator slot, same place as the running
spinner / done ✓), so it is always visible which session a voice comes
from. The sidebar pet takes a matching speaking state (steady 🔊 emote,
soft chatter-bob, `speaking…` line). The glyph is driven by the audio
engine's own active-voice count:
when the last voice ends — naturally, via Escape, or replaced by the next
utterance — it clears. Only one utterance plays at a time (a new one
replaces the previous), so exactly one tab can carry it; an unattributed
utterance (`/voice test`) shows none. Each TUI process marks its own tabs,
so each TUI shows the glyph for its own sessions.

**Container formats:** the audio engine's buffer loader decodes WAV and MP3
directly; anything else it refuses (OGG, FLAC — e.g. a Voicebox `/audio`
endpoint or a custom `attention.sounds.<name>` file) is transparently
transcoded to 16-bit PCM WAV through ffmpeg when available, so every
provider and custom sound plays. With no ffmpeg on PATH the old behaviour
stands (refused formats stay silent); mp3/wav never need it.

Pressing **Escape** once while speech is playing (or still synthesizing)
stops it and cancels the pending synthesis so nothing starts afterwards; a
second Escape does its normal job (close dialog, interrupt session). A new
utterance always replaces the one playing instead of overlapping it. In the
voice picker, **Space** on a voice saves it, stays in the list, and previews
it instantly; **Enter** saves and closes.

Providers (`voice.provider`):

| Provider | Setting | Notes |
|---|---|---|
| `edge` | `voice.edge.voice`, `voice.edge.speed` | Microsoft Edge TTS, online and free. Default `en-US-AriaNeural`. Uses `@andresaya/edge-tts`. |
| `elevenlabs` | `voice.elevenlabs.api_key`, `voice.elevenlabs.voice_id`, `voice.elevenlabs.model` | API key falls back to `ELEVENLABS_API_KEY`. |
| `voicebox` | `voice.voicebox.url`, `voice.voicebox.profile` | Local Voicebox server (default `http://127.0.0.1:17493`). Posts `/speak`, polls `/generate/{id}/progress`, then reads `/audio/{id}`. |

`/voice` with no argument opens the Voice dialog: output on/off, provider
picker, the provider's real voice list, and a test line. The voice list calls
Edge TTS's voice catalog, ElevenLabs `GET /v1/voices` (API key required), or
Voicebox `GET /profiles` (server must be running), and shows each profile's
name, id and language/gender detail. Picking one writes it to
`voice.edge.voice`, `voice.elevenlabs.voice_id` or `voice.voicebox.profile`.

`/settings` → Voice → **Voice & test** opens the same dialog, and the voice
picker shows provider errors (missing ElevenLabs key, unreachable Voicebox)
instead of an empty list. **Test voice** speaks a sample and reports failure
through a toast.

`/voice` command:

```
/voice                         open voice settings
/voice on | off                enable or disable spoken replies
/voice auto | manual           speak replies automatically or only on request
/voice provider <name>         edge, elevenlabs or voicebox
/voice voice <name-or-id>      Edge voice name, ElevenLabs voice ID, or Voicebox profile
/voice key <api-key>           ElevenLabs key
/voice url <url>               Voicebox server URL
/voice speed <n>               Edge speed multiplier
/voice volume <0..1>           playback volume
/voice test [text]             speak a sample
```

Settings: `/settings` → Voice → Voice output / Speak replies / Voice provider /
Voice volume.

## Limits

- Voice and celebration settings live in `~/.config/evo/cli.json`, which
  the server also reads for the celebrate tool, subagent-model preference
  and harness auto-refine switches. Synthesis itself stays TUI-local.
- There is no agent-facing `speak` tool yet; the agent can trigger the
  celebration sound but not speech. Spoken replies are driven by the TUI.
- Voicebox must already be running (its server is part of the Voicebox app);
  EVO does not start it. ElevenLabs needs a key. Edge TTS needs network
  access to Microsoft's service.

## Verification

- `packages/tui/test/attention.test.ts`: celebration obeys its own toggle,
  independent of `attention.sound`.
- `packages/tui/test/prompt/voice.test.ts`: spoken-text cleanup and cap.
- `packages/tui/test/cli/tui/voice-command.test.tsx`: `/voice` writes provider,
  enabled, key, speed and volume.
- Live Edge TTS smoke in a PTY: `speak("Hello from EVO voice output.")`
  returned true (synthesized, loaded and played). ElevenLabs and Voicebox were
  not live-tested here (no key / Voicebox server stopped); both use documented
  HTTP APIs.
- The online providers retry once on rate limits: Edge synthesis retries on a
  429 handshake after 1.5 s, ElevenLabs retries a 429 or 5xx response after 1 s.
  A load or playback failure (not synthesis) throws instead of returning
  silently, so `/voice test` and the voice-dialog preview report it as a
  "Voice failed" toast rather than saying nothing at all.
