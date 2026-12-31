/** @jsxImportSource @opentui/solid */
import { MouseButton } from "@opentui/core"
import { expect, test } from "bun:test"
import { takeDraft } from "../../../src/component/prompt/draft-stash"
import { createAppFixture } from "../../fixture/app"
import { json } from "../../fixture/tui-client"

// The composer's draft stash is module-level by design: a draft survives composer
// remounts, and the home composer stashes under the `undefined` tab key. Every run
// of this file shares a process, so consume any leftover draft before mounting and
// after disposing, keeping each run's input empty at start and leaking nothing.
const isolate = () => takeDraft(undefined)

const inputNode = async (setup: Awaited<ReturnType<typeof createAppFixture>>) => {
  // The renderable tree exists only after the app's first rendered frame, and
  // keys only land once the prompt actually holds focus. `currentFocusedRenderable`
  // is null before that first frame — `null !== undefined` would pass instantly
  // and typing would race the app's boot — so check for null explicitly. The
  // node also needs a layout pass before it has coordinates; clicking a
  // pre-layout node sends the pointer to NaN and nothing happens.
  await setup.waitFor(() => setup.renderer.root.findDescendantById("prompt-input") !== undefined)
  await setup.waitFor(() => {
    const node = setup.renderer.root.findDescendantById("prompt-input")
    return node !== undefined && setup.renderer.currentFocusedRenderable === node
  })
  await setup.waitFor(() => {
    const node = setup.renderer.root.findDescendantById("prompt-input") as { x?: number; y?: number } | undefined
    return node !== undefined && node.x !== undefined && node.y !== undefined
  })
  return setup.renderer.root.findDescendantById("prompt-input")!
}

test("right click opens the context menu; improve needs text", async () => {
  isolate()
  const setup = await createAppFixture({ width: 100, height: 20, config: { animations: false } })
  try {
    // Empty input: paste only.
    const input = await inputNode(setup)
    await setup.mockMouse.click(input.x + 2, input.y, MouseButton.RIGHT)
    await setup.waitForFrame((frame) => frame.includes("Paste from clipboard"))
    expect(setup.captureCharFrame()).not.toContain("Improve")
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Paste from clipboard"))

    // Text present: improve joins.
    await setup.mockInput.typeText("fix the bug")
    await setup.waitForFrame((frame) => frame.includes("fix the bug"))
    await setup.mockMouse.click(input.x + 2, input.y, MouseButton.RIGHT)
    await setup.waitForFrame((frame) => frame.includes("Improve"))
    // Leave the menu closed: disposing with it open can leak its keymap layer
    // into the next app fixture in this process.
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Improve"))
  } finally {
    await setup[Symbol.asyncDispose]()
    isolate()
  }
})

test("improve locks the composer and replaces the input", async () => {
  isolate()
  let release: ((response: Response) => void) | undefined
  const gate = new Promise<Response>((resolve) => {
    release = resolve
  })
  const setup = await createAppFixture({
    width: 100,
    height: 20,
    config: { animations: false },
    fetch: (url) => (url.pathname === "/api/experimental/generate/text" ? gate : undefined),
  })
  try {
    const input = await inputNode(setup)
    await setup.mockInput.typeText("hello world")
    await setup.waitForFrame((frame) => frame.includes("hello world"))

    await setup.mockMouse.click(input.x + 2, input.y, MouseButton.RIGHT)
    await setup.waitForFrame((frame) => frame.includes("Improve"))
    setup.mockInput.pressArrow("down")
    setup.mockInput.pressEnter()

    // Locked while the refinement runs: typing changes nothing.
    await setup.mockInput.typeText("XYZ")
    await setup.renderOnce()
    const locked = setup.captureCharFrame()
    expect(locked).toContain("hello world")
    expect(locked).not.toContain("XYZ")
    expect(locked).toContain("improving")

    release!(json({ data: { text: "hello world, precisely." } }))
    await setup.waitForFrame((frame) => frame.includes("hello world, precisely."))

    // Unlocked afterwards: typing appends again.
    await setup.mockInput.typeText("!")
    await setup.waitForFrame((frame) => frame.includes("hello world, precisely.!"))
  } finally {
    await setup[Symbol.asyncDispose]()
    isolate()
  }
})

test("paste from clipboard runs the paste action", async () => {
  isolate()
  const setup = await createAppFixture({ width: 100, height: 20, config: { animations: false } })
  try {
    const t3node = await inputNode(setup)
    await setup.mockMouse.click(t3node.x + 2, t3node.y, MouseButton.RIGHT)
    await setup.waitForFrame((frame) => frame.includes("Paste from clipboard"))
    // The first action (paste) starts selected; Enter runs it and closes the menu.
    // The clipboard content itself is environment-dependent, so only the dispatch
    // is pinned here; the paste command's insertion behaviour is production code.
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => !frame.includes("Paste from clipboard"))
  } finally {
    await setup[Symbol.asyncDispose]()
    isolate()
  }
})