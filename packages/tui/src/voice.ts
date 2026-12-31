import { EdgeTTS } from "@andresaya/edge-tts"
import type { Config } from "./config"
import { loadSoundBytes, play, stopVoice, voicesActive } from "./audio"

/** Turn a model reply into something worth reading aloud. */
export function speechText(input: string) {
  return input
    .replace(/```[\s\S]*?```/g, " code block ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~]{1,3}/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 5_000)
}

export type VoiceOption = { id: string; name: string; detail?: string; language?: string; provider?: string }

/** The voices a provider offers, for a picker. Throws with a usable message when the provider is unreachable. */
export async function listVoices(
  voice: Config.Resolved["voice"],
  deps: {
    fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    edge?: () => Promise<VoiceOption[]>
  } = {},
): Promise<VoiceOption[]> {
  const request = deps.fetch ?? fetch
  if (voice.provider === "edge") {
    if (deps.edge) return deps.edge()
    const voices = await new EdgeTTS().getVoices()
    return voices.map((item) => ({
      id: item.ShortName,
      name: item.DisplayName || item.ShortName,
      detail: [item.LocaleName ?? item.Locale, item.Gender].filter(Boolean).join(" · ") || undefined,
      language: item.LocaleName ?? item.Locale,
      provider: "edge",
    }))
  }
  if (voice.provider === "elevenlabs") {
    const key = voice.elevenlabs.api_key || process.env.ELEVENLABS_API_KEY
    if (!key) throw new Error("Set an ElevenLabs key with /voice key <key> or ELEVENLABS_API_KEY")
    const response = await request("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": key } })
    if (!response.ok) throw new Error(`ElevenLabs ${response.status}: ${(await response.text()).slice(0, 200)}`)
    const body = (await response.json()) as {
      voices?: Array<{ voice_id: string; name: string; labels?: Record<string, string> }>
    }
    return (body.voices ?? []).map((item) => ({
      id: item.voice_id,
      name: item.name,
      detail: [item.labels?.language, item.labels?.accent, item.labels?.gender].filter(Boolean).join(" · ") || undefined,
      language: item.labels?.language,
      provider: "elevenlabs",
    }))
  }
  const base = voice.voicebox.url.replace(/\/+$/, "")
  const response = await request(`${base}/profiles`).catch((error) => {
    throw new Error(`Cannot reach Voicebox at ${base}: ${error instanceof Error ? error.message : String(error)}`)
  })
  if (!response.ok) throw new Error(`Voicebox ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const body = (await response.json()) as Array<{ id: string; name: string; language?: string; voice_type?: string }>
  return body.map((item) => ({
    id: item.id,
    name: item.name || item.id,
    detail: [item.language, item.voice_type].filter(Boolean).join(" · ") || undefined,
    language: item.language,
    provider: "voicebox",
  }))
}

type SpeakAudio = {
  loadSoundBytes(bytes: Uint8Array): Promise<number | null> | number | null
  play(sound: number, options?: { volume?: number }): number | null
  stopVoice(voice: number): boolean
}

let generation = 0
const inFlight = new Set<number>()
const voices = new Map<number, SpeakAudio>()

// Which session the TTS currently plays for, so the session bar can show a
// speaker glyph on that session's tab. Only one utterance plays at a time (a
// new one replaces the previous), so this is a single value, not a set.
let speakingSession: string | undefined
const speakingListeners = new Set<(sessionID: string | undefined) => void>()
let playbackWatch: ReturnType<typeof setInterval> | undefined

export function speakingSessionID() {
  return speakingSession
}

export function onSpeakingSessionChange(listener: (sessionID: string | undefined) => void) {
  speakingListeners.add(listener)
  return () => {
    speakingListeners.delete(listener)
  }
}

function setSpeakingSession(sessionID: string | undefined) {
  if (speakingSession === sessionID) return
  speakingSession = sessionID
  for (const listener of speakingListeners) listener(sessionID)
}

// The engine's active-voice count is the ground truth for "still playing": when
// it drops to zero — natural end, ESC stop or replacement — the glyph clears.
// One interval at a time; it stops itself, so an idle TUI carries no timer.
function watchPlayback() {
  if (playbackWatch) return
  playbackWatch = setInterval(() => {
    if (voicesActive() > 0) return
    clearInterval(playbackWatch)
    playbackWatch = undefined
    setSpeakingSession(undefined)
  }, 200)
}

/**
 * Stop any playing utterance and cancel in-flight synthesis, so nothing starts
 * playing afterwards. Returns true when something was actually stopped, which
 * lets callers (ESC) consume the key only then.
 */
export function stopSpeaking() {
  generation++
  const pending = inFlight.size > 0
  inFlight.clear()
  let stopped = pending
  for (const [voice, audio] of voices) {
    if (audio.stopVoice(voice)) stopped = true
  }
  voices.clear()
  setSpeakingSession(undefined)
  return stopped
}

export async function speak(
  text: string,
  config: Config.Resolved,
  deps: {
    synthesize?: (text: string, voice: Config.Resolved["voice"], active: () => boolean) => Promise<Uint8Array | null>
    audio?: SpeakAudio
    /** Attributes the utterance to a session, so the session bar can mark it while it plays. */
    sessionID?: string
  } = {},
) {
  const spoken = speechText(text)
  if (!spoken) return false
  // A new utterance replaces whatever is playing or still synthesizing.
  stopSpeaking()
  const gen = generation
  const active = () => gen === generation
  const audio = deps.audio ?? { loadSoundBytes, play, stopVoice }
  inFlight.add(gen)
  try {
    const bytes = await (deps.synthesize ?? synthesize)(spoken, config.voice, active)
    if (!bytes || !active()) return false
    const sound = await audio.loadSoundBytes(bytes)
    if (sound === null) throw new Error("Audio load failed for the synthesized speech")
    const voice = audio.play(sound, { volume: config.voice.volume })
    if (voice === null) throw new Error("Audio playback failed for the synthesized speech")
    voices.set(voice, audio)
    // Attribute the utterance and watch the engine's voice count for its end;
    // an unattributed utterance (a /voice test) simply clears any marker.
    setSpeakingSession(deps.sessionID)
    watchPlayback()
    return true
  } finally {
    inFlight.delete(gen)
  }
}

function synthesize(
  text: string,
  voice: Config.Resolved["voice"],
  active: () => boolean,
): Promise<Uint8Array | null> {
  if (voice.provider === "elevenlabs") return elevenlabs(text, voice)
  if (voice.provider === "voicebox") return voicebox(text, voice, active)
  return edge(text, voice)
}

async function edge(text: string, voice: Config.Resolved["voice"]) {
  const tts = new EdgeTTS()
  const options = { rate: Math.round((voice.edge.speed - 1) * 100) }
  try {
    const result = await tts.generate(text, voice.edge.voice, options)
    return new Uint8Array(result.audio)
  } catch (error) {
    // Edge rate-limits the handshake (429); a short pause and one retry
    // recovers most of it instead of failing the utterance outright.
    if ((error as { status?: number }).status !== 429) throw error
    await Bun.sleep(1500)
    const result = await tts.generate(text, voice.edge.voice, options)
    return new Uint8Array(result.audio)
  }
}

async function elevenlabs(text: string, voice: Config.Resolved["voice"]) {
  const key = voice.elevenlabs.api_key || process.env.ELEVENLABS_API_KEY
  if (!key) throw new Error("Set an ElevenLabs key with /voice key <key> or ELEVENLABS_API_KEY")
  const request = () =>
    fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice.elevenlabs.voice_id)}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ text, model_id: voice.elevenlabs.model }),
      },
    )
  const response = await request()
  if (response.status === 429 || response.status >= 500) {
    // Rate limit or server error: one retry after a pause usually recovers it.
    await Bun.sleep(1000)
    const retry = await request()
    if (!retry.ok) throw new Error(`ElevenLabs ${retry.status}: ${(await retry.text()).slice(0, 200)}`)
    return new Uint8Array(await retry.arrayBuffer())
  }
  if (!response.ok) throw new Error(`ElevenLabs ${response.status}: ${(await response.text()).slice(0, 200)}`)
  return new Uint8Array(await response.arrayBuffer())
}

async function voicebox(text: string, voice: Config.Resolved["voice"], active: () => boolean) {
  const base = voice.voicebox.url.replace(/\/+$/, "")
  const request = (path: string, init?: RequestInit) =>
    fetch(`${base}${path}`, init).catch((error) => {
      throw new Error(`Cannot reach Voicebox at ${base}: ${error instanceof Error ? error.message : String(error)}`)
    })
  const started = await request("/speak", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, ...(voice.voicebox.profile ? { profile: voice.voicebox.profile } : {}) }),
  })
  if (!started.ok) throw new Error(`Voicebox ${started.status}: ${(await started.text()).slice(0, 200)}`)
  const { id } = (await started.json()) as { id: string }
  // First use can spend minutes loading the model before synthesis starts.
  for (let attempt = 0; attempt < 1500; attempt++) {
    if (!active()) return null
    await Bun.sleep(400)
    const status = await request(`/generate/${encodeURIComponent(id)}/progress`)
    if (!status.ok) throw new Error(`Voicebox status ${status.status}`)
    const state = (await status.json()) as { status?: string; error?: string }
    if (state.status === "failed") throw new Error(state.error || "Voicebox generation failed")
    if (state.status !== "completed") continue
    const audio = await request(`/audio/${encodeURIComponent(id)}`)
    if (!audio.ok) throw new Error(`Voicebox audio ${audio.status}`)
    return new Uint8Array(await audio.arrayBuffer())
  }
  throw new Error("Voicebox generation timed out")
}
