import { expect, test } from "bun:test"
import { Jepa } from "@opencode/schema/jepa"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

function mount(metadata: Record<string, unknown>, withMessages = true) {
  const session = {
    id: "ses_jepa_sidebar",
    title: "Sidebar check",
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
    id: "msg_jepa",
    type: "assistant",
    sessionID: session.id,
    agent: "build",
    model: { providerID: "provider", id: "first" },
    tokens: { input: 1_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    content: [{ type: "text", text: "hello" }],
    time: { created: 1_000, completed: 2_000 },
  }
  return createAppFixture({
    width: 160,
    height: 40,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: async (url, request) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (request.method === "PATCH" || request.method === "POST") return new Response(null, { status: 204 })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`)
        return json({ data: withMessages ? [assistant] : [], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
}

test("sidebar keeps the JEPA entry row while off and shows it below RLM in test mode", async () => {
  const off = await mount({})
  try {
    await off.ready
    await off.waitForFrame((frame) => frame.includes("RLM"))
    // Off keeps the row as the click-to-enable entry point (owner report: the
    // rail lost its only re-enable target when off hid it entirely).
    expect(off.captureCharFrame()).toContain("JEPA")
  } finally {
    off.renderer.destroy()
  }

  const on = await mount({ [Jepa.KEY]: { mode: "test" } })
  try {
    await on.ready
    await on.waitForFrame((frame) => frame.includes("JEPA") && frame.includes("TEST"))
    const lines = on.captureCharFrame().split("\n")
    const rlmRow = lines.findIndex((line) => line.includes("RLM"))
    const jepaRow = lines.findIndex((line) => line.includes("JEPA"))
    expect(jepaRow).toBeGreaterThan(rlmRow)
  } finally {
    on.renderer.destroy()
  }

  // An otherwise-empty session (no messages, no family, nothing else for
  // the rail) still shows the rail while JEPA is on: JEPA alone counts as
  // sidebar content, so the section cannot be stranded behind a hidden rail.
  const solo = await mount({ [Jepa.KEY]: { mode: "test" } }, false)
  try {
    await solo.ready
    await solo.waitForFrame((frame) => frame.includes("JEPA") && frame.includes("TEST"))
  } finally {
    solo.renderer.destroy()
  }
})
