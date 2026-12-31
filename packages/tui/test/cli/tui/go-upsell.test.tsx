import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_free_limit",
  projectID: "proj_test",
  location: { directory },
  title: "Free limit",
  agent: "build",
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
}

const freeModel = {
  id: "big-pickle",
  providerID: "opencode",
  name: "Big Pickle",
  status: "active",
  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
  capabilities: { input: ["text"], output: ["text"], reasoning: false, toolCall: true, attachment: false },
  limit: { context: 200_000, output: 8_192 },
  variants: [],
  time: { released: 2 },
}

function mount(width: number, height: number) {
  return createAppFixture({
    width,
    height,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH" || request.method === "POST") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/model") return json({ location, data: [freeModel] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "opencode", name: "OpenCode Zen" }] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`)
        return json({
          data: [{ id: "user-1", type: "user", sessionID: session.id, text: "Refactor the parser", time: { created: 1 } }],
          cursor: {},
        })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
}

let sequence = 0

function emitFreeLimit(setup: Awaited<ReturnType<typeof mount>>, id: string) {
  sequence++
  setup.events.emit({
    id: `evt_${id}`,
    created: 10 + sequence,
    type: "session.step.failed",
    durable: { aggregateID: session.id, seq: sequence, version: 1 },
    data: {
      sessionID: session.id,
      assistantMessageID: id,
      error: { type: "provider.free-limit", message: "Free usage limit reached.", status: 429 },
    },
  })
}

async function dismiss(setup: Awaited<ReturnType<typeof mount>>) {
  setup.mockInput.pressArrow("left")
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => !frame.includes("Free limit reached"))
}

test("free-limit upsell shows full art layout at large size", async () => {
  const setup = await mount(170, 45)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Refactor the parser"))
    emitFreeLimit(setup, "msg_free_big")
    await setup.waitForFrame((frame) => frame.includes("Free limit reached"))
    const frame = setup.captureCharFrame()
    expect(frame).toContain("OpenCode Go gives you reliable access")
    expect(frame).toContain("subscribe")
    expect(frame).toContain("don't show again")
    await dismiss(setup)
  } finally {
    setup.renderer.destroy()
  }
})

test("free-limit upsell stays visible and usable at small size", async () => {
  const setup = await mount(44, 16)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Refactor the parser"))
    emitFreeLimit(setup, "msg_free_small")
    await setup.waitForFrame((frame) => frame.includes("Free limit reached"))
    const frame = setup.captureCharFrame()
    expect(frame).toContain("You've used today's free messages.")
    expect(frame).toContain("subscribe")
    await dismiss(setup)
  } finally {
    setup.renderer.destroy()
  }
})

test("a free-limit hit suppressed by an open dialog does not burn the daily showing", async () => {
  const raceSession = {
    ...session,
    model: { providerID: "provider", id: "first" },
    metadata: {},
  }
  const setup = await createAppFixture({
    width: 160,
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
      if (url.pathname === "/api/session") return json({ data: [raceSession], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: raceSession })
      if (url.pathname === `/api/session/${session.id}/message`)
        return json({
          data: [
            { id: "user-1", type: "user", sessionID: session.id, text: "Refactor the parser", time: { created: 1 } },
            {
              id: "msg_prior",
              type: "assistant",
              sessionID: session.id,
              agent: "build",
              model: { providerID: "provider", id: "first" },
              tokens: { input: 1_000, output: 500, reasoning: 100, cache: { read: 2_000, write: 100 } },
              cost: 0.42,
              content: [{ type: "text", text: "hello" }],
              time: { created: 1_000, firstToken: 1_200, streamed: 3_000, completed: 3_100 },
            },
          ],
          cursor: {},
        })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Context"))

    // Usage dialog open: the hit is suppressed, and must not consume the showing.
    const lines = setup.captureCharFrame().split("\n")
    const row = lines.findIndex((line) => line.includes("Context"))
    await setup.mockMouse.click(lines[row]!.indexOf("Context") + 2, row)
    await setup.waitForFrame((frame) => frame.includes("1,500 tokens"))
    emitFreeLimit(setup, "msg_free_suppressed")
    await Bun.sleep(400)
    await setup.renderOnce()
    expect(setup.captureCharFrame()).not.toContain("Free limit reached")

    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("1,500 tokens"))

    // The next hit offers the dialog normally.
    emitFreeLimit(setup, "msg_free_shown")
    await setup.waitForFrame((frame) => frame.includes("Free limit reached"))
    await dismiss(setup)
  } finally {
    setup.renderer.destroy()
  }
})
