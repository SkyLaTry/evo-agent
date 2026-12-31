import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_plan_review",
  title: "Plan review",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}
const plan = {
  id: "msg_plan",
  type: "assistant",
  agent: "build",
  model: { providerID: "provider", id: "first" },
  time: { created: 1, completed: 2 },
  finish: "stop",
  content: [{ type: "text", text: "Plan: add a parser and tests." }],
}

test("/plan-review shows the plan and approves it into the composer", async () => {
  const switched: { agent?: string }[] = []
  const setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (request.method === "POST" && /^\/api\/session\/[^/]+\/agent$/.test(url.pathname))
        return request.json().then((body: { agent?: string }) => {
          switched.push(body)
          return new Response(null, { status: 204 })
        })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [plan], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })

    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/plan-review")
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Plan review") && frame.includes("Plan: add a parser and tests."))

  setup.mockInput.pressKey("a")
  for (let attempt = 0; attempt < 100 && switched.length === 0; attempt++) await Bun.sleep(50)
  expect(switched).toEqual([{ agent: "build" }])
  await setup.waitForFrame((frame) => frame.includes("Proceed with this plan:"))
  setup.renderer.destroy()
})
