import { Audio, type AudioErrorContext, type AudioPlayOptions, type AudioSound, type AudioVoice } from "@opentui/core"
import { readFile } from "node:fs/promises"

let audio: Audio | null | undefined
const sounds = new Map<string, Promise<AudioSound | null>>()

function getAudio() {
  if (audio !== undefined) return audio
  try {
    const next = Audio.create({ autoStart: false })
    next.on("error", (error: Error, context: AudioErrorContext) => {
      console.debug("tui audio error", { error, context })
    })
    audio = next
    return next
  } catch (error) {
    console.debug("failed to create tui audio", { error })
    audio = null
    return null
  }
}

export function loadSoundFile(file: string) {
  const current = getAudio()
  if (!current) return Promise.resolve(null)
  const cached = sounds.get(file)
  if (cached) return cached
  const task = readFile(file)
    .then((bytes) => loadWithFallback(bytes))
    .catch((error) => {
      console.debug("failed to load tui sound", { file, error })
      return null
    })
  sounds.set(file, task)
  return task
}

export async function loadSoundBytes(bytes: Uint8Array): Promise<number | null> {
  return loadWithFallback(bytes)
}

/**
 * The engine's buffer loader decodes wav and mp3; anything else it refuses
 * (ogg, flac, odd containers — e.g. a Voicebox /audio endpoint or a custom
 * attention sound) is transcoded to 16-bit PCM wav through ffmpeg, best
 * effort: a missing or failing ffmpeg keeps the old behaviour (no sound)
 * instead of throwing. The engine's own refusal error event stays contained
 * by the engine's error handler.
 */
async function loadWithFallback(bytes: Uint8Array): Promise<AudioSound | null> {
  const current = getAudio()
  if (!current) return null
  const sound = current.loadSound(bytes)
  if (sound) return sound
  const converted = await transcodeToWav(bytes)
  if (!converted) return null
  return current.loadSound(converted)
}

let ffmpegAvailable = true

async function transcodeToWav(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!ffmpegAvailable) return null
  try {
    const proc = Bun.spawn(
      ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vn", "-f", "wav", "-acodec", "pcm_s16le", "pipe:1"],
      { stdout: "pipe", stderr: "pipe", stdin: "pipe" },
    )
    proc.stdin.write(bytes)
    proc.stdin.end()
    const out = new Uint8Array(await new Response(proc.stdout as never).arrayBuffer())
    const code = await proc.exited
    if (code === 0 && out.length > 44) return out
    return null
  } catch (error) {
    // A missing binary disables the fallback for the process lifetime; a failed
    // transcode (corrupt or unexpected bytes) does not — try again next time.
    if ((error as { code?: string }).code === "ENOENT") ffmpegAvailable = false
    return null
  }
}

export function play(sound: AudioSound, options?: AudioPlayOptions) {
  const current = getAudio()
  if (!current) return null
  if (!current.isStarted() && !current.start()) return null
  return current.play(sound, options)
}

export function stopVoice(voice: AudioVoice) {
  const current = getAudio()
  if (!current) return false
  return current.stopVoice(voice)
}

/** Voices the engine is mixing right now; 0 means nothing plays. The engine's own count, so playback end is observed, never estimated. */
export function voicesActive(): number {
  return getAudio()?.getStats()?.voicesActive ?? 0
}

export function dispose() {
  audio?.dispose()
  audio = undefined
  sounds.clear()
}
