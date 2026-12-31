import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_refine",
  title: "Refine",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

type ProposalInput = { sessionID?: string; scope?: string; instructions?: string }

test("/refine proposes in the requested scope with the user's instructions", async () => {
  const calls: ProposalInput[] = []
  const setup = await createAppFixture({
    width: 110,
    height: 34,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
      if (request.method === "POST" && url.pathname === "/api/rpc/evo.harness/propose") {
        const body = (await request.json()) as { input?: ProposalInput }
        calls.push(body.input ?? {})
        return json({
          output: {
            baseline: "digest",
            proposal: {
              summary: "Nothing to change",
              rationale: "No evidence",
              expectedOutcome: "None",
              scope: body.input?.scope ?? "local",
              edits: [],
            },
          },
        })
      }
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/refine --global keep the test command")
  setup.mockInput.pressEnter()
  for (let attempt = 0; attempt < 100 && calls.length === 0; attempt++) await Bun.sleep(25)
  expect(calls[0]).toMatchObject({ sessionID: session.id, scope: "global", instructions: "keep the test command" })
  setup.renderer.destroy()
})
