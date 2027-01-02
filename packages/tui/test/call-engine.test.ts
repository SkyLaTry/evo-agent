import { expect, test } from "bun:test"
import {
  DICTATE_SILENCE_SECONDS,
  LocalAgreementTracker,
  captureArgs,
  defaultModelFile,
  defaultModelPath,
  evaluateCallReadiness,
  evaluateDictationReadiness,
  isSpeechFrame,
  matchesWakeword,
  normalizeWakeword,
  parseAvfoundationDevices,
  parseDshowDevices,
  parsePulseSources,
  pcmToWav,
  resolveCaptureMicrophone,
  rms,
  shouldAutoSend,
  trimToSpeech,
  type Microphone,
} from "../src/call/engine"

test("normalizeWakeword trims and collapses whitespace", () => {
  expect(normalizeWakeword("  Hey   EVO  ")).toBe("hey evo")
})

test("matchesWakeword is word-boundary, case- and punctuation-insensitive", () => {
  expect(matchesWakeword("Hey, EVO! What time is it?", "hey evo")).toBe(true)
  expect(matchesWakeword("heyevo", "hey evo")).toBe(false)
  expect(matchesWakeword("evoville", "evo")).toBe(false)
  expect(matchesWakeword("anything", "")).toBe(false)
  expect(matchesWakeword("", "hey evo")).toBe(false)
})

test("shouldAutoSend only fires on the untouched transcript", () => {
  expect(shouldAutoSend("hello world", "hello world")).toBe(true)
  expect(shouldAutoSend("hello world", "hello worlds")).toBe(false)
  expect(shouldAutoSend("  ", "  ")).toBe(false)
})

test("parsePulseSources keeps inputs, drops monitors", () => {
  const output = [
    "9703\t" + "alsa_output.pci-0000_10_00.4.analog-stereo.monitor\tPipeWire\ts32le 2ch 44100Hz\tRUNNING",
    "9704\t" + "alsa_input.usb-Focusrite_Saffire_6USB2.0-00.analog-stereo\tPipeWire\ts32le 2ch 44100Hz\tSUSPENDED",
  ].join("\n")
  expect(parsePulseSources(output)).toEqual([
    { id: "9704", name: "alsa_input.usb-Focusrite_Saffire_6USB2.0-00.analog-stereo" },
  ])
})

test("parseAvfoundationDevices keeps audio entries with their index", () => {
  const output = [
    " [AVFoundation input @ 0xabc] 0: FaceTime HD Camera (video)",
    " [AVFoundation input @ 0xabc] 1: MacBook Pro Microphone (audio)",
  ].join("\n")
  expect(parseAvfoundationDevices(output)).toEqual([{ id: "1", name: "MacBook Pro Microphone" }])
})

test("parseDshowDevices only picks quoted names under the audio header", () => {
  const output = [
    " [dshow @ 0x1] DirectShow video capture devices",
    ' [dshow @ 0x1]  "Integrated Camera"',
    " [dshow @ 0x1] DirectShow audio capture devices",
    ' [dshow @ 0x1]  "Microphone (Realtek)"',
  ].join("\n")
  expect(parseDshowDevices(output)).toEqual([{ id: "Microphone (Realtek)", name: "Microphone (Realtek)" }])
})

test("captureArgs targets the platform capture backend at 16kHz mono PCM", () => {
  expect(captureArgs("linux", "9704")).toContain("pulse")
  expect(captureArgs("linux", "9704")).toContain("9704")
  expect(captureArgs("linux", "")).toContain("default")
  expect(captureArgs("darwin", "1")).toContain("avfoundation")
  expect(captureArgs("darwin", "1")).toContain(":1")
  expect(captureArgs("win32", "Mic")).toContain('audio=Mic')
  for (const args of [captureArgs("linux", ""), captureArgs("darwin", ""), captureArgs("win32", "")]) {
    expect(args).toContain("16000")
    expect(args).toContain("s16le")
  }
})

test("evaluateCallReadiness requires ffmpeg, whisper, model, wake word, and a found microphone", () => {
  const base = {
    ffmpeg: true,
    whisper: true,
    modelExists: true,
    modelPath: "/models/ggml-base.en.bin",
    wakeword: "hey evo",
    microphone: "",
    microphones: [],
  }
  expect(evaluateCallReadiness(base).ready).toBe(true)
  expect(evaluateCallReadiness({ ...base, ffmpeg: false }).ready).toBe(false)
  expect(evaluateCallReadiness({ ...base, whisper: false }).ready).toBe(false)
  expect(evaluateCallReadiness({ ...base, modelExists: false }).ready).toBe(false)
  expect(evaluateCallReadiness({ ...base, wakeword: "  " }).ready).toBe(false)
  expect(
    evaluateCallReadiness({ ...base, microphone: "missing", microphones: [{ id: "other", name: "Other" }] }).ready,
  ).toBe(false)
  expect(evaluateCallReadiness({ ...base, microphone: "other", microphones: [{ id: "other", name: "Other" }] }).ready).toBe(true)
})

test("evaluateDictationReadiness requires ffmpeg, whisper, and the model — no wake word", () => {
  const base = { ffmpeg: true, whisper: true, modelExists: true, modelPath: "/models/ggml-base.en.bin" }
  expect(evaluateDictationReadiness(base).ready).toBe(true)
  expect(evaluateDictationReadiness({ ...base, ffmpeg: false }).ready).toBe(false)
  expect(evaluateDictationReadiness({ ...base, whisper: false }).ready).toBe(false)
  expect(evaluateDictationReadiness({ ...base, modelExists: false }).ready).toBe(false)
})

test("pcmToWav writes a 44-byte header plus the samples", () => {
  const samples = new Int16Array([0, 1000, -1000, 32767])
  const wav = pcmToWav(samples, 16000)
  expect(wav.length).toBe(44 + 8)
  expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF")
  expect(new TextDecoder().decode(wav.subarray(8, 12))).toBe("WAVE")
  const view = new DataView(wav.buffer, wav.byteOffset + 44)
  expect(view.getInt16(0, true)).toBe(0)
  expect(view.getInt16(2, true)).toBe(1000)
  expect(view.getInt16(6, true)).toBe(32767)
})

test("VAD separates speech from silence by RMS", () => {
  expect(isSpeechFrame(new Int16Array([1000, -1000, 1000, -1000]))).toBe(true)
  expect(isSpeechFrame(new Int16Array([10, -10, 10, -10]))).toBe(false)
  expect(rms(new Int16Array([]))).toBe(0)
})

test("composer dictation waits 8 seconds of silence", () => {
  expect(DICTATE_SILENCE_SECONDS).toBe(8)
})

test("LocalAgreement commits only what two decodes agree on", () => {
  const tracker = new LocalAgreementTracker()
  expect(tracker.push("Hello world, this is a test.").committed).toBe("")
  const agreed = tracker.push("Hello world, this is a different tail.")
  expect(agreed.committed).toBe("Hello world, this is a")
  expect(agreed.provisional).toBe("different tail.")
  const extended = tracker.push("Hello world, this is a different tail that grows.")
  expect(extended.committed.startsWith(agreed.committed)).toBe(true)
  expect(extended.committed.length).toBeGreaterThanOrEqual(agreed.committed.length)
})

test("whisper model is language-aware: German gets the multilingual base", () => {
  expect(defaultModelFile("ger")).toBe("ggml-base.bin")
  expect(defaultModelFile("en")).toBe("ggml-base.en.bin")
  expect(defaultModelFile(undefined)).toBe("ggml-base.en.bin")
  expect(defaultModelPath("ger").endsWith("ggml-base.bin")).toBe(true)
  expect(defaultModelPath().endsWith("ggml-base.en.bin")).toBe(true)
})

test("resolveCaptureMicrophone: Windows empty selection picks a real device; others pass through", async () => {
  const devices: Microphone[] = [{ id: "Mic (Realtek)", name: "Mic (Realtek)" }]
  expect(await resolveCaptureMicrophone("win32", "", async () => devices)).toBe("Mic (Realtek)")
  expect(await resolveCaptureMicrophone("win32", "chosen", async () => devices)).toBe("chosen")
  expect(await resolveCaptureMicrophone("linux", "", async () => devices)).toBe("")
  expect(await resolveCaptureMicrophone("win32", "", async () => [])).toBe("")
})

test("trimToSpeech cuts silence leads/tails; no speech trims to empty", () => {
  const frame = 3200
  const quiet = new Int16Array(frame)
  const loud = new Int16Array(frame).fill(8000)
  const buffer = new Int16Array(frame * 4)
  buffer.set(quiet, 0)
  buffer.set(loud, frame)
  buffer.set(loud, frame * 2)
  buffer.set(quiet, frame * 3)
  const trimmed = trimToSpeech(buffer, frame, 0)
  expect(trimmed.length).toBe(frame * 2)
  expect(trimToSpeech(quiet, frame, 0).length).toBe(0)
  expect(trimToSpeech(new Int16Array(100), frame, 0).length).toBe(0)
  const padded = trimToSpeech(buffer, frame, 160)
  expect(padded.length).toBe(frame * 2 + 320)
})
