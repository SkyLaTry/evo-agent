/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { SidebarActivity } from "../../src/feature-plugins/sidebar/activity"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"



function context(options?: { running?: boolean; jobs?: number; permissions?: number; messages?: unknown[] }) {
  const color = RGBA.fromInts(200, 200, 200)
  return {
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
        get: () => ({ id: "session", location: { directory: "/workspace" } }),
        status: () => (options?.running ? "running" : "idle"),
        family: () => ["session"],
        message: { list: () => options?.messages ?? [] },
        permission: { list: () => Array.from({ length: options?.permissions ?? 0 }, (_, index) => ({ id: `${index}` })) },
        form: { list: () => [] },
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
      shell: { list: () => [] },
    },
  } as unknown as Context
}

test("sidebar activity shows live work and disappears when idle", async () => {
  const setup = await testRender(
    () => <ConfigProvider config={createTuiResolvedConfig()}><SidebarActivity context={context({ running: true, jobs: 1, permissions: 1 })} sessionID="session" /></ConfigProvider>,
    { width: 40, height: 6 },
  )
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Activity")
    expect(frame).toContain("working")
    expect(frame).toContain("Script · Index docs")
    expect(frame).toContain("50% · Embedding")
    expect(frame).toContain("1 permission waiting")
  } finally {
    setup.renderer.destroy()
  }
})

test("sidebar activity tps follows the in-flight step's rolling generation rate", async () => {
  const started = Date.now()
  const liveMessage: { id: string; type: string; time: { created: number; firstToken: number }; content: { type: string; text: string }[] } = {
    id: "m2",
    type: "assistant",
    time: { created: started - 2000, firstToken: started - 1000 },
    // Realistic in-flight step: provider usage (`tokens`) is only recorded
    // when the step ends, so only streamed content exists.
    content: [{ type: "text", text: "x".repeat(40) }],
  }
  const setup = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarActivity
        context={context({
          running: true,
          messages: [{ id: "m1", type: "user", time: { created: started - 3000 } }, liveMessage],
        })}
        sessionID="session"
      />
      </ConfigProvider>
    ),
    { width: 40, height: 4 },
  )
  const rate = (frame: string) => {
    const parsed = Number(frame.match(/(\d+\.\d) tps/)?.[1])
    return Number.isFinite(parsed) ? parsed : undefined
  }
  try {
    // More content lands while the step streams: the rolling rate must
    // appear and rise with the generation, not sit on a fixed estimate.
    liveMessage.content[0]!.text = "x".repeat(1600)
    const deadline = Date.now() + 3000
    let first: number | undefined
    while (Date.now() < deadline && first === undefined) {
      await Bun.sleep(120)
      await setup.renderOnce()
      first = rate(setup.captureCharFrame())
    }
    expect(first).toBeGreaterThan(0)
    const initial = first!
    liveMessage.content[0]!.text = "x".repeat(6400)
    let latest = initial
    while (Date.now() < deadline && latest <= initial) {
      await Bun.sleep(120)
      await setup.renderOnce()
      const parsed = rate(setup.captureCharFrame())
      if (parsed !== undefined) latest = parsed
    }
    expect(latest).toBeGreaterThan(first!)
  } finally {
    setup.renderer.destroy()
  }
})

test("sidebar activity shows no tps before the first token streams", async () => {
  const now = Date.now()
  const setup = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarActivity
        context={context({
          running: true,
          messages: [
            { id: "m1", type: "user", time: { created: now - 3000 } },
            {
              id: "m2",
              type: "assistant",
              time: { created: now - 2000, firstToken: now - 1000 },
              content: [],
            },
          ],
        })}
        sessionID="session"
      />
      </ConfigProvider>
    ),
    { width: 40, height: 4 },
  )
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("working")
    expect(frame).not.toContain("tps")
  } finally {
    setup.renderer.destroy()
  }
})

test("sidebar activity does not replay a completed step's settled rate as live tps", async () => {
  const now = Date.now()
  const setup = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
      <SidebarActivity
        context={context({
          running: true,
          messages: [
            { id: "m1", type: "user", time: { created: now - 60_000 } },
            {
              id: "m2",
              type: "assistant",
              time: { created: now - 50_000, firstToken: now - 49_000, streamed: now - 47_000, completed: now - 46_000 },
              tokens: { output: 500, reasoning: 0 },
            },
          ],
        })}
        sessionID="session"
      />
      </ConfigProvider>
    ),
    { width: 40, height: 4 },
  )
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("working")
    // The step finished long ago; its settled rate must not pose as live.
    expect(frame).not.toContain("tps")
  } finally {
    setup.renderer.destroy()
  }
})

test("sidebar activity renders no placeholder when nothing is happening", async () => {
  const setup = await testRender(
    () => <ConfigProvider config={createTuiResolvedConfig()}><SidebarActivity context={context()} sessionID="session" /></ConfigProvider>,
    { width: 40, height: 3 },
  )
  try {
    await setup.renderOnce()
    expect(setup.captureCharFrame()).not.toContain("Activity")
  } finally {
    setup.renderer.destroy()
  }
})
