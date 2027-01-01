/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"
import type { Context } from "@opencode/plugin/tui/context"
import { Gauge, gaugeLevel, gaugeParts } from "../../src/component/gauge"
import { SidebarAgents } from "../../src/feature-plugins/sidebar/agents"

test("gaugeParts fills whole and eighth cells left to right", () => {
  expect(gaugeParts(0, 10)).toEqual({ on: "", off: "░".repeat(10) })
  expect(gaugeParts(100, 10)).toEqual({ on: "█".repeat(10), off: "" })
  expect(gaugeParts(50, 10)).toEqual({ on: "█████", off: "░".repeat(5) })
  expect(gaugeParts(25, 10)).toEqual({ on: "██▌", off: "░".repeat(7) })
  expect(Array.from(gaugeParts(1, 10).on).length).toBe(1)
  expect(gaugeParts(150, 10)).toEqual({ on: "█".repeat(10), off: "" })
  expect(gaugeParts(-5, 10)).toEqual({ on: "", off: "░".repeat(10) })
})

test("gaugeLevel follows Wayland-Core alert thresholds", () => {
  expect(gaugeLevel(0)).toBe("healthy")
  expect(gaugeLevel(49)).toBe("healthy")
  expect(gaugeLevel(50)).toBe("elevated")
  expect(gaugeLevel(79)).toBe("elevated")
  expect(gaugeLevel(80)).toBe("high")
  expect(gaugeLevel(94)).toBe("high")
  expect(gaugeLevel(95)).toBe("critical")
  expect(gaugeLevel(100)).toBe("critical")
})

test("Gauge renders a 20-cell bar", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const app = await testRender(
    () => <Gauge percent={50} width={20} filled={color} empty={color} />,
    { width: 30, height: 1 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("█".repeat(10) + "░".repeat(10))
  } finally {
    app.renderer.destroy()
  }
})

test("sidebar agents lists child sessions with status", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const context = {
    theme: {
      text: {
        base: color,
        muted: color,
        feedback: { info: { base: color }, success: { base: color }, warning: { base: color } },
      },
      border: { base: color },
    },
    data: {
      session: {
        family: () => ["session", "child1", "child2"],
        status: (id: string) => (id === "child1" ? "running" : "idle"),
        get: (id: string) =>
          id === "session"
            ? { id, title: "Parent session" }
            : {
                id,
                title: id === "child1" ? "@build subagent Audit tests" : "Research notes",
                parentID: "session",
                agent: id === "child1" ? "build" : undefined,
                time: { updated: Date.now(), created: Date.now() },
              },
      },
    },
    ui: { router: { navigate: () => {} } },
  } as unknown as Context
  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarAgents context={context} sessionID="session" /></ConfigProvider>, {
    width: 40,
    height: 8,
  })
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Agents")
    expect(frame).toContain("1 running")
    expect(frame).toContain("Build")
    expect(frame).toContain("Audit tests")
    expect(frame).toContain("Research notes")
  } finally {
    app.renderer.destroy()
  }
})

test("sidebar agents stays hidden without child sessions", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const context = {
    theme: { text: { base: color, muted: color } },
    data: { session: { family: () => ["session"] } },
    ui: { router: { navigate: () => {} } },
  } as unknown as Context
  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarAgents context={context} sessionID="session" /></ConfigProvider>, {
    width: 40,
    height: 4,
  })
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("Agents")
  } finally {
    app.renderer.destroy()
  }
})
