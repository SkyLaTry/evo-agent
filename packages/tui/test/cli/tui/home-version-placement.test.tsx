import { expect, test } from "bun:test"
import { createAppFixture } from "../../fixture/app"

test("home footer version sits below the pet block, in its bottom-right corner", async () => {
  const setup = await createAppFixture({
    width: 100,
    height: 40,
    config: { animations: false },
  })
  try {
    await setup.ready
    // The fixture's app version string is literally "test".
    const versionLine = (frame: string) => frame.split("\n").findIndex((line) => line.trimEnd().endsWith("test"))
    await setup.waitForFrame((frame) => frame.includes("▐▛██▜▌") && versionLine(frame) >= 0)
    const lines = setup.captureCharFrame().split("\n")
    const petRow = lines.findIndex((line) => line.includes("▐▛██▜▌"))
    const versionRow = versionLine(setup.captureCharFrame())
    expect(petRow).toBeGreaterThanOrEqual(0)
    expect(versionRow).toBeGreaterThan(petRow)
    // Bottom-right: the version hugs the right edge below the pet.
    expect(lines[versionRow]!.indexOf("test")).toBeGreaterThan(60)
  } finally {
    setup.renderer.destroy()
  }
})
