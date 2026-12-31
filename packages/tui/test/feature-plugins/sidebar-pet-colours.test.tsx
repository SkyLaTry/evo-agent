/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { PET_AVATAR_PRESETS, resolvePetColor } from "../../src/feature-plugins/sidebar/pet-colours"
import { SidebarPetView } from "../../src/feature-plugins/sidebar/pet"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"



test("resolves preset names, the default word, and custom hexes", () => {
  expect(resolvePetColor("mint")).toEqual({ hex: "#98FF98", name: "Mint" })
  expect(resolvePetColor("  DARK RED ")).toEqual({ hex: "#8B0000", name: "Dark red" })
  expect(resolvePetColor("default")).toEqual({ hex: "", name: "Default green" })
  expect(resolvePetColor("#00ff41")).toEqual({ hex: "#00ff41", name: undefined })
  expect(resolvePetColor("ff69b4")).toEqual({ hex: "#ff69b4", name: undefined })
  expect(resolvePetColor("")).toBeUndefined()
  expect(resolvePetColor("nope")).toBeUndefined()
})

test("presets stay searchable with unique hexes", () => {
  expect(PET_AVATAR_PRESETS.length).toBeGreaterThanOrEqual(85)
  expect(new Set(PET_AVATAR_PRESETS.map((preset) => preset.hex.toLowerCase())).size).toBe(PET_AVATAR_PRESETS.length)
})

function context() {
  const color = RGBA.fromInts(200, 200, 200)
  return {
    theme: {
      text: { base: color, muted: color, feedback: { warning: { base: color } } },
      border: { base: color },
    },
    data: {
      session: {
        get: () => ({ id: "s", location: { directory: "/w" } }),
        status: () => "idle",
        permission: { list: () => [] },
        form: { list: () => [] },
      },
      job: { list: () => [] },
    },
  } as unknown as Context
}

test("pet colour prop overrides the brand tint on the sprite", async () => {
  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarPetView
        context={context()}
        sessionID="s"
        enabled
        animations={false}
        height={40}
        mode="dark"
        colour="#FF00FF"
      />
      </ConfigProvider>
    ),
    { width: 38, height: 12 },
  )
  try {
    await app.renderOnce()
    const spans = app.captureSpans().lines.flatMap((line) => line.spans)
    const painted = spans.filter((span) => span.text.includes("▐") || span.text.includes("█"))
    expect(painted.length > 0).toBe(true)
    expect(painted.some((span) => span.fg.toInts().slice(0, 3).join() === "255,0,255")).toBe(true)
  } finally {
    app.renderer.destroy()
  }
})
