import { expect, test } from "bun:test"
import { createAppFixture } from "../fixture/app"
import { agent, model } from "../fixture/local"
import { directory, json } from "../fixture/tui-client"

const directoryRef = { directory }

function session() {
  return {
    id: "ses_plan_auto",
    title: "Plan auto",
    projectID: "proj_test",
    location: directoryRef,
    agent: "plan",
    model: { providerID: "provider", id: "first" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
}

const planMessage = {
  id: "msg_plan",
  type: "assistant",
  agent: "plan",
  model: { providerID: "provider", id: "first" },
  time: { created: 1, completed: 2 },
  finish: "stop",
  content: [{ type: "text", text: "Plan: add a parser and its tests." }],
}

async function mount(input: { switched: unknown[] }) {
  const info = session()
  const setup = await createAppFixture({
    width: 110,
    height: 34,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: info.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build"), agent("plan")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/session") return json({ data: [info], cursor: {} })
      if (url.pathname === `/api/session/${info.id}`) return json({ data: info })
      if (url.pathname === `/api/session/${info.id}/message`)
        return json({
          data: [planMessage, { type: "user", id: "msg_ask", text: "Make a plan", time: { created: 0 } }],
          cursor: {},
        })
      if (url.pathname === `/api/session/${info.id}/inbox`) return json({ data: [] })
      if (request.method === "POST" && url.pathname === `/api/session/${info.id}/agent`) {
        input.switched.push(await request.json())
        return new Response(null, { status: 204 })
      }
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })
  setup.events.emit({
    id: "evt_plan_done",
    created: 3,
    type: "session.execution.succeeded",
    durable: { aggregateID: info.id, seq: 1, version: 1 },
    data: { sessionID: info.id },
  })
  await setup.waitForFrame((frame) => frame.includes("Plan review") && frame.includes("Plan: add a parser and its tests."))
  return setup
}

test("a finished plan run opens review and approval switches to build with the plan", async () => {
  const switched: unknown[] = []
  const setup = await mount({ switched })
  try {
    setup.mockInput.pressKey("a")
    await setup.waitForFrame((frame) => frame.includes("Proceed with this plan:"))
    expect(switched).toEqual([{ agent: "build" }])
  } finally {
    setup.renderer.destroy()
  }
})

test("revising a plan keeps the plan agent and seeds the composer", async () => {
  const switched: unknown[] = []
  const setup = await mount({ switched })
  try {
    setup.mockInput.pressKey("r")
    await setup.waitForFrame((frame) => frame.includes("Revise the plan:"))
    expect(switched).toEqual([])
  } finally {
    setup.renderer.destroy()
  }
})
