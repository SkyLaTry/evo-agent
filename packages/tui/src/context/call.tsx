import { createContext, createEffect, createSignal, onCleanup, useContext, type ParentProps } from "solid-js"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { unlink } from "node:fs/promises"
import { useConfig } from "../config"
import { useData } from "./data"
import { useRoute } from "./route"
import { useToast } from "../ui/toast"
import { loadSoundFile, play } from "../audio"
import { defaultSoundPath } from "#attention-sounds"
import { t } from "../i18n"
import {
  AUTO_SEND_MS,
  MAX_UTTERANCE_SECONDS,
  SAMPLE_RATE,
  SILENCE_SECONDS,
  WAKE_WINDOW_SECONDS,
  captureArgs,
  defaultModelPath,
  discoverMicrophones,
  evaluateCallReadiness,
  isSpeechFrame,
  matchesWakeword,
  pcmToWav,
  resolveCaptureMicrophone,
  shouldAutoSend,
  transcribeFile,
  trimToSpeech,
  which,
  whisperLanguage,
  type Readiness,
} from "../call/engine"

export type CallPhase = "off" | "listening" | "recording" | "transcribing" | "waiting"

/** Bridge from the call engine to whichever composer is mounted (see prompt/index.tsx). */
export type CallDelivery = {
  deliver(text: string): void
  snapshot(): string
  submit(): void
}

let delivery: CallDelivery | undefined

export function registerCallDelivery(next: CallDelivery) {
  delivery = next
  return () => {
    if (delivery === next) delivery = undefined
  }
}

type CallContextValue = {
  readonly phase: () => CallPhase
  readonly active: () => boolean
  readonly lastCheck: () => Readiness | undefined
  readonly lastTranscript: () => string
  readonly start: () => Promise<void>
  readonly stop: () => void
  readonly check: () => Promise<Readiness>
}

const Context = createContext<CallContextValue>()

function modelPathOf(call: { model: string }, language: string | undefined) {
  return call.model || defaultModelPath(language)
}

/**
 * Owns the single voice call for the whole TUI (one call at a time, across
 * sessions). State is in memory only: a restart starts off, unless the user
 * ticked `call.persist`, which re-runs a readiness-checked start on open.
 */
export function CallProvider(props: ParentProps) {
  const config = useConfig()
  const lang = () => config.data.language
  const data = useData()
  const route = useRoute()
  const toast = useToast()
  const [phase, setPhase] = createSignal<CallPhase>("off")
  const [lastCheck, setLastCheck] = createSignal<Readiness | undefined>()
  const [lastTranscript, setLastTranscript] = createSignal("")
  let child: ReturnType<typeof Bun.spawn> | undefined
  let autoSendTimer: ReturnType<typeof setTimeout> | undefined
  let tempCounter = 0
  let started = false
  let starting = false

  const runActive = () => {
    const sessionID = route.data.type === "session" ? route.data.sessionID : undefined
    if (!sessionID) return false
    return (
      data.session.status(sessionID) === "running" ||
      data.session.pending.list(sessionID).some((item) => item.type !== "synthetic")
    )
  }

  const tempWav = async (samples: Int16Array) => {
    const file = join(tmpdir(), `evo-call-${Date.now()}-${++tempCounter}.wav`)
    await Bun.write(file, pcmToWav(samples))
    return file
  }

  const check = async (): Promise<Readiness> => {
    const call = config.data.call
    const [ffmpeg, whisper, microphones] = await Promise.all([
      which("ffmpeg"),
      which("whisper-cli"),
      discoverMicrophones(process.platform),
    ])
    const modelPath = modelPathOf(call, config.data.language)
    const result = evaluateCallReadiness({
      ffmpeg,
      whisper,
      modelExists: await Bun.file(modelPath).exists(),
      modelPath,
      wakeword: call.wakeword,
      microphone: call.microphone,
      microphones,
    })
    setLastCheck(result)
    return result
  }

  const chime = async () => {
    const sound = await loadSoundFile(defaultSoundPath).catch(() => null)
    if (sound) play(sound, { volume: 0.6 })
  }

  const resumeListening = () => {
    if (phase() !== "off") setPhase("listening")
  }

  const deliver = (text: string) => {
    if (!delivery) {
      toast.show({ variant: "error", title: t(lang(), "app.callTitle"), message: t(lang(), "call.noComposer") })
      resumeListening()
      return
    }
    setLastTranscript(text)
    delivery.deliver(text)
    setPhase("waiting")
    if (autoSendTimer !== undefined) clearTimeout(autoSendTimer)
    autoSendTimer = setTimeout(() => {
      if (shouldAutoSend(text, delivery?.snapshot() ?? "")) delivery?.submit()
      resumeListening()
    }, AUTO_SEND_MS)
  }

  const finishRecording = async (samples: Int16Array) => {
    setPhase("transcribing")
    // Whisper hallucinates over silence tails ("you", "thank you") — trim to
    // the spoken part first; a buffer with no speech means nothing was said
    // after the wake word, so listening simply resumes.
    const speech = trimToSpeech(samples)
    if (speech.length === 0) {
      resumeListening()
      return
    }
    const file = await tempWav(speech)
    try {
      const text = await transcribeFile(modelPathOf(config.data.call, config.data.language), file, whisperLanguage(config.data.language))
      if (phase() === "off") return
      if (!text) {
        resumeListening()
        return
      }
      deliver(text)
    } catch (error) {
      toast.show({
        variant: "error",
        title: t(lang(), "call.transcriptionFailed"),
        message: error instanceof Error ? error.message : String(error),
      })
      resumeListening()
    } finally {
      await unlink(file).catch(() => {})
    }
  }

  const listen = async () => {
    // Windows dshow captures by exact device name — an empty selection has to
    // resolve to a real device before the capture argv is built.
    const microphone = await resolveCaptureMicrophone(process.platform, config.data.call.microphone)
    const proc = Bun.spawn(["ffmpeg", ...captureArgs(process.platform, microphone)], {
      stdout: "pipe",
      stderr: "pipe",
    })
    child = proc
    const wakeSamples = WAKE_WINDOW_SECONDS * SAMPLE_RATE
    const frameSamples = 3200
    let window = new Int16Array(0)
    let utterance = new Int16Array(0)
    let silentSince: number | undefined
    let checking = false
    const reader = proc.stdout.getReader()
    try {
      while (phase() !== "off") {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.length < 2) continue
        const samples = new Int16Array(value.buffer, value.byteOffset, Math.floor(value.byteLength / 2))
        if (phase() === "listening") {
          const merged = new Int16Array(window.length + samples.length)
          merged.set(window)
          merged.set(samples, window.length)
          window = merged.length > wakeSamples ? merged.slice(merged.length - wakeSamples) : merged
          if (window.length >= wakeSamples && !checking) {
            checking = true
            const snapshot = window.slice()
            void (async () => {
              try {
                // No wake-word detection while a session run is active.
                if (runActive() || phase() !== "listening") return
                const file = await tempWav(snapshot)
                try {
                  const text = await transcribeFile(
                    modelPathOf(config.data.call, config.data.language),
                    file,
                    whisperLanguage(config.data.language),
                  )
                  if (phase() === "listening" && matchesWakeword(text, config.data.call.wakeword)) {
                    window = new Int16Array(0)
                    utterance = new Int16Array(0)
                    silentSince = undefined
                    setPhase("recording")
                    await chime()
                  }
                } finally {
                  await unlink(file).catch(() => {})
                }
              } catch {
                // A failed window is just a missed check; the next window retries.
              } finally {
                checking = false
              }
            })()
          }
        } else if (phase() === "recording") {
          const merged = new Int16Array(utterance.length + samples.length)
          merged.set(utterance)
          merged.set(samples, utterance.length)
          utterance = merged
          const frame = samples.slice(-frameSamples)
          if (isSpeechFrame(frame)) silentSince = undefined
          else if (silentSince === undefined) silentSince = performance.now()
          const elapsed = utterance.length / SAMPLE_RATE
          if ((silentSince !== undefined && performance.now() - silentSince >= SILENCE_SECONDS * 1000 && elapsed >= 0.4) ||
            elapsed >= MAX_UTTERANCE_SECONDS) {
            const captured = utterance
            utterance = new Int16Array(0)
            void finishRecording(captured)
          }
        }
      }
    } finally {
      reader.releaseLock()
    }
  }

  const start = async () => {
    // Synchronous guard: two near-simultaneous starts (persist effect + click)
    // must not both spawn a capture process.
    if (phase() !== "off" || started || starting) return
    starting = true
    try {
      const result = await check()
      if (!result.ready) {
        toast.show({
          variant: "error",
          title: t(lang(), "call.notReady"),
          message: result.checks.filter((item) => !item.ok).map((item) => item.label).join(", "),
        })
        return
      }
    } finally {
      starting = false
    }
    started = true
    setPhase("listening")
    void listen().finally(() => {
      started = false
      if (phase() !== "off") setPhase("off")
    })
  }

  const stop = () => {
    if (autoSendTimer) clearTimeout(autoSendTimer)
    autoSendTimer = undefined
    child?.kill()
    child = undefined
    started = false
    setPhase("off")
  }

  onCleanup(stop)

  // Persisted calls re-arm on open (readiness-checked); without the tick,
  // every restart starts disabled. Armed once per provider lifetime — a later
  // config edit (e.g. the wake word in setup) must not silently restart a call
  // the user stopped.
  let persistArmed = false
  createEffect(() => {
    const call = config.data.call
    if (persistArmed || !call.persist || !call.wakeword || process.env.EVOX_MIRROR_CHILD === "1") return
    persistArmed = true
    const timer = setTimeout(() => void start(), 1_000)
    onCleanup(() => clearTimeout(timer))
  })

  return (
    <Context.Provider
      value={{
        phase,
        active: () => phase() !== "off",
        lastCheck,
        lastTranscript,
        start,
        stop,
        check,
      }}
    >
      {props.children}
    </Context.Provider>
  )
}

export function useCall(): CallContextValue {
  return (
    useContext(Context) ?? {
      phase: () => "off",
      active: () => false,
      lastCheck: () => undefined,
      lastTranscript: () => "",
      start: async () => {},
      stop: () => {},
      check: async () => ({ checks: [], ready: false }),
    }
  )
}
