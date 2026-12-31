import { expect, test } from "bun:test"
import type { SessionMetadata } from "@opencode/client"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

test("clicking the sidebar RLM block toggles evo.rlm on the session", async () => {
  const saved: Array<Record<string, unknown>> = []
  let metadata: SessionMetadata = {}
  let sequence = 0
  let setupRef: Awaited<ReturnType<typeof createAppFixture>> | undefined
  const session = {
    id: "ses_rlm_sidebar",
    title: "RLM sidebar",
    projectID: "proj_test",
    location: { directory },
    agent: "build",
    model: { providerID: "provider", id: "first" },
    metadata,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const assistant = {
    id: "msg_rlm",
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
      if (request.method === "PATCH" && url.pathname === `/api/session/${session.id}`) {
        const body = (await request.json()) as { metadata?: SessionMetadata }
        saved.push(body.metadata ?? {})
        metadata = body.metadata ?? {}
        sequence++
        setupRef?.events.emit({
          id: `evt_rlm_${sequence}`,
          created: sequence,
          type: "session.metadata.updated",
          durable: { aggregateID: session.id, seq: sequence, version: 1 },
          data: { sessionID: session.id, metadata },
        })
        return new Response(null, { status: 204 })
      }
      if (request.method === "PATCH" || request.method === "POST") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/session") return json({ data: [{ ...session, metadata }], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: { ...session, metadata } })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [assistant], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
  setupRef = setup

  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("OFF · /rlm"))

    const clickSidebarRlm = async (text: string) => {
      const lines = setup.captureCharFrame().split("\n")
      const row = lines.findIndex((line) => line.includes(text))
      expect(row).toBeGreaterThanOrEqual(0)
      await setup.mockMouse.click(lines[row]!.indexOf(text) + 2, row)
    }

    await clickSidebarRlm("OFF · /rlm")
    await setup.waitFor(() => saved.length >= 1)
    expect(saved[0]).toEqual({ "evo.rlm": true })
    await setup.waitForFrame(
      (frame) => frame.includes("ON · Code Mode REPL") && frame.includes("state survives across calls"),
    )

    await clickSidebarRlm("ON · Code Mode REPL")
    await setup.waitFor(() => saved.length >= 2)
    expect(saved[1]).toEqual({ "evo.rlm": false })
    await setup.waitForFrame((frame) => frame.includes("OFF · /rlm"))
  } finally {
    setup.renderer.destroy()
  }
})
