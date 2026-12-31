import { expect, test } from "bun:test"
import { ScrollBoxRenderable, TextRenderable, type Renderable } from "@opentui/core"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_sidebar_keys",
  title: "Sidebar keys",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  metadata: { "evo.rlm": true },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

function text(node: Renderable): string {
  if (node instanceof TextRenderable) return node.plainText
  return node.getChildren().map(text).join(" ")
}

function sidebar(node: Renderable): ScrollBoxRenderable | undefined {
  if (node instanceof ScrollBoxRenderable && text(node).includes("MCP")) return node
  for (const child of node.getChildren()) {
    const found = sidebar(child)
    if (found) return found
  }
}

test("leader+right focuses the sidebar and arrows scroll it", async () => {
  const setup = await createAppFixture({
    width: 120,
    height: 14,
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
      if (url.pathname === "/api/mcp")
        return json({
          location,
          data: Array.from({ length: 8 }, (_, index) => ({
            name: `server-${index}`,
            status: { status: "connected" },
          })),
        })
    },
  })
  await setup.ready
  await setup.waitFor(() => sidebar(setup.renderer.root) !== undefined)
  await setup.waitForVisualIdle({ quietFrames: 3 })
  const list = sidebar(setup.renderer.root)
  expect(list).toBeDefined()
  expect(list!.scrollTop).toBe(0)

  setup.mockInput.pressKey("x", { ctrl: true })
  setup.mockInput.pressArrow("right")
  await setup.renderOnce()
  setup.mockInput.pressArrow("down")
  setup.mockInput.pressArrow("down")
  await setup.renderOnce()
  expect(list!.scrollTop).toBeGreaterThan(0)

  // The focused rail also takes the MCP collapse key. Assert on the render
  // tree, not the frame: at this height the collapsed header is below the
  // fold even though the section (and its state) is mounted.
  const before = text(list!)
  expect(before).toContain("server-0")
  setup.mockInput.pressKey("m")
  await setup.waitFor(() => text(sidebar(setup.renderer.root)!).includes("(8 active)"))
  expect(text(sidebar(setup.renderer.root)!)).not.toContain("server-0")
  setup.renderer.destroy()
})
