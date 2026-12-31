import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { createAppFixture } from "../../fixture/app"
import { tmpdir } from "../../fixture/fixture"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

test("/harnesses toggles by click and keyboard, and escape closes", async () => {
  const state = await tmpdir()
  const configDir = path.join(state.path, "config")
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = configDir
  const session = {
    id: "ses_harnesses_page",
    title: "Harnesses page",
    projectID: "proj_test",
    location: { directory },
    agent: "build",
    model: { providerID: "provider", id: "first" },
    metadata: {},
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const readOptIns = () => {
    try {
      const parsed = JSON.parse(readFileSync(path.join(configDir, "opencode.json"), "utf8")) as {
        harnesses?: Record<string, unknown>
      }
      return parsed.harnesses ?? {}
    } catch {
      return {}
    }
  }
  const setup = await createAppFixture({
    width: 140,
    height: 35,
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
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("commands"))
    setup.mockInput.typeText("/harnesses")
    await Bun.sleep(300)
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("EVO / harnesses"))

    // Mouse: clicking the Claude Code row enables it exactly once.
    const lines = setup.captureCharFrame().split("\n")
    const row = lines.findIndex((line) => line.includes("Claude Code"))
    expect(row).toBeGreaterThanOrEqual(0)
    await setup.mockMouse.click(4, row)
    await setup.waitFor(() => readOptIns()["claude-code"] !== undefined)
    expect(readOptIns()["claude-code"]).toBe(true)
    await setup.waitForFrame((frame) => frame.includes("●"))

    // Keyboard: Down + Enter toggles the next harness on.
    setup.mockInput.pressArrow("down")
    setup.mockInput.pressEnter()
    await setup.waitFor(() => readOptIns()["openclaw"] !== undefined)
    expect(readOptIns()["openclaw"]).toBe(true)

    // Escape returns to the session.
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("EVO / harnesses"))
  } finally {
    setup.renderer.destroy()
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
  }
})

test("/harnesses shows Agent Zero's Docker status without opting it in", async () => {
  const state = await tmpdir()
  const configDir = path.join(state.path, "config")
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = configDir
  const session = {
    id: "ses_harnesses_a0",
    title: "Harnesses page",
    projectID: "proj_test",
    location: { directory },
    agent: "build",
    model: { providerID: "provider", id: "first" },
    metadata: {},
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const setup = await createAppFixture({
    width: 140,
    height: 35,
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
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
      return undefined
    },
  })
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("commands"))
    setup.mockInput.typeText("/harnesses")
    await Bun.sleep(300)
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Agent Zero"))
    await setup.waitForFrame((frame) =>
      ["Docker not found", "not installed", "running on :", "stopped —"].some((text) => frame.includes(text)),
    )
    expect(() => readFileSync(path.join(configDir, "opencode.json"), "utf8")).toThrow()
  } finally {
    setup.renderer.destroy()
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
  }
})
