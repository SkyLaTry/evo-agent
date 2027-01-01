/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { SidebarAgents } from "../../src/feature-plugins/sidebar/agents"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("sidebar agents shows running first, then newest finished, and counts the rest", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const sessions: Record<string, unknown> = {
    root: { id: "root", title: "Root", agent: "build", time: { created: 0, updated: 0 } },
  }
  const running = new Set(["run-1", "run-2", "run-3"])
  for (let i = 1; i <= 3; i++) {
    sessions[`run-${i}`] = {
      id: `run-${i}`,
      title: `Running task ${i}`,
      agent: "build",
      parentID: "root",
      time: { created: i, updated: 100 + i },
    }
  }
  const now = Date.now()
  for (let i = 1; i <= 10; i++) {
    sessions[`done-${i}`] = {
      id: `done-${i}`,
      title: `Finished task ${i}`,
      agent: "explore",
      parentID: "root",
      time: { created: now - (10 - i) * 1000, updated: now - (10 - i) * 1000 },
    }
  }
  const context = {
    theme: {
      border: { base: color },
      text: {
        base: color,
        muted: color,
        feedback: { warning: { base: color }, success: { base: color } },
      },
    },
    ui: { router: { navigate: () => {} } },
    data: {
      session: {
        family: (id: string) => (id === "root" ? Object.keys(sessions) : []),
        get: (id: string) => sessions[id],
        status: (id: string) => (running.has(id) ? "running" : "idle"),
      },
    },
  } as unknown as Context

  const app = await testRender(() => <ConfigProvider config={createTuiResolvedConfig()}><SidebarAgents context={context} sessionID="root" /></ConfigProvider>, { width: 60, height: 14 })
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    // All three running first.
    expect(frame).toContain("Running task 1")
    expect(frame).toContain("Running task 3")
    // Newest finished fill the remaining slots (6-row limit).
    expect(frame).toContain("Finished task 10")
    expect(frame).toContain("Finished task 9")
    expect(frame).toContain("Finished task 8")
    // Older finished children are pruned from the rail, counted instead.
    // (Trailing space: "Finished task 1 " must not match "Finished task 10".)
    expect(frame).not.toContain("Finished task 1 ")
    expect(frame).toContain("+7 more")
  } finally {
    app.renderer.destroy()
  }
})
