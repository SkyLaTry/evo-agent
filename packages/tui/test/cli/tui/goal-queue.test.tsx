import { expect, test } from "bun:test"
import { MouseButton } from "@opentui/core"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_goal_queue",
  title: "Goal queue check",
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
  id: "msg_goal",
  type: "assistant",
  sessionID: session.id,
  agent: "build",
  model: { providerID: "provider", id: "first" },
  tokens: { input: 1_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: 0,
  content: [{ type: "text", text: "hello" }],
  time: { created: 1_000, completed: 2_000 },
}

const queuedGoalItem = {
  id: "msg_goal_kickoff",
  sessionID: session.id,
  type: "synthetic" as const,
  delivery: "queue" as const,
  payload: {
    text: "Work toward this goal.",
    description: "Goal: Ship it",
    metadata: { source: "goal", goalID: "goal_1", queuedGoal: true },
  },
  time: { created: 3 },
}

function spot(frame: string, text: string, last = false) {
  const lines = frame.split("\n")
  const hits = lines.map((line, row) => ({ line, row })).filter(({ line }) => line.includes(text))
  const hit = last ? hits.at(-1) : hits[0]
  if (!hit) throw new Error(`text not in frame: ${text}`)
  return { x: hit.line.indexOf(text) + 1, y: hit.row }
}

function mount(inbox: unknown[], commands: unknown[], requests: { method: string; path: string }[] = []) {
  return createAppFixture({
    width: 120,
    height: 40,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      requests.push({ method: request.method, path: url.pathname })
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH" || request.method === "DELETE") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build"), agent("plan")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/command")
        return json({ location, data: [{ name: "goal", description: "keep working until an objective is met" }] })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [assistant], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: inbox })
      if (url.pathname === `/api/session/${session.id}/command` && request.method === "POST") {
        commands.push(await request.json())
        return new Response(null, { status: 204 })
      }
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      if (request.method === "POST") return new Response(null, { status: 204 })
      return undefined
    },
  })
}

test("a queued goal kickoff wears the gold [GOAL] badge while pending", async () => {
  const commands: unknown[] = []
  const requests: { method: string; path: string }[] = []
  const setup = await mount([queuedGoalItem], commands, requests)
  try {
    await setup.ready
    setup.events.emit({
      id: "evt_goal_enqueued",
      created: 30,
      type: "session.inbox.enqueued",
      durable: { aggregateID: session.id, seq: 30, version: 1 },
      data: { sessionID: session.id, inboxID: queuedGoalItem.id, item: queuedGoalItem },
    })
    await setup.waitForFrame((frame) => frame.includes("[GOAL]") && frame.includes("Goal: Ship it"))
    // Right-clicking the queued notice cancels the kickoff.
    const row = spot(setup.captureCharFrame(), "[GOAL] Goal: Ship it")
    await setup.mockMouse.click(row.x, row.y, MouseButton.RIGHT)
    for (let attempt = 0; attempt < 100 && !requests.some((r) => r.method === "DELETE"); attempt++)
      await Bun.sleep(25)
    expect(requests.some((r) => r.method === "DELETE" && r.path.includes(`/inbox/${queuedGoalItem.id}`))).toBe(true)
  } finally {
    setup.renderer.destroy()
  }
})

test("a queued goal appears in the queued dock and dialog, and right-click undoes it to the composer", async () => {
  const commands: unknown[] = []
  const requests: { method: string; path: string }[] = []
  const setup = await mount([queuedGoalItem], commands, requests)
  try {
    await setup.ready
    setup.events.emit({
      id: "evt_goal_enqueued",
      created: 30,
      type: "session.inbox.enqueued",
      durable: { aggregateID: session.id, seq: 30, version: 1 },
      data: { sessionID: session.id, inboxID: queuedGoalItem.id, item: queuedGoalItem },
    })
    // The synthetic kickoff counts in the queued dock like any queued prompt.
    await setup.waitForFrame((frame) => frame.includes("1 queued") && frame.includes("[GOAL]"))
    const dock = spot(setup.captureCharFrame(), "1 queued")
    await setup.mockMouse.click(dock.x, dock.y)
    await setup.waitForFrame((frame) => frame.includes("Queued prompts") && frame.includes("[GOAL] Goal: Ship it"))

    // Right-click undoes it: cancelled from the inbox, text back in the composer.
    // The dialog row is the "[GOAL] … 1 of 1" line (transcript/dock lines match too).
    const lines = setup.captureCharFrame().split("\n")
    const rowIdx = lines.findIndex((line) => line.includes("[GOAL]") && line.includes("1 of 1"))
    if (rowIdx < 0) throw new Error("dialog goal row not in frame")
    await setup.mockMouse.click(lines[rowIdx]!.indexOf("[GOAL]") + 1, rowIdx, MouseButton.RIGHT)
    for (let attempt = 0; attempt < 100 && !requests.some((r) => r.method === "DELETE"); attempt++)
      await Bun.sleep(25)
    expect(requests.some((r) => r.method === "DELETE" && r.path.includes(`/inbox/${queuedGoalItem.id}`))).toBe(true)
    await setup.waitForFrame((frame) => !frame.includes("Queued prompts"))
    await setup.waitForFrame((frame) => frame.includes("/goal Ship it"))
  } finally {
    setup.renderer.destroy()
  }
})

test("an attached queued goal lists by objective and undoes to /goal in the composer", async () => {
  const commands: unknown[] = []
  const requests: { method: string; path: string }[] = []
  const attached = {
    id: "msg_goal_attached",
    sessionID: session.id,
    type: "user" as const,
    delivery: "queue" as const,
    payload: {
      text: "A goal is now active for this session.\n\n<untrusted_objective>\nShip the attached thing\n</untrusted_objective>\n\nStart now.",
      metadata: { source: "goal", goalID: "goal_2", queuedGoal: true },
    },
    time: { created: 4 },
  }
  const setup = await mount([attached], commands, requests)
  try {
    await setup.ready
    setup.events.emit({
      id: "evt_goal_attached_enqueued",
      created: 40,
      type: "session.inbox.enqueued",
      durable: { aggregateID: session.id, seq: 40, version: 1 },
      data: { sessionID: session.id, inboxID: attached.id, item: attached },
    })
    // The queue list shows the objective under the badge, not the template.
    await setup.waitForFrame((frame) => frame.includes("1 queued") && frame.includes("[GOAL] Ship the attached thing"))
    const dock = spot(setup.captureCharFrame(), "1 queued")
    await setup.mockMouse.click(dock.x, dock.y)
    await setup.waitForFrame((frame) => frame.includes("[GOAL] Ship the attached thing"))
    const lines = setup.captureCharFrame().split("\n")
    const rowIdx = lines.findIndex((line) => line.includes("[GOAL] Ship the attached thing") && line.includes("1 of 1"))
    if (rowIdx < 0) throw new Error("dialog attached goal row not in frame")
    await setup.mockMouse.click(lines[rowIdx]!.indexOf("[GOAL]") + 1, rowIdx, MouseButton.RIGHT)
    for (let attempt = 0; attempt < 100 && !requests.some((r) => r.method === "DELETE"); attempt++)
      await Bun.sleep(25)
    expect(requests.some((r) => r.method === "DELETE" && r.path.includes(`/inbox/${attached.id}`))).toBe(true)
    await setup.waitForFrame((frame) => frame.includes("/goal Ship the attached thing"))
  } finally {
    setup.renderer.destroy()
  }
})

test("/goal while running offers run-now vs queue, and queue sends queue delivery", async () => {
  const commands: { name?: string; text?: string; delivery?: string }[] = []
  const setup = await mount([], commands)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("hello"))
    setup.events.emit({
      id: "evt_goal_started",
      created: 10,
      type: "session.execution.started",
      durable: { aggregateID: session.id, seq: 10, version: 1 },
      data: { sessionID: session.id },
    })
    await setup.waitForFrame((frame) => frame.includes("working"))

    // A previous test's undo may have stashed "/goal …" for this session id in
    // the shared in-process draft stash; start from an empty composer.
    setup.mockInput.pressKey("c", { ctrl: true })
    await setup.waitForFrame((frame) => !frame.includes("/goal Ship it"))
    await setup.mockInput.typeText("/goal Ship it")
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Run goal now") && frame.includes("Queue goal"))

    // Queue it: the command goes out with queue delivery.
    setup.mockInput.pressArrow("down")
    setup.mockInput.pressEnter()
    for (let attempt = 0; attempt < 100 && commands.length === 0; attempt++) await Bun.sleep(25)
    expect(commands[0]).toMatchObject({ name: "goal", text: "Ship it", delivery: "queue" })

    // Run now: the same input steers when the first option is chosen.
    await setup.mockInput.typeText("/goal Ship it again")
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Run goal now"))
    setup.mockInput.pressEnter()
    for (let attempt = 0; attempt < 100 && commands.length < 2; attempt++) await Bun.sleep(25)
    expect(commands[1]).toMatchObject({ name: "goal", text: "Ship it again", delivery: "steer" })

    // Escape cancels the choice and keeps the typed text for editing.
    await setup.mockInput.typeText("/goal Later")
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Run goal now"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Run goal now"))
    expect(setup.captureCharFrame()).toContain("/goal Later")
    expect(commands).toHaveLength(2)
  } finally {
    setup.renderer.destroy()
  }
})
