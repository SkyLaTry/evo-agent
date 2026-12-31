/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { Logo } from "../../src/component/logo"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { brand } from "../../src/logo"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

async function renderLogo(theme: string) {
  const temporary = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false, theme: { name: theme } })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <Logo />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 24 },
  )
  await app.renderOnce()
  const spans = app.captureSpans().lines.flatMap((line) => line.spans)
  const result = {
    frame: app.captureCharFrame(),
    evo: spans.find((span) => span.text.includes("█████"))?.fg.toInts(),
  }
  app.renderer.destroy()
  await temporary[Symbol.asyncDispose]()
  return result
}

test("renders the EVO wordmark", async () => {
  const dark = await renderLogo("evo")
  expect(dark.frame).toContain("▄█████")
  expect(dark.frame).toContain("▄████▄")
  expect(dark.frame).not.toContain("OVE")
})

test("EVO wordmark stays brand orange in every theme", async () => {
  const evo = await renderLogo("evo")
  const opencode = await renderLogo("opencode")
  const matrix = await renderLogo("matrix")
  for (const logo of [evo, opencode, matrix]) {
    expect(logo.evo).toEqual(RGBA.fromHex(brand.evo.dark).toInts())
  }
})
