import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"

test("F1 opens the hotkey menu and lists shortcuts", async () => {
  const setup = await createAppFixture({ width: 100, height: 30 })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  setup.mockInput.pressKey("F1")
  await setup.waitForFrame((frame) => frame.includes("Hotkeys") && frame.includes("New session"))
  const frame = setup.captureCharFrame()
  expect(frame).toContain("Hotkeys")
  expect(frame).toContain("Session")
  expect(frame).toContain("ctrl+x n")

  await setup.mockInput.typeText("command palette")
  await setup.waitForFrame((next) => next.includes("Show command palette"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((next) => next.includes("Commands") && !next.includes("Hotkeys"))
  setup.renderer.destroy()
})
