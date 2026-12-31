import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_jobs_dialog",
  title: "Jobs",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

test("/jobs groups live jobs by the session that started them", async () => {
  const started = Date.now()
  const setup = await createAppFixture({
    width: 110,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
      if (url.pathname === "/api/experimental/job")
        return json({
          data: [
            {
              kind: "codemode",
              id: "job_script",
              sessionID: session.id,
              status: "running",
              title: "Index docs",
              time: { started },
              progress: { progress: 1, total: 2, message: "Embedding" },
            },
            {
              kind: "subagent",
              id: "job_agent",
              sessionID: session.id,
              status: "running",
              childSessionID: "ses_child",
              agent: "explore",
              description: "Audit tests",
              time: { started },
            },
            {
              kind: "codemode",
              id: "job_child",
              sessionID: "ses_child",
              status: "running",
              title: "Child task",
              time: { started },
            },
          ],
        })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/jobs")
  setup.mockInput.pressEnter()
  await setup.waitForFrame(
    (frame) =>
      frame.includes("Script · Index docs") &&
      frame.includes("Explore · Audit tests") &&
      frame.includes("└─ Script · Child task"),
  )
  const frame = setup.captureCharFrame()
  expect(frame).toContain("Background jobs")
  expect(frame).toContain("Jobs")
  expect(frame).toContain("50% · Embedding")
  setup.renderer.destroy()
})
