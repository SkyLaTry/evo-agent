/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ManualClock } from "@opentui/core/testing"
import { EvoxSplash } from "../../src/component/evo-splash"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("EVO splash renders its mark and dismisses on any non-modifier key", async () => {
  let done = 0
  const setup = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <EvoxSplash onDone={() => done++} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 24 },
  )
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("EVO")
    expect(frame).toContain("Agent harness")
    expect(frame).toContain("Press any key to begin")
    expect(frame).toContain("/rlm persistent REPL")

    setup.mockInput.pressKey("a", { ctrl: true })
    await setup.renderOnce()
    expect(done).toBe(0)

    setup.mockInput.pressKey("a")
    await setup.renderOnce()
    expect(done).toBe(1)
  } finally {
    setup.renderer.destroy()
  }
})

test("stages the splash reveal when animations are on", async () => {
  const clock = new ManualClock()
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <EvoxSplash onDone={() => {}} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 24, clock },
  )
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("Agent harness")
    clock.advance(200)
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Agent harness")
    expect(app.captureCharFrame()).not.toContain("Press any key to begin")
    clock.advance(400)
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Press any key to begin")
  } finally {
    app.renderer.destroy()
  }
})
