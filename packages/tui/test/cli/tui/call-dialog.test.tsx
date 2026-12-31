import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

test("/call opens the setup submenu when no wake word is configured", async () => {
  const session = {
    id: "ses_call_dialog",
    title: "Call dialog check",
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
    id: "msg_call",
    type: "assistant",
    sessionID: session.id,
    agent: "build",
    model: { providerID: "provider", id: "first" },
    tokens: { input: 1_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    content: [{ type: "text", text: "hello" }],
    time: { created: 1_000, completed: 2_000 },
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
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [assistant], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })

  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("hello") && frame.includes("JEPA"))
    await setup.mockInput.typeText("/call")
    await setup.waitForFrame((frame) => frame.includes("/call"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame(
      (frame) => frame.includes("Wake word") && frame.includes("Microphone") && frame.includes("Status check"),
    )
    expect(setup.captureCharFrame()).toContain("Persist call")
  } finally {
    setup.renderer.destroy()
  }
})
