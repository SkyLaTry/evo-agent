import { expect, test } from "bun:test"
import type { Config } from "../../src/config"
import { listVoices, speak, speechText, stopSpeaking } from "../../src/voice"

test("speech text strips markdown so replies read naturally", () => {
  expect(speechText("## Result\n\n**Done** with `bun test`.\n\n- one\n- two")).toBe("Result Done with bun test. one two")
  expect(speechText("See [the docs](https://example.com) and ![chart](chart.png).")).toBe("See the docs and chart.")
  expect(speechText("```ts\nconst x = 1\n```\nAll good.")).toBe("code block All good.")
  expect(speechText("<system>hidden</system>visible")).toBe("hidden visible")
  expect(speechText("   ")).toBe("")
})

test("speech text caps what one reply can say", () => {
  expect(speechText("x".repeat(6000))).toHaveLength(5000)
})

const voice = (overrides: Partial<Config.Resolved["voice"]> = {}): Config.Resolved["voice"] => ({
  enabled: true,
  auto_speak: true,
  provider: "edge",
  volume: 0.8,
  mode: "full",
  edge: { voice: "en-US-AriaNeural", speed: 1 },
  elevenlabs: { api_key: "", voice_id: "", model: "" },
  voicebox: { url: "http://127.0.0.1:17493", profile: "" },
  by_language: {},
  ...overrides,
})

test("lists Edge voices through the injectable source", async () => {
  expect(
    await listVoices(voice(), { edge: async () => [{ id: "en-US-A", name: "A", detail: "en-US" }] }),
  ).toEqual([{ id: "en-US-A", name: "A", detail: "en-US" }])
})

test("needs an ElevenLabs key before listing its voices", async () => {
  await expect(
    listVoices(voice({ provider: "elevenlabs" }), { fetch: async () => new Response("") }),
  ).rejects.toThrow("ElevenLabs key")
})

test("maps ElevenLabs voices with their labels", async () => {
  const requests: Array<{ url: string; key: string | null }> = []
  const result = await listVoices(
    voice({ provider: "elevenlabs", elevenlabs: { api_key: "secret", voice_id: "", model: "" } }),
    {
      fetch: async (url, init) => {
        requests.push({ url: String(url), key: new Headers(init?.headers).get("xi-api-key") })
        return Response.json({ voices: [{ voice_id: "v1", name: "Rachel", labels: { language: "en", gender: "female" } }] })
      },
    },
  )
  expect(result).toEqual([{ id: "v1", name: "Rachel", detail: "en · female", language: "en", provider: "elevenlabs" }])
  expect(requests[0]?.url).toBe("https://api.elevenlabs.io/v1/voices")
  expect(requests[0]?.key).toBe("secret")
})

test("maps Voicebox profiles from the local server", async () => {
  const result = await listVoices(voice({ provider: "voicebox" }), {
    fetch: async (url) => {
      expect(String(url)).toBe("http://127.0.0.1:17493/profiles")
      return Response.json([{ id: "p1", name: "KEZIAH", language: "en", voice_type: "cloned" }])
    },
  })
  expect(result).toEqual([{ id: "p1", name: "KEZIAH", detail: "en · cloned", language: "en", provider: "voicebox" }])
})

function fakeAudio() {
  let next = 0
  const playing = new Set<number>()
  const stopped: number[] = []
  const played: number[] = []
  return {
    playing,
    stopped,
    played,
    audio: {
      loadSoundBytes: (_bytes: Uint8Array) => 1,
      play: (_sound: number, _options?: { volume?: number }) => {
        const voice = ++next
        playing.add(voice)
        played.push(voice)
        return voice
      },
      stopVoice: (voice: number) => {
        stopped.push(voice)
        return playing.delete(voice)
      },
    },
  }
}

const resolved = () => ({ voice: voice() }) as Config.Resolved

// These use dedicated fake-audio objects per test; stopSpeaking only sees the
// voices each speak() call registered through its own deps.

test("a new utterance replaces the one playing", async () => {
  const fake = fakeAudio()
  const synthesize = async () => new Uint8Array([1])
  expect(await speak("one", resolved(), { synthesize, audio: fake.audio })).toBe(true)
  expect(await speak("two", resolved(), { synthesize, audio: fake.audio })).toBe(true)
  expect(fake.stopped).toEqual([1])
  expect(fake.played).toEqual([1, 2])
  // The playing voice stops once; a second stop reports nothing left.
  expect(stopSpeaking()).toBe(true)
  expect(fake.stopped).toEqual([1, 2])
  expect(stopSpeaking()).toBe(false)
})

test("stopSpeaking cancels synthesis that has not played yet", async () => {
  const fake = fakeAudio()
  let release: (bytes: Uint8Array) => void = () => {}
  const synthesize = () => new Promise<Uint8Array>((resolve) => (release = resolve))
  const pending = speak("one", resolved(), { synthesize, audio: fake.audio })
  expect(stopSpeaking()).toBe(true)
  release(new Uint8Array([1]))
  expect(await pending).toBe(false)
  expect(fake.played).toEqual([])
  expect(stopSpeaking()).toBe(false)
})

test("stopSpeaking is a no-op when nothing is speaking", () => {
  expect(stopSpeaking()).toBe(false)
})

test("speak throws when the audio engine refuses the synthesized bytes", async () => {
  const played: number[] = []
  const audio = {
    loadSoundBytes: (_bytes: Uint8Array) => null,
    play: (_sound: number) => {
      played.push(1)
      return 1
    },
    stopVoice: (_voice: number) => true,
  }
  const synthesize = async () => new Uint8Array([1])
  await expect(speak("one", resolved(), { synthesize, audio })).rejects.toThrow("Audio load failed")
  expect(played).toEqual([])
})

test("speak throws when playback cannot start", async () => {
  const played: number[] = []
  const audio = {
    loadSoundBytes: (_bytes: Uint8Array) => 1,
    play: (_sound: number) => {
      played.push(1)
      return null
    },
    stopVoice: (_voice: number) => true,
  }
  const synthesize = async () => new Uint8Array([1])
  await expect(speak("one", resolved(), { synthesize, audio })).rejects.toThrow("Audio playback failed")
  expect(played).toEqual([1])
})
