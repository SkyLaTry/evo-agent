import { expect, test } from "bun:test"
import { MouseButton } from "@opentui/core"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_queued_undo",
  title: "Queued undo check",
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
  id: "msg_undo",
  type: "assistant",
  sessionID: session.id,
  agent: "build",
  model: { providerID: "provider", id: "first" },
  tokens: { input: 1_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: 0,
  content: [{ type: "text", text: "hello" }],
  time: { created: 1_000, completed: 2_000 },
}

const queuedItem = {
  id: "msg_queued_prompt",
  sessionID: session.id,
  type: "user",
  delivery: "queue",
  payload: { text: "Queued follow-up" },
  time: { created: 3 },
}

const secondQueuedItem = {
  id: "msg_queued_second",
  sessionID: session.id,
  type: "user",
  delivery: "queue",
  payload: { text: "Second in queue" },
  time: { created: 4 },
}

function mount(requests: { method: string; path: string }[], inbox: unknown[] = [queuedItem]) {
  return createAppFixture({
    width: 120,
    height: 40,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      requests.push({ method: request.method, path: url.pathname })
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build"), agent("plan")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [assistant], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: inbox })
      if (url.pathname.endsWith("/permission")) return json({ data: [] })
      if (request.method === "POST" || request.method === "DELETE") return new Response(null, { status: 204 })
      return undefined
    },
  })
}

function spot(frame: string, text: string) {
  const lines = frame.split("\n")
  const row = lines.findIndex((line) => line.includes(text))
  if (row < 0) throw new Error(`text not in frame: ${text}`)
  return { x: lines[row]!.indexOf(text) + 1, y: row }
}

test("right-clicking a queued message in the transcript undoes it into the composer", async () => {
  const requests: { method: string; path: string }[] = []
  const setup = await mount(requests)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("Queued follow-up"))
    const { x, y } = spot(setup.captureCharFrame(), "Queued follow-up")
    await setup.mockMouse.click(x, y, MouseButton.RIGHT)
    await setup.waitForFrame((frame) => frame.includes("[agents]"))
    for (let attempt = 0; attempt < 100 && !requests.some((r) => r.path.includes("/inbox/")); attempt++)
      await Bun.sleep(25)
    expect(requests.some((r) => r.path.includes(`/inbox/${queuedItem.id}`))).toBe(true)
    // The prompt text is back in the composer input.
    await setup.waitForFrame((frame) => frame.split("Queued follow-up").length >= 2)
  } finally {
    setup.renderer.destroy()
  }
})

test("right-clicking a queued prompt in the queue dialog undoes it instead of steering", async () => {
  const requests: { method: string; path: string }[] = []
  const setup = await mount(requests)
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("1 queued"))
    const dock = spot(setup.captureCharFrame(), "1 queued")
    await setup.mockMouse.click(dock.x, dock.y)
    await setup.waitForFrame((frame) => frame.includes("Queued prompts"))
    const row = spot(setup.captureCharFrame(), "Queued follow-up")
    await setup.mockMouse.click(row.x, row.y, MouseButton.RIGHT)
    for (let attempt = 0; attempt < 100 && !requests.some((r) => r.path.includes("/inbox/")); attempt++)
      await Bun.sleep(25)
    expect(requests.some((r) => r.path.includes(`/inbox/${queuedItem.id}`))).toBe(true)
    await setup.waitForFrame((frame) => !frame.includes("Queued prompts"))
    await setup.waitForFrame((frame) => frame.split("Queued follow-up").length >= 2)
  } finally {
    setup.renderer.destroy()
  }
})

test("reordering in the queue dialog updates the rows in place", async () => {
  const requests: { method: string; path: string }[] = []
  const setup = await mount(requests, [queuedItem, secondQueuedItem])
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("2 queued"))
    const dock = spot(setup.captureCharFrame(), "2 queued")
    await setup.mockMouse.click(dock.x, dock.y)
    await setup.waitForFrame((frame) => frame.includes("Queued prompts") && frame.includes("Second in queue"))
    const order = (frame: string) =>
      frame.split("\n").filter((line) => line.includes("Queued follow-up") || line.includes("Second in queue"))
    const before = order(setup.captureCharFrame())
    expect(before[0]).toContain("Queued follow-up")

    // Move the first row down via its chevron; the server broadcast swaps the
    // client store order, and the still-open dialog must follow immediately.
    const chevron = spot(setup.captureCharFrame(), "[▼]")
    await setup.mockMouse.click(chevron.x, chevron.y)
    for (let attempt = 0; attempt < 100 && !requests.some((r) => r.path.includes("/reorder")); attempt++)
      await Bun.sleep(25)
    expect(requests.some((r) => r.path.includes(`/inbox/${queuedItem.id}/reorder`))).toBe(true)
    setup.events.emit({
      id: "evt_queued_reordered",
      created: 50,
      type: "session.inbox.reordered",
      durable: { aggregateID: session.id, seq: 50, version: 1 },
      data: { sessionID: session.id, inboxID: queuedItem.id, direction: "down" },
    })
    await setup.waitForFrame((frame) => {
      if (!frame.includes("Queued prompts")) return false
      const lines = order(frame)
      return lines[0]?.includes("Second in queue") ?? false
    })
  } finally {
    setup.renderer.destroy()
  }
})
