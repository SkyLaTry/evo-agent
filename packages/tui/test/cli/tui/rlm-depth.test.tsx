import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_rlm_depth",
  title: "RLM depth",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  metadata: { "evo.rlm": true, "evo.rlm.depth": 5 },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

test("/rlm depth sets and clears the session subagent depth", async () => {
  const saved: Array<Record<string, unknown>> = []
  const setup = await createAppFixture({
    width: 110,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH" && url.pathname === `/api/session/${session.id}`) {
        const body = (await request.json()) as { metadata?: Record<string, unknown> }
        saved.push(body.metadata ?? {})
        return new Response(null, { status: 204 })
      }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/rlm depth 3")
  setup.mockInput.pressEnter()
  for (let attempt = 0; attempt < 100 && saved.length === 0; attempt++) await Bun.sleep(25)
  expect(saved[0]).toEqual({ "evo.rlm": true, "evo.rlm.depth": 3 })

  await setup.mockInput.typeText("/rlm depth default")
  setup.mockInput.pressEnter()
  for (let attempt = 0; attempt < 100 && saved.length === 1; attempt++) await Bun.sleep(25)
  expect(saved[1]).toEqual({ "evo.rlm": true })
  setup.renderer.destroy()
})
