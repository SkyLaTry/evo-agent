import { expect, test } from "bun:test"
import type { AudioSound } from "@opentui/core"
import { createTuiAttention } from "../src/attention"
import type { Config } from "../src/config"

const renderer = {
  isDestroyed: false,
  on() {},
  off() {},
  triggerNotification() {
    return true
  },
}

const attention = (celebration: boolean): Config.Resolved["attention"] => ({
  notifications: false,
  sound: false,
  volume: 0.5,
  sound_pack: "test",
  sounds: {},
  celebration,
})

function host(celebration: boolean) {
  const played: string[] = []
  const value = createTuiAttention({
    renderer,
    config: { attention: attention(celebration) },
    audio: {
      loadSoundFile: async (file: string) => ({ file }) as unknown as AudioSound,
      play: (sound) => {
        played.push((sound as unknown as { file: string }).file)
        return 0 as unknown as NonNullable<ReturnType<typeof import("../src/audio").play>>
      },
    },
  })
  return { played, value }
}

test("celebration sound obeys its own toggle, independent from attention sounds", async () => {
  const off = host(false)
  expect(await off.value.celebrate()).toBe(false)
  expect(off.played).toEqual([])
  off.value.dispose()

  const on = host(true)
  expect(await on.value.celebrate()).toBe(true)
  expect(on.played).toHaveLength(1)
  on.value.dispose()
})
