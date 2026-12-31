import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_refine_proposal",
  title: "Refine",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

type RpcBody = { input?: { scope?: string; baseline?: string; proposal?: { summary?: string } } }

test("/refine proposes edits and applies the approved proposal", async () => {
  let proposed: RpcBody | undefined
  let applied: RpcBody | undefined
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
        proposed = (await request.json()) as RpcBody
        return json({
          output: {
            baseline: "baseline-digest",
            proposal: {
              summary: "Remember tabs",
              rationale: "The user asked twice",
              expectedOutcome: "Tabs by default",
              scope: "local",
              edits: [
                {
                  action: "create",
                  kind: "memory",
                  title: "Tabs",
                  content: "Use tabs",
                  reason: "asked twice",
                },
              ],
            },
          },
        })
      }
      if (request.method === "POST" && url.pathname === "/api/rpc/evo.harness/apply") {
        applied = (await request.json()) as RpcBody
        return json({
          output: {
            id: "refine_1",
            scope: "local",
            trigger: "manual",
            created_at: "2026-01-01T00:00:00.000Z",
            edits: [],
          },
        })
      }
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/refine ")
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Refine proposal") && frame.includes("Remember tabs"))
  expect(proposed?.input?.scope).toBe("local")
  expect(setup.captureCharFrame()).toContain("Use tabs")

  setup.mockInput.pressKey("a")
  for (let attempt = 0; attempt < 100 && applied === undefined; attempt++) await Bun.sleep(25)
  expect(applied?.input?.baseline).toBe("baseline-digest")
  expect(applied?.input?.proposal?.summary).toBe("Remember tabs")
  setup.renderer.destroy()
})
