/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { Jepa } from "@opencode/schema/jepa"
import type { Context } from "@opencode/plugin/tui/context"
import { SidebarJepa } from "../../src/feature-plugins/sidebar/jepa"
import { ToastProvider } from "../../src/ui/toast"
import { ConfigProvider } from "../../src/config"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

function contextFor(metadata: Record<string, unknown>) {
  const color = RGBA.fromInts(200, 200, 200)
  const session = {
    id: "ses_jepa",
    location: { directory: "/workspace" },
    metadata,
    revert: undefined,
  }
  return {
    theme: {
      text: {
        base: color,
        muted: color,
        feedback: {
          success: { base: color },
          warning: { base: color },
          error: { base: color },
        },
      },
      background: {
        base: color,
        raised: { high: color },
        action: { primary: { focused: color } },
      },
      border: { base: color },
    },
    ui: { dialog: { show: () => {} } },
    client: {
      session: {
        get: async () => session,
        update: async () => undefined,
        create: async () => ({ id: "ses_jepa_sidecar" }),
      },
    },
    data: {
      session: {
        get: () => session,
        message: { list: () => [] },
        permission: { list: () => [] },
        form: { list: () => [] },
        status: () => "idle",
      },
      job: { list: () => [] },
      location: {
        provider: { list: () => [] },
        model: { list: () => [] },
      },
    },
  } as unknown as Context
}

test("JEPA section stays visible as the re-enable entry point in every mode", async () => {
  for (const [metadata, label] of [
    [{}, "OFF"],
    [{ [Jepa.KEY]: { mode: "off" } }, "OFF"],
    [{ [Jepa.KEY]: { mode: "test" } }, "TEST"],
  ] as const) {
    const app = await testRender(
      () => (
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ToastProvider>
            <SidebarJepa context={contextFor(metadata)} sessionID="ses_jepa" />
          </ToastProvider>
        </ConfigProvider>
      ),
      { width: 60, height: 8 },
    )
    try {
      await app.renderOnce()
      await Bun.sleep(50)
      await app.renderOnce()
      expect(app.captureCharFrame().includes("JEPA")).toBe(true)
      expect(app.captureCharFrame()).toContain(label)
    } finally {
      app.renderer.destroy()
    }
  }
})
