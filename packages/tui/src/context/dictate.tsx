import { createContext, createSignal, onCleanup, useContext, type ParentProps } from "solid-js"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { unlink } from "node:fs/promises"
import { useConfig } from "../config"
import { useDialog } from "../ui/dialog"
import { CallStatus } from "../component/dialog-call"
import { useToast } from "../ui/toast"
import { t } from "../i18n"
import {
  DICTATE_MIN_SPEECH_SECONDS,
  DICTATE_ROLL_SECONDS,
  DICTATE_SILENCE_SECONDS,
  LocalAgreementTracker,
  SAMPLE_RATE,
  captureArgs,
  defaultModelPath,
  evaluateDictationReadiness,
  isSpeechFrame,
  pcmToWav,
  resolveCaptureMicrophone,
  transcribeFile,
  trimToSpeech,
  which,
  whisperLanguage,
} from "../call/engine"

export type DictatePhase = "off" | "recording" | "transcribing"

/** Bridge from dictation to whichever composer is mounted (see prompt/index.tsx). */
export type DictateDelivery = {
  /** Insert transcribed speech at the composer cursor; false when the composer is locked. */
  insert(text: string): boolean
}

let delivery: DictateDelivery | undefined

export function registerDictateDelivery(next: DictateDelivery) {
  delivery = next
  return () => {
    if (delivery === next) delivery = undefined
  }
}

type DictateContextValue = {
  readonly phase: () => DictatePhase
  readonly recording: () => boolean
  readonly toggle: () => Promise<void>
}

const Context = createContext<DictateContextValue>()

/**
 * One-time dictation for the composer mic button, YODIA-style and
 * procedural: capture until 8 s of silence (no length cap), transcribing
 * the growing utterance on a rolling cadence and inserting only the
 * LocalAgreement-locked prefix as soon as two decodes agree on it, so
 * text lands in the composer as it is spoken rather than once at the end.
 * Unlike /call there is no wake word, listening state, or auto-send —
 * the transcript stays in the composer for editing.
 */
export function DictateProvider(props: ParentProps) {
  const config = useConfig()
  const lang = () => config.data.language
  const dialog = useDialog()
  const toast = useToast()
  const [phase, setPhase] = createSignal<DictatePhase>("off")
  let child: ReturnType<typeof Bun.spawn> | undefined
  let tempCounter = 0
  let starting = false
  let session: {
    pending: Int16Array
    inserted: string
    tracker: LocalAgreementTracker
    rolling: boolean
    lastRollSeconds: number
  } | undefined
  let finalized = false

  const modelPath = () => config.data.call.model || defaultModelPath(config.data.language)

  const check = async () => {
    const [ffmpeg, whisper] = await Promise.all([which("ffmpeg"), which("whisper-cli")])
    return evaluateDictationReadiness({ ffmpeg, whisper, modelExists: await Bun.file(modelPath()).exists(), modelPath: modelPath() })
  }

  /** Append a delta to what this session has already inserted. */
  const insertDelta = (delta: string) => {
    const current = session!
    if (!delta) return
    const text = current.inserted && !delta.startsWith(" ") && !current.inserted.endsWith(" ") ? ` ${delta}` : delta
    if (!delivery?.insert(text)) {
      toast.show({ variant: "error", title: t(lang(), "dictation.title"), message: t(lang(), "call.noComposer") })
      return
    }
    current.inserted += text
  }

  /** Transcribe one copy of the pending audio (trimmed to speech — whisper
   * hallucinates over the silence tail otherwise). */
  const transcribePending = async (samples: Int16Array) => {
    const speech = trimToSpeech(samples)
    if (speech.length === 0) return ""
    const file = join(tmpdir(), `evo-dictate-${Date.now()}-${++tempCounter}.wav`)
    try {
      await Bun.write(file, pcmToWav(speech))
      return await transcribeFile(modelPath(), file, whisperLanguage(config.data.language))
    } finally {
      await unlink(file).catch(() => {})
    }
  }

  /** Rolling pass: commit any prefix two successive decodes agree on. */
  const roll = async () => {
    const current = session!
    const snapshot = current.pending.slice()
    current.rolling = true
    try {
      const text = await transcribePending(snapshot)
      if (!text || session !== current) return
      const agreed = current.tracker.push(text)
      if (agreed.committed.length > current.inserted.length && agreed.committed.startsWith(current.inserted)) {
        insertDelta(agreed.committed.slice(current.inserted.length))
      }
    } catch {
      // A failed pass costs one cadence slot; the next rolling decode retries.
    } finally {
      current.rolling = false
      current.lastRollSeconds = current.pending.length / SAMPLE_RATE
    }
  }

  /** Stop capture: transcribe once more and insert any final committed words. */
  const finalize = async () => {
    const current = session
    if (!current || finalized) {
      setPhase("off")
      return
    }
    finalized = true
    if (current.pending.length === 0) {
      setPhase("off")
      return
    }
    setPhase("transcribing")
    try {
      const text = await transcribePending(current.pending)
      if (session !== current) return
      if (!text) {
        setPhase("off")
        return
      }
      const agreed = current.tracker.push(text)
      if (!current.inserted && !agreed.committed) {
        insertDelta(text)
      } else if (agreed.committed.length > current.inserted.length && agreed.committed.startsWith(current.inserted)) {
        insertDelta(agreed.committed.slice(current.inserted.length))
      } else if (text.length > current.inserted.length && text.startsWith(current.inserted)) {
        insertDelta(text.slice(current.inserted.length))
      }
      if (current.inserted) toast.show({ variant: "info", message: t(lang(), "dictate.inserted") })
    } catch (error) {
      toast.show({
        variant: "error",
        title: t(lang(), "dictate.failed"),
        message: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setPhase("off")
    }
  }

  const record = async () => {
    const microphone = await resolveCaptureMicrophone(process.platform, config.data.call.microphone)
    const proc = Bun.spawn(["ffmpeg", ...captureArgs(process.platform, microphone)], {
      stdout: "pipe",
      stderr: "pipe",
    })
    child = proc
    const current = session!
    current.pending = new Int16Array(0)
    let silentSince: number | undefined
    let speechSeconds = 0
    const frameSamples = 3200
    const reader = proc.stdout.getReader()
    try {
      while (phase() === "recording") {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.length < 2) continue
        const samples = new Int16Array(value.buffer, value.byteOffset, Math.floor(value.byteLength / 2))
        const merged = new Int16Array(current.pending.length + samples.length)
        merged.set(current.pending)
        merged.set(samples, current.pending.length)
        current.pending = merged
        const frame = samples.slice(-frameSamples)
        if (isSpeechFrame(frame)) {
          silentSince = undefined
          speechSeconds += frame.length / SAMPLE_RATE
        } else if (silentSince === undefined) {
          silentSince = performance.now()
        }
        const elapsed = current.pending.length / SAMPLE_RATE
        if (!current.rolling && speechSeconds >= DICTATE_MIN_SPEECH_SECONDS && elapsed - current.lastRollSeconds >= DICTATE_ROLL_SECONDS) {
          void roll()
        }
        if (silentSince !== undefined && performance.now() - silentSince >= DICTATE_SILENCE_SECONDS * 1000 && elapsed >= 0.4) {
          break
        }
      }
    } finally {
      reader.releaseLock()
      child?.kill()
      child = undefined
      await finalize()
    }
  }

  const start = async () => {
    if (starting) return
    starting = true
    try {
      const result = await check()
      if (!result.ready) {
        // First run / missing whisper model: open the setup page instead of a toast.
        dialog.replace(() => <CallStatus dictation />)
        return
      }
    } finally {
      starting = false
    }
    if (!delivery) {
      toast.show({ variant: "error", title: t(lang(), "dictation.title"), message: t(lang(), "call.noComposer") })
      return
    }
    session = { pending: new Int16Array(0), inserted: "", tracker: new LocalAgreementTracker(), rolling: false, lastRollSeconds: 0 }
    finalized = false
    setPhase("recording")
    void record()
  }

  const toggle = async () => {
    if (phase() === "transcribing" || starting) return
    if (phase() === "recording") {
      child?.kill()
      child = undefined
      setPhase("off")
      return
    }
    await start()
  }

  onCleanup(() => {
    child?.kill()
  })

  return (
    <Context.Provider value={{ phase, recording: () => phase() === "recording", toggle }}>
      {props.children}
    </Context.Provider>
  )
}

export function useDictate(): DictateContextValue {
  return (
    useContext(Context) ?? {
      phase: () => "off",
      recording: () => false,
      toggle: async () => {},
    }
  )
}
