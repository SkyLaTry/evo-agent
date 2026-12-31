import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { takeDraft } from "../../../src/component/prompt/draft-stash"

test("first run walks connect, validate, more, name and ready", async () => {
  takeDraft(undefined)
  const setup = await createAppFixture({
    width: 100,
    height: 34,
    config: { animations: false, tabs: { mode: "off" }, onboarding: true },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("Welcome to EVO") && frame.includes("Connect a provider"))

  // Connect → free models (no provider to validate).
  setup.mockInput.pressArrow("down")
  await setup.renderOnce()
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Checking your connection"))
  await setup.waitForFrame((frame) => frame.includes("More providers?"))

  // Add more → continue.
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("What should I call you?"))

  // Name step → dialog.
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Name (optional)"))
  await setup.mockInput.typeText("Sky")
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Ready when you are, Sky"))

  // Ready → start.
  setup.mockInput.pressEnter()
  await setup.waitForFrame(
    (frame) => frame.includes("/rlm for the persistent Code Mode REPL") && !frame.includes("Welcome to EVO"),
  )
  setup.renderer.destroy()
})

test("escape skips onboarding", async () => {
  takeDraft(undefined)
  const setup = await createAppFixture({
    width: 100,
    height: 34,
    config: { animations: false, tabs: { mode: "off" }, onboarding: true },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("Welcome to EVO"))
  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => frame.includes("/rlm for the persistent Code Mode REPL"))
  expect(setup.captureCharFrame()).not.toContain("Welcome to EVO")
  setup.renderer.destroy()
})
