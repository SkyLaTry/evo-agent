import { expect, test } from "bun:test"
import { settingsSummary } from "../../src/component/dialog-config"

test("the settings strip names the build, theme and live counts", () => {
  expect(settingsSummary({ version: "2.6.7", theme: "evo", providers: 3, mcp: 2 })).toBe(
    "EVO 2.6.7 · theme evo · 3 providers · 2 MCP",
  )
})
