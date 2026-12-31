import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_usage",
  title: "Usage popover",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  metadata: {},
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

const assistant = {
  id: "msg_usage",
  type: "assistant",
  sessionID: session.id,
  agent: "build",
  model: { providerID: "provider", id: "first" },
  tokens: { input: 1_000, output: 500, reasoning: 100, cache: { read: 2_000, write: 100 } },
  cost: 0.42,
  content: [{ type: "text", text: "hello" }],
  time: { created: 1_000, firstToken: 1_200, streamed: 3_000, completed: 3_100 },
}

function usageFixture(width: number) {
  return createAppFixture({
    width,
    height: 40,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH" || request.method === "POST") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/session/active") return json({ data: { [session.id]: { type: "running" } } })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [assistant], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
}

function findInFrame(frame: string, text: string) {
  const lines = frame.split("\n")
  const row = lines.findIndex((line) => line.includes(text))
  if (row < 0) return undefined
  return { row, col: lines[row]!.indexOf(text) }
}

test("escape closes the footer usage popover without hiding the indicator (running session)", async () => {
  const setup = await usageFixture(70)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("37%"))

    const spot = findInFrame(setup.captureCharFrame(), "37%")
    expect(spot).toBeDefined()
    await setup.mockMouse.moveTo(spot!.col, spot!.row)
    await setup.mockMouse.click(spot!.col, spot!.row)
    await setup.waitForFrame((frame) => frame.includes("Provider usage"))

    // While the session runs, Escape belongs to session.interrupt as well; the
    // popover's own layer must consume it so neither the popover latches open
    // nor the interrupt arm hides the readout.
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Provider usage"))
    expect(setup.captureCharFrame()).toContain("37%")

    // Growing docks the sidebar (context moves there); shrinking brings the
    // footer indicator back.
    setup.resize(160, 40)
    await setup.waitForFrame((frame) => frame.includes("Context"))
    setup.resize(70, 40)
    await setup.waitForFrame((frame) => frame.includes("37%"))
  } finally {
    setup.renderer.destroy()
  }
})

test("clicking the sidebar Context block opens the usage dialog", async () => {
  const setup = await usageFixture(160)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Context"))
    const spot = findInFrame(setup.captureCharFrame(), "Context")
    expect(spot).toBeDefined()
    await setup.mockMouse.click(spot!.col + 2, spot!.row)
    await setup.waitForFrame((frame) => frame.includes("1,500 tokens"))
  } finally {
    setup.renderer.destroy()
  }
})

test("the debug Tokens overlay shows the live generation speed while running", async () => {
  // In-flight step: no streamed/completed end. Streamed text deltas drive
  // the rolling live rate the way a real stream does.
  const liveAssistant = {
    ...assistant,
    tokens: { input: 1_000, output: 0, reasoning: 0, cache: { read: 2_000, write: 100 } },
    content: [{ type: "text", text: "hello" }],
    time: { created: Date.now() - 2_500, firstToken: Date.now() - 2_000 },
  }
  const setup = await createAppFixture({
    width: 170,
    height: 40,
    config: { animations: false, tabs: { mode: "off" }, debug: { turn_tokens: true } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH" || request.method === "POST") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/session/active") return json({ data: { [session.id]: { type: "running" } } })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [liveAssistant], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Tokens"))
    for (let i = 0; i < 3; i++) {
      setup.events.emit({
        id: `evt_live_delta_${i}`,
        created: Date.now(),
        type: "session.text.delta",
        data: { sessionID: session.id, assistantMessageID: liveAssistant.id, ordinal: 0, delta: "x".repeat(400) },
      } as never)
      await Bun.sleep(550)
    }
    await setup.waitForFrame((frame) => frame.includes("tok/s"))
  } finally {
    setup.renderer.destroy()
  }
})
