/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"


import {
  PET_MIN_HEIGHT,
  PET_ROWS,
  PET_ROWS_MIRRORED,
  SidebarPetView,
  petBlink,
  petBobUp,
  petEarTwitch,
  petEmote,
  petPhaseStep,
  petPose,
  petShownPose,
  petSleeping,
  petState,
  petStep,
} from "../../src/feature-plugins/sidebar/pet"

function context(options?: { running?: boolean; jobs?: number; permissions?: number; forms?: number }) {
  const color = RGBA.fromInts(200, 200, 200)
  return {
    theme: {
      text: {
        base: color,
        muted: color,
        feedback: { warning: { base: color } },
      },
      border: { base: color },
    },
    data: {
      session: {
        get: () => ({ id: "session", location: { directory: "/workspace" } }),
        status: () => (options?.running ? "running" : "idle"),
        permission: {
          list: () => Array.from({ length: options?.permissions ?? 0 }, (_, index) => ({ id: `${index}` })),
        },
        form: { list: () => Array.from({ length: options?.forms ?? 0 }, (_, index) => ({ id: `${index}` })) },
      },
      job: {
        list: () =>
          Array.from({ length: options?.jobs ?? 0 }, (_, index) => ({
            kind: "codemode",
            id: `job_${index}`,
            sessionID: "session",
            status: "running",
            title: "Index docs",
            time: { started: Date.now() },
            progress: { progress: 1, total: 2, message: "Embedding" },
          })),
      },
    },
  } as unknown as Context
}

async function render(input: Context, options?: { enabled?: boolean; height?: number; animations?: boolean }) {
  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarPetView
        context={input}
        sessionID="session"
        enabled={options?.enabled ?? true}
        animations={options?.animations ?? false}
        height={options?.height ?? PET_MIN_HEIGHT + 8}
        mode="dark"
      />
      </ConfigProvider>
    ),
    { width: 40, height: 14 },
  )
  await app.renderOnce()
  return app
}

test("pet state prefers waiting over working over speaking over idle", () => {
  expect(petState({ permissions: 0, forms: 0, running: false })).toBe("idle")
  expect(petState({ permissions: 0, forms: 0, running: true })).toBe("working")
  expect(petState({ permissions: 1, forms: 0, running: true })).toBe("waiting")
  expect(petState({ permissions: 0, forms: 1, running: false })).toBe("waiting")
  // Speech decorates an idle session; session truth outranks it.
  expect(petState({ permissions: 0, forms: 0, running: false, speaking: true })).toBe("speaking")
  expect(petState({ permissions: 0, forms: 0, running: true, speaking: true })).toBe("working")
  expect(petState({ permissions: 1, forms: 0, running: false, speaking: true })).toBe("waiting")
})

test("pet art is uniformly sized and content-centered in both facings", () => {
  for (const rows of [PET_ROWS, PET_ROWS_MIRRORED]) {
    expect(rows).toHaveLength(6)
    // Normalized to one shared canvas: every row the same width, content
    // centered on the same column in both facings so switching never jumps.
    expect(new Set(rows.map((row) => row.length)).size).toBe(1)
    const cols = rows.flatMap((row) => [...row].map((char, index) => (char !== " " ? index : -1)).filter((i) => i >= 0))
    expect((Math.min(...cols) + Math.max(...cols)) / 2).toBe(rows[0]!.length / 2 - 0.5)
    // Air = patrol range + 1 per side keeps the patrol AND the ear-trail
    // clip-free (the +1 column absorbs the ears facing away from the walk).
    expect(Math.min(...cols)).toBeGreaterThanOrEqual(3)
    expect(Math.max(...cols)).toBeLessThanOrEqual(rows[0]!.length - 4)
  }
})

test("one idle cycle of ticks advances a full loop, busy loops faster", () => {
  const idleTicks = Math.round((Math.PI * 2) / petPhaseStep("idle"))
  expect(Math.abs(idleTicks * petPhaseStep("idle") - Math.PI * 2)).toBeLessThan(petPhaseStep("idle"))
  expect(petPhaseStep("working")).toBeGreaterThan(petPhaseStep("idle") * 5)
})

test("idle pose turns first, patrols ±4, trails the ears opposite the walk, and rests at the left extreme", () => {
  const cycle = Math.PI * 2
  expect(petPose("idle", 0)).toEqual({ mirror: false, pose: -4, earTrail: 0 })
  // At the start of the move-right segment the pet has already turned and the ears trail left.
  expect(petPose("idle", cycle * 0.24)).toEqual({ mirror: true, pose: -4, earTrail: -1 })
  expect(petPose("idle", cycle * 0.34).mirror).toBe(true)
  expect(petPose("idle", cycle * 0.34).pose).toBeCloseTo(1.5, 1)
  // Dwell-right keeps the right facing at the extreme, ears neutral.
  expect(petPose("idle", cycle * 0.5)).toEqual({ mirror: true, pose: 4, earTrail: 0 })
  // At the start of the walk back it has turned left again; ears trail right.
  expect(petPose("idle", cycle * 0.64)).toEqual({ mirror: false, pose: 4, earTrail: 1 })
  // Past the move-left segment the pet rests at the left extreme.
  expect(petPose("idle", cycle * 0.9)).toEqual({ mirror: false, pose: -4, earTrail: 0 })
  // The offset is continuous: fine sampling never jumps more than a column.
  let previous = petPose("idle", 0).pose
  for (let step = 1; step <= 360; step++) {
    const pose = petPose("idle", (cycle * step) / 360).pose
    expect(Math.abs(pose - previous)).toBeLessThanOrEqual(0.25)
    previous = pose
  }
  // Waiting stays calm and narrow; its ears never trail (no walk).
  for (const phase of [0, 0.7, 1.9, 3.3, 5.1]) {
    const waiting = petPose("waiting", phase)
    expect(waiting.mirror).toBe(false)
    expect(Math.abs(waiting.pose)).toBeLessThanOrEqual(0.8)
    expect(waiting.earTrail).toBe(0)
  }
})

test("working sways between walk episodes that patrol the full range with ears trailing", () => {
  const period = Math.PI * 2 * 7
  // Outside the first episode window the pet sways within ±2, no mirroring, no ear trail.
  const calm = petPose("working", 20)
  expect(calm.mirror).toBe(false)
  expect(Math.abs(calm.pose)).toBeLessThanOrEqual(2)
  expect(calm.earTrail).toBe(0)
  // Sample a full period: episodes reach the patrol range, and the ear
  // trail always opposes the direction of travel.
  let maxAbs = 0
  let walkedSamples = 0
  let trailConsistent = true
  let previous = petPose("working", 0)
  for (let step = 1; step <= 720; step++) {
    const pose = petPose("working", (period * step) / 720)
    maxAbs = Math.max(maxAbs, Math.abs(pose.pose))
    if (Math.abs(pose.pose) > 2) walkedSamples++
    if (pose.earTrail !== 0) {
      if (pose.pose > previous.pose + 0.01 && pose.earTrail !== -1) trailConsistent = false
      if (pose.pose < previous.pose - 0.01 && pose.earTrail !== 1) trailConsistent = false
    }
    previous = pose
  }
  expect(maxAbs).toBe(4)
  expect(walkedSamples).toBeGreaterThan(0)
  expect(trailConsistent).toBe(true)
})

test("bob is walk-synced and blink is intermittent, not metronomic", () => {
  const cycle = Math.PI * 2
  // Dwelling: still (outside the rare hop window).
  expect(petBobUp("idle", 0, 5_000)).toBe(false)
  // First step of the move-right segment: raised; second step: down.
  expect(petBobUp("idle", cycle * 0.27, 5_000)).toBe(true)
  expect(petBobUp("idle", cycle * 0.35, 5_000)).toBe(false)
  // Working outside an episode nods on its own cadence…
  expect(petBobUp("working", 20, 100)).toBe(true)
  expect(petBobUp("working", 20, 500)).toBe(false)
  // …and walk-bobs inside one, in step with the feet stride.
  expect(petBobUp("working", 3, 0)).toBe(true)
  expect(petBobUp("working", 6, 0)).toBe(false)
  // Blink fires sometimes, briefly, across a minute of samples.
  const samples = Array.from({ length: 600 }, (_, i) => petBlink(i * 100))
  expect(samples.some(Boolean)).toBe(true)
  expect(samples.filter(Boolean).length / samples.length).toBeLessThan(0.1)
})

test("feet stride alternates with the walk and the displayed pose glides", () => {
  const cycle = Math.PI * 2
  // Dwelling: feet still; first step forward, second step back.
  expect(petStep("idle", cycle * 0.1)).toBe(0)
  expect(petStep("idle", cycle * 0.27)).toBe(1)
  expect(petStep("idle", cycle * 0.35)).toBe(-1)
  // Walking back reverses the stride.
  expect(petStep("idle", cycle * 0.67)).toBe(-1)
  expect(petStep("idle", cycle * 0.75)).toBe(1)
  // Working strides only inside walk episodes: dwell still, move steps alternate.
  expect(petStep("working", 1)).toBe(0)
  expect(petStep("working", 3)).toBe(1)
  expect(petStep("working", 6)).toBe(-1)
  expect(petStep("working", 20)).toBe(0)
  // The glide never overshoots and never moves faster than the cap.
  expect(petShownPose(0, -3, 0.75)).toBe(-0.75)
  expect(petShownPose(-0.75, -3, 0.75)).toBe(-1.5)
  expect(petShownPose(-2.9, -3, 0.75)).toBe(-3)
  expect(petShownPose(2, -2, 0.75)).toBe(1.25)
})

test("night sleep, ear twitch and emote bubbles follow the wall clock", () => {
  // Sleep window: local hours 23..07.
  expect(petSleeping(new Date(2026, 0, 5, 23, 30).getTime())).toBe(true)
  expect(petSleeping(new Date(2026, 0, 5, 3, 0).getTime())).toBe(true)
  expect(petSleeping(new Date(2026, 0, 5, 6, 59).getTime())).toBe(true)
  expect(petSleeping(new Date(2026, 0, 5, 7, 0).getTime())).toBe(false)
  expect(petSleeping(new Date(2026, 0, 5, 12, 0).getTime())).toBe(false)
  expect(petSleeping(new Date(2026, 0, 5, 22, 59).getTime())).toBe(false)
  // Twitch fires briefly and rarely, never continuously.
  const twitches = Array.from({ length: 140 }, (_, i) => petEarTwitch(i * 100))
  expect(twitches.some((value) => value !== 0)).toBe(true)
  expect(twitches.filter((value) => value !== 0).length).toBeLessThan(20)
  // Emotes: idle day pets dream of ♪/♥, a waiting pet asks "?", working
  // stays quiet, and a sleeping pet sighs "z" — opacity always in [0, 1].
  const idle = Array.from({ length: 200 }, (_, i) => petEmote("idle", i * 500))
  expect(idle.some((bubble) => bubble !== null)).toBe(true)
  expect(idle.every((bubble) => bubble === null || bubble.text === "♪" || bubble.text === "♥")).toBe(true)
  expect(idle.every((bubble) => bubble === null || (bubble.opacity >= 0 && bubble.opacity <= 1))).toBe(true)
  const waiting = Array.from({ length: 200 }, (_, i) => petEmote("waiting", i * 500))
  expect(waiting.some((bubble) => bubble !== null)).toBe(true)
  expect(waiting.every((bubble) => bubble === null || bubble.text === "?")).toBe(true)
  expect(Array.from({ length: 200 }, (_, i) => petEmote("working", i * 500)).every((bubble) => bubble === null)).toBe(true)
  // Speaking shows a steady speaker bubble — no fade window, it rides the speech.
  expect(Array.from({ length: 200 }, (_, i) => petEmote("speaking", i * 500)).every((bubble) => bubble?.text === "🔊" && bubble?.opacity === 1)).toBe(true)
  const asleep = Array.from({ length: 200 }, (_, i) => petEmote("idle", i * 500, true))
  expect(asleep.some((bubble) => bubble !== null)).toBe(true)
  expect(asleep.every((bubble) => bubble === null || bubble.text === "z")).toBe(true)
})

test("the canvas air keeps every glyph on-canvas at the worst pose and ear shift", () => {
  // Derive the patrol range from the pose contract itself.
  let range = 0
  for (let step = 0; step < 360; step++) {
    range = Math.max(range, Math.abs(petPose("idle", (Math.PI * 2 * step) / 360).pose))
  }
  expect(range).toBe(4)
  for (const rows of [PET_ROWS, PET_ROWS_MIRRORED]) {
    const width = rows[0]!.length
    let min = Infinity
    let max = -1
    for (const row of rows) {
      const first = row.search(/\S/)
      const last = row.length - 1 - [...row].reverse().findIndex((value) => value !== " ")
      if (first >= 0) {
        min = Math.min(min, first)
        max = Math.max(max, last)
      }
    }
    // Worst shift = pose extreme + ear trail; the air invariant (range + 1) absorbs it.
    expect(min - (range + 1)).toBeGreaterThanOrEqual(0)
    expect(max + (range + 1)).toBeLessThanOrEqual(width - 1)
  }
})

test("pet shows its idle frame and line when enabled with room", async () => {
  const app = await render(context())
  try {
    const frame = app.captureCharFrame()
    // The heading is a bare rule now: no "Pet" label, but the section still shows.
    expect(frame).not.toContain("Pet")
    expect(frame).toContain("▐▛██▜▌")
    expect(frame).toContain("by your side")
  } finally {
    app.renderer.destroy()
  }
})

test("pet reacts to running work and waiting questions", async () => {
  const working = await render(context({ running: true }))
  try {
    const frame = working.captureCharFrame()
    expect(frame).toContain("working on it")
    expect(frame).toContain("▐▛██▜▌")
  } finally {
    working.renderer.destroy()
  }

  const waiting = await render(context({ forms: 1 }))
  try {
    const frame = waiting.captureCharFrame()
    expect(frame).toContain("needs you")
  } finally {
    waiting.renderer.destroy()
  }
})

test("pet stays hidden when disabled or the terminal is too short", async () => {
  const disabled = await render(context(), { enabled: false })
  try {
    expect(disabled.captureCharFrame()).not.toContain("Pet")
  } finally {
    disabled.renderer.destroy()
  }

  const short = await render(context(), { height: PET_MIN_HEIGHT - 1 })
  try {
    expect(short.captureCharFrame()).not.toContain("Pet")
  } finally {
    short.renderer.destroy()
  }
})
