/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { SettingDetail } from "../../src/component/dialog-config"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("shows the consequence, value, default, path and tier", async () => {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <SettingDetail
              setting={{
                title: "Animations",
                category: "Appearance",
                path: ["animations"],
                description: "Whether spinners and transitions animate",
                default: true,
              }}
              display="on"
              tier={1}
            />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 6 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Whether spinners and transitions animate")
    expect(frame).toContain("value on")
    expect(frame).toContain("default true")
    expect(frame).toContain("Appearance · animations")
    expect(frame).toContain("common")
  } finally {
    app.renderer.destroy()
  }
})
