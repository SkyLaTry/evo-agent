import { homedir } from "node:os"
import { join } from "node:path"
import { rename, unlink } from "node:fs/promises"

/**
 * Local voice-call engine: ffmpeg captures 16 kHz mono PCM from the
 * microphone on every platform (PulseAudio on Linux, AVFoundation on macOS,
 * DirectShow on Windows), and whisper.cpp (`whisper-cli`) transcribes short
 * windows. Wake-word detection is a rolling-window transcription check —
 * no cloud, no always-on network, and the same two binaries everywhere.
 */

export const SAMPLE_RATE = 16_000
/** Seconds of PCM kept in the rolling wake-word window. */
export const WAKE_WINDOW_SECONDS = 2
/** Seconds of trailing silence that ends a spoken utterance. */
export const SILENCE_SECONDS = 1.2
/** Longest utterance captured after the wake word. */
export const MAX_UTTERANCE_SECONDS = 20
/** Composer dictation silence, YODIA-style: a long pause, not a 1.2 s cut-off. */
export const DICTATE_SILENCE_SECONDS = 8
/** Rolling transcription cadence, in seconds of new audio. */
export const DICTATE_ROLL_SECONDS = 3.5
/** Speech already spoken before a rolling transcription pass may commit. */
export const DICTATE_MIN_SPEECH_SECONDS = 0.45
/** RMS (0..32768) below which a 200 ms frame counts as silence. */
export const SPEECH_RMS_THRESHOLD = 400
/** How long a delivered transcript waits for edits before auto-sending. */
export const AUTO_SEND_MS = 3_000

export type Microphone = { id: string; name: string }

export function normalizeWakeword(input: string) {
  return input.trim().replace(/\s+/g, " ").toLowerCase()
}

function normalizeText(input: string) {
  return input
    .toLowerCase()
    .replace(/[-']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Word-boundary wake-word match against a transcript, case- and punctuation-insensitive. */
export function matchesWakeword(transcript: string, wakeword: string) {
  const word = normalizeText(wakeword)
  if (!word) return false
  const text = ` ${normalizeText(transcript)} `
  return text.includes(` ${word} `)
}

/** A delivered transcript auto-sends only while the composer still holds exactly it. */
export function shouldAutoSend(delivered: string, current: string) {
  return delivered.trim().length > 0 && current === delivered
}

export function rms(samples: Int16Array) {
  if (samples.length === 0) return 0
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.sqrt(sum / samples.length)
}

export function isSpeechFrame(samples: Int16Array) {
  return rms(samples) >= SPEECH_RMS_THRESHOLD
}

/**
 * Trim leading and trailing non-speech frames (±100 ms pad) so whisper never
 * hallucinates on silence — the classic "you"/"thank you" it invents over a
 * silent tail, which would otherwise land in the composer or auto-send after
 * a wake word. An audio buffer holding no speech frame at all trims to empty:
 * callers treat that as "nothing was said" and skip transcription.
 */
export function trimToSpeech(samples: Int16Array, frameSamples = 3200, padSamples = 1600): Int16Array {
  let first = -1
  let last = -1
  for (let start = 0; start + frameSamples <= samples.length; start += frameSamples) {
    if (isSpeechFrame(samples.subarray(start, start + frameSamples))) {
      if (first === -1) first = start
      last = start + frameSamples
    }
  }
  if (first === -1) return new Int16Array(0)
  const from = Math.max(0, first - padSamples)
  const to = Math.min(samples.length, last + padSamples)
  return samples.subarray(from, to)
}

/** Encode mono 16-bit PCM as a WAV byte array whisper-cli can read. */
export function pcmToWav(samples: Int16Array, sampleRate = SAMPLE_RATE) {
  const data = new Uint8Array(samples.length * 2)
  const view = new DataView(data.buffer)
  samples.forEach((sample, index) => view.setInt16(index * 2, sample, true))
  const header = new Uint8Array(44)
  const head = new DataView(header.buffer)
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) header[offset + i] = text.charCodeAt(i)
  }
  writeText(0, "RIFF")
  head.setUint32(4, 36 + data.length, true)
  writeText(8, "WAVE")
  writeText(12, "fmt ")
  head.setUint32(16, 16, true)
  head.setUint16(20, 1, true)
  head.setUint16(22, 1, true)
  head.setUint32(24, sampleRate, true)
  head.setUint32(28, sampleRate * 2, true)
  head.setUint16(32, 2, true)
  head.setUint16(34, 16, true)
  writeText(36, "data")
  head.setUint32(40, data.length, true)
  const out = new Uint8Array(44 + data.length)
  out.set(header)
  out.set(data, 44)
  return out
}

/** Parse `pactl list short sources` output, dropping monitor (output) sources. */
export function parsePulseSources(output: string): Microphone[] {
  return output
    .split("\n")
    .flatMap((line) => {
      const parts = line.trim().split(/\t+|\s{2,}/)
      if (parts.length < 2 || parts[0] === "") return []
      const id = parts[0]!
      const name = parts[1]!
      if (name.endsWith(".monitor")) return []
      return [{ id, name }]
    })
}

/** Parse ffmpeg AVFoundation device listing (`N: Name (audio)` lines). */
export function parseAvfoundationDevices(output: string): Microphone[] {
  return output
    .split("\n")
    .flatMap((line) => {
      const match = /(\d+):\s*(.+?)\s*\(audio\)/.exec(line)
      return match ? [{ id: match[1]!, name: match[2]!.trim() }] : []
    })
}

/** Parse ffmpeg DirectShow listing: quoted names under the audio devices header. */
export function parseDshowDevices(output: string): Microphone[] {
  const devices: Microphone[] = []
  let inAudio = false
  for (const line of output.split("\n")) {
    if (/DirectShow audio capture devices/i.test(line)) inAudio = true
    if (/DirectShow video capture devices/i.test(line)) inAudio = false
    if (!inAudio) continue
    const match = /"([^"]+)"/.exec(line)
    if (match) devices.push({ id: match[1]!, name: match[1]! })
  }
  return devices
}

/** ffmpeg argv capturing 16 kHz mono s16le PCM on stdout from the given microphone (empty = system default). */
export function captureArgs(platform: NodeJS.Platform, microphone: string): string[] {
  const base = ["-hide_banner", "-loglevel", "error", "-ar", String(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "-"]
  if (platform === "darwin") return ["-f", "avfoundation", "-i", `:${microphone || "0"}`, ...base]
  if (platform === "win32") return ["-f", "dshow", "-i", `audio=${microphone || "default"}`, ...base]
  return ["-f", "pulse", "-i", microphone || "default", ...base]
}

/** Whisper language code for the app language setting (en/ger). */
export function whisperLanguage(appLanguage: string | undefined): "en" | "de" {
  return appLanguage === "ger" ? "de" : "en"
}

export function whisperArgs(model: string, file: string, language: "en" | "de" = "en"): string[] {
  return ["-m", model, "-f", file, "-nt", "-l", language]
}

/**
 * The whisper model for the app language: German transcribes with the
 * multilingual `ggml-base.bin` (an `.en`-only model cannot speak `-l de`),
 * English keeps the smaller English-optimized model.
 */
export function defaultModelFile(appLanguage: string | undefined): string {
  return appLanguage === "ger" ? "ggml-base.bin" : "ggml-base.en.bin"
}

export function defaultModelPath(appLanguage?: string) {
  return join(homedir(), ".cache", "evo", "whisper", defaultModelFile(appLanguage))
}

export function modelURL(modelFile: string) {
  return `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${modelFile.split(/[\\/]/).pop() ?? "ggml-base.en.bin"}`
}

export type Check = { id: string; label: string; ok: boolean; detail: string }
export type Readiness = { checks: Check[]; ready: boolean }

export function evaluateCallReadiness(input: {
  ffmpeg: boolean
  whisper: boolean
  modelExists: boolean
  modelPath: string
  wakeword: string
  microphone: string
  microphones: Microphone[]
}) {
  const checks: Check[] = [
    {
      id: "ffmpeg",
      label: "ffmpeg (microphone capture)",
      ok: input.ffmpeg,
      detail: input.ffmpeg ? "found on PATH" : "not found on PATH",
    },
    {
      id: "whisper",
      label: "whisper-cli (local transcription)",
      ok: input.whisper,
      detail: input.whisper ? "found on PATH" : "not found on PATH",
    },
    {
      id: "model",
      label: "whisper model",
      ok: input.modelExists,
      detail: input.modelExists ? input.modelPath : `missing: ${input.modelPath}`,
    },
    {
      id: "wakeword",
      label: "wake word",
      ok: normalizeWakeword(input.wakeword).length > 0,
      detail: input.wakeword ? `"${input.wakeword}"` : "not set",
    },
    {
      id: "microphone",
      label: "microphone",
      ok: !input.microphone || input.microphones.some((device) => device.id === input.microphone),
      detail: !input.microphone
        ? "system default"
        : input.microphones.some((device) => device.id === input.microphone)
          ? input.microphone
          : `selected microphone not found (${input.microphones.length} detected)`,
    },
  ]
  return { checks, ready: checks.every((check) => check.ok) } satisfies Readiness
}

/**
 * One-time dictation readiness: capture and transcription only. Unlike the
 * /call check there is no wake-word or selected-microphone requirement, so
 * an untouched `call` config (empty wake word) still dictates.
 */
export function evaluateDictationReadiness(input: {
  ffmpeg: boolean
  whisper: boolean
  modelExists: boolean
  modelPath: string
}) {
  const checks: Check[] = [
    {
      id: "ffmpeg",
      label: "ffmpeg (microphone capture)",
      ok: input.ffmpeg,
      detail: input.ffmpeg ? "found on PATH" : "not found on PATH",
    },
    {
      id: "whisper",
      label: "whisper-cli (local transcription)",
      ok: input.whisper,
      detail: input.whisper ? "found on PATH" : "not found on PATH",
    },
    {
      id: "model",
      label: "whisper model",
      ok: input.modelExists,
      detail: input.modelExists ? input.modelPath : `missing: ${input.modelPath}`,
    },
  ]
  return { checks, ready: checks.every((check) => check.ok) } satisfies Readiness
}

/** Discover microphones with the platform's tooling. Returns [] when enumeration fails. */
export async function discoverMicrophones(
  platform: NodeJS.Platform,
  run: (command: string, args: string[]) => Promise<string> = runCommand,
): Promise<Microphone[]> {
  try {
    if (platform === "darwin") return parseAvfoundationDevices(await run("ffmpeg", ["-hide_banner", "-list_devices", "true", "-f", "avfoundation", "-i", "dummy"]))
    if (platform === "win32") return parseDshowDevices(await run("ffmpeg", ["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"]))
    return parsePulseSources(await run("pactl", ["list", "short", "sources"]))
  } catch {
    return []
  }
}

export async function runCommand(command: string, args: string[]): Promise<string> {
  const proc = Bun.spawn([command, ...args], { stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  if (code !== 0) throw new Error(`${command} exited ${code}: ${(stderr || stdout).slice(0, 200)}`)
  return stdout || stderr
}

/** Like runCommand but stdout-only: tools that log to stderr (whisper-cli)
 * must never have their log lines mistaken for a transcript. */
export async function runCommandStdout(command: string, args: string[]): Promise<string> {
  const proc = Bun.spawn([command, ...args], { stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  if (code !== 0) throw new Error(`${command} exited ${code}: ${(stderr || stdout).slice(0, 200)}`)
  return stdout
}

/**
 * Windows dshow captures by exact device name — there is no "default" device.
 * An empty selection resolves to the first enumerated capture device; every
 * other platform keeps its native default handling (pulse "default",
 * avfoundation ":0").
 */
export async function resolveCaptureMicrophone(
  platform: NodeJS.Platform,
  selected: string,
  discover: () => Promise<Microphone[]> = () => discoverMicrophones(platform),
): Promise<string> {
  if (platform !== "win32" || selected) return selected
  const discovered = await discover()
  return discovered[0]?.id ?? ""
}

export async function which(name: string) {
  try {
    await runCommand(process.platform === "win32" ? "where" : "which", [name])
    return true
  } catch {
    return false
  }
}

/** Download a whisper.cpp model file into the cache dir. Returns the destination path.
 * Streams through `<dest>.partial` and renames only on success, so an interrupted
 * download never leaves a truncated file that passes the readiness check. */
export async function downloadWhisperModel(dest: string, file = "ggml-base.en.bin") {
  const partial = `${dest}.partial`
  try {
    const response = await fetch(modelURL(file))
    if (!response.ok || !response.body) throw new Error(`Model download failed: ${response.status}`)
    await Bun.write(partial, response.body)
    await rename(partial, dest)
    return dest
  } catch (error) {
    await unlink(partial).catch(() => undefined)
    throw error
  }
}

/** Transcribe one WAV file with whisper-cli. Returns the transcript text (stdout only). */
export async function transcribeFile(model: string, file: string, language: "en" | "de" = "en") {
  const text = await runCommandStdout("whisper-cli", whisperArgs(model, file, language))
  return text.replace(/\s+/g, " ").trim()
}

/**
 * LocalAgreement (YODIA port): lock a transcript prefix once the last two
 * Whisper decodes agree on it; the disagreeing tail stays provisional. The
 * locked prefix only ever grows, so rolling dictation can append committed
 * text into the composer and never rewrite what is already there.
 */
export type LocalAgreementResult = {
  text: string
  committed: string
  provisional: string
}

export class LocalAgreementTracker {
  private windowSize = 2
  private history: string[] = []
  private lockedCommitted = ""

  push(raw: string): LocalAgreementResult {
    const text = (raw ?? "").trim()
    if (!text) return { text: this.lockedCommitted, committed: this.lockedCommitted, provisional: "" }
    this.history.push(text)
    while (this.history.length > this.windowSize) this.history.shift()
    if (this.history.length < this.windowSize) {
      const committed = this.lockedCommitted
      const provisional =
        committed && text.toLowerCase().startsWith(committed.toLowerCase())
          ? text.slice(committed.length).trimStart()
          : text
      return { text, committed, provisional }
    }
    const common = longestCommonPrefixCi(this.history)
    if (common.length > this.lockedCommitted.length && common.toLowerCase().startsWith(this.lockedCommitted.toLowerCase())) {
      this.lockedCommitted = lockAtBoundary(common)
    }
    const committed = this.lockedCommitted
    const provisional =
      committed && text.toLowerCase().startsWith(committed.toLowerCase())
        ? text.slice(committed.length).trimStart()
        : text.length >= committed.length
          ? text.slice(committed.length).trimStart() || ""
          : text
    return { text: committed ? mergeAgreementParts(committed, provisional) : text, committed, provisional }
  }
}

function longestCommonPrefixCi(texts: string[]): string {
  if (texts.length === 0) return ""
  let prefix = texts[0]!
  for (let i = 1; i < texts.length; i++) {
    const cur = texts[i]!
    let j = 0
    const limit = Math.min(prefix.length, cur.length)
    while (j < limit && prefix[j]!.toLowerCase() === cur[j]!.toLowerCase()) j++
    prefix = prefix.slice(0, j)
    if (!prefix) break
  }
  return prefix
}

function lockAtBoundary(common: string): string {
  const t = common.trimEnd()
  if (!t) return ""
  if (/\s$/.test(common) || /[.!?…,:;]$/.test(t)) return t
  const m = /^(.*[\s])\S*$/.exec(t)
  if (m && (m[1] ?? "").trim().length >= 4) return (m[1] ?? "").trimEnd()
  if (t.length < 16) return ""
  return t
}

function mergeAgreementParts(committed: string, provisional: string): string {
  const c = committed.trim()
  const p = provisional.trim()
  if (!c) return p
  if (!p) return c
  return `${c} ${p}`
}
