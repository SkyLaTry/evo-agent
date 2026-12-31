import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_restore",
  title: "Restore probe",
  projectID: "proj_test",
  location: { directory },
  agent: "general",
  model: { providerID: "provider", id: "second" },
  metadata: {},
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

const general = { ...agent("general"), mode: "subagent" as const }

function fetchFor() {
  return async (url: URL, request: Request) => {
    const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
    if (request.method === "PATCH" || request.method === "POST") return new Response(null, { status: 204 })
    if (url.pathname === "/api/location") return json(location)
    if (url.pathname === "/api/agent") return json({ location, data: [agent("build"), general] })
    if (url.pathname === "/api/model") return json({ location, data: [model("first"), model("second")] })
    if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
    if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
    if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
    if (url.pathname === `/api/session/${session.id}/message`)
      return json({
        data: [
          {
            id: "msg_restore",
            type: "assistant",
            sessionID: session.id,
            agent: "general",
            model: { providerID: "provider", id: "second" },
            tokens: { input: 600_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            cost: 0,
            content: [{ type: "text", text: "hello" }],
            time: { created: 1_000, completed: 2_000 },
          },
        ],
        cursor: {},
      })
    if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
    return undefined
  }
}

test("reopening a subagent-agent session restores its durable model, not the default", async () => {
  const setup = await createAppFixture({
    width: 160,
    height: 40,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: fetchFor(),
  })
  try {
    await setup.ready
    // Prompt meta shows the session's own model (second), not the fallback (first).
    await setup.waitForFrame((frame) => frame.includes("second"))
    expect(setup.captureCharFrame()).toContain("second")
    // Sidebar context percent is against the session model's window
    // (second: 10,000 tokens of context -> the 600k session saturates it),
    // while the first model's identical limit would look the same; the
    // prompt-meta assertion above is the discriminating one.
  } finally {
    setup.renderer.destroy()
  }
})

test("session layout stays usable from strip width to wide", async () => {
  for (const width of [44, 70, 100, 160, 220]) {
    const setup = await createAppFixture({
      width,
      height: 30,
      config: { animations: false, tabs: { mode: "off" } },
      args: { sessionID: session.id },
      fetch: fetchFor(),
    })
    try {
      await setup.ready
      await setup.waitForFrame((frame) => frame.includes("Build ·"))
      const frame = setup.captureCharFrame()
      // Shortcut hints shed at strip widths; the prompt meta always renders.
      if (width >= 70) expect(frame).toContain("commands")
      if (width >= 160) expect(frame).toContain("Context")
    } finally {
      setup.renderer.destroy()
    }
  }
})
