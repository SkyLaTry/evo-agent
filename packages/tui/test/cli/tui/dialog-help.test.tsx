import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_help",
  title: "Help",
  projectID: "proj_test",
  location: { directory },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

test("/help lists slash commands grouped by intent", async () => {
  const setup = await createAppFixture({
    width: 100,
    height: 34,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  await setup.mockInput.typeText("/help")
  await setup.waitForFrame((frame) => frame.includes("/help"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("SESSION") && frame.includes("/sessions"))

  const frame = setup.captureCharFrame()
  expect(frame).toContain("Help")
  expect(frame).toContain("SESSION")
  expect(frame).toContain("/sessions")
  expect(frame).toContain("AGENT")

  // The list is one long scroll (groups ordered by intent) and grows with every
  // command; page until the group shows instead of assuming a fixed page count.
  const pageDownUntil = async (needle: string, max = 30) => {
    for (let i = 0; i < max; i++) {
      await setup.waitForVisualIdle({ quietFrames: 2 })
      if (setup.captureCharFrame().includes(needle)) return
      setup.mockInput.pressKey("\x1b[6~")
    }
    throw new Error(`pagedown never reached ${needle}`)
  }
  await pageDownUntil("SYSTEM")
  await pageDownUntil("/theme")
  setup.renderer.destroy()
})
