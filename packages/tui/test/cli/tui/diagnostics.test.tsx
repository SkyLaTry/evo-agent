import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_diagnostics",
  title: "Diagnostics",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  cost: 2.5,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

const reply = {
  id: "msg_reply",
  type: "assistant",
  agent: "build",
  model: { providerID: "provider", id: "first" },
  time: { created: 1, completed: 2 },
  finish: "stop",
  tokens: { input: 1_000, output: 200, reasoning: 50, cache: { read: 400, write: 10 } },
  content: [{ type: "text", text: "Done" }],
}

test("/cost and /memory open the combined diagnostics views", async () => {
  const setup = await createAppFixture({
    width: 110,
    height: 34,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`)
        return json({ data: [reply, { type: "user", id: "msg_ask", text: "Go", time: { created: 0 } }], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/cost")
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Diagnostics") && frame.includes("$2.50") && frame.includes("By model"))
  expect(setup.captureCharFrame()).toContain("1,660 tokens")

  setup.mockInput.pressKey("3")
  await setup.waitForFrame((frame) => frame.includes("Memory workspace") && frame.includes("Skills"))
  expect(setup.captureCharFrame()).toContain(".config/evo/skills")

  setup.mockInput.pressKey("1")
  await setup.waitForFrame((frame) => frame.includes("EVO") && frame.includes("provider"))
  setup.renderer.destroy()
})
