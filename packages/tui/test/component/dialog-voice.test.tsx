/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import { DialogVoice } from "../../src/component/dialog-voice"
import { ConfigProvider, type Info } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider } from "../../src/context/theme"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { Toast, ToastProvider } from "../../src/ui/toast"
import type { speak } from "../../src/voice"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("picks one of the provider's voices", async () => {
  let info: Info = {}
  const service = {
    get: async () => info,
    update: async (update: (draft: Info) => void) => {
      update(info)
      return info
    },
  }
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()} service={service}>
          <Keymap.Provider>
            <ToastProvider>
              <ThemeProvider mode="dark" source={emptyThemeSource}>
                <DialogProvider>
                  <Probe />
                </DialogProvider>
                <Toast />
              </ThemeProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 30, kittyKeyboard: true },
  )
  try {
    await Bun.sleep(400)
    await until(() => app.captureCharFrame().includes("en-US-AriaNeural"))
    const rows = app.captureCharFrame().split("\n")
    const row = rows.findIndex((line) => line.includes("en-US-AriaNeural"))
    await app.mockMouse.click(rows[row]!.indexOf("Voice") + 2, row)
    await until(() => app.captureCharFrame().includes("Voice One"))
    app.mockInput.pressEnter()
    await until(() => info.voice?.edge?.voice === "v1")
    expect(info.voice?.edge?.voice).toBe("v1")
  } finally {
    app.renderer.destroy()
  }
})

function Probe(props: { preview?: typeof speak }) {
  const dialog = useDialog()
  onMount(() => {
    setTimeout(
      () =>
        dialog.replace(() => (
          <DialogVoice
            preview={props.preview}
            list={async () => [
              { id: "v1", name: "Voice One", detail: "en-US" },
              { id: "v2", name: "Voice Two", detail: "en-GB" },
            ]}
          />
        )),
      1,
    )
  })
  return null
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5_000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the voice dialog")
    await Bun.sleep(10)
  }
}

test("space selects and previews a voice without closing, enter closes", async () => {
  let info: Info = {}
  const service = {
    get: async () => info,
    update: async (update: (draft: Info) => void) => {
      update(info)
      return info
    },
  }
  const previews: Array<{ text: string; voice: string }> = []
  const preview = async (text: string, config: { voice: { edge: { voice: string } } }) => {
    previews.push({ text, voice: config.voice.edge.voice })
    return true
  }
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()} service={service}>
          <Keymap.Provider>
            <ToastProvider>
              <ThemeProvider mode="dark" source={emptyThemeSource}>
                <DialogProvider>
                  <Probe preview={preview} />
                </DialogProvider>
                <Toast />
              </ThemeProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 30, kittyKeyboard: true },
  )
  try {
    await Bun.sleep(400)
    await until(() => app.captureCharFrame().includes("en-US-AriaNeural"))
    app.mockInput.pressArrow("down")
    app.mockInput.pressArrow("down")
    app.mockInput.pressArrow("down")
    app.mockInput.pressEnter()
    await until(() => app.captureCharFrame().includes("Voice One"))
    expect(app.captureCharFrame()).toContain("preview space")
    expect(app.captureCharFrame()).toContain("Select enter")

    app.mockInput.pressKey(" ")
    await until(() => info.voice?.edge?.voice === "v1")
    expect(previews).toEqual([{ text: "Hello from EVO. This is Voice One.", voice: "v1" }])
    expect(app.captureCharFrame()).toContain("Voice Two")

    app.mockInput.pressArrow("down")
    app.mockInput.pressKey(" ")
    await until(() => info.voice?.edge?.voice === "v2")
    expect(previews.map((item) => item.voice)).toEqual(["v1", "v2"])
    expect(app.captureCharFrame()).toContain("Voice One")

    app.mockInput.pressEnter()
    await until(() => !app.captureCharFrame().includes("Voice Two"))
    expect(info.voice?.edge?.voice).toBe("v2")
    expect(previews).toHaveLength(2)
  } finally {
    app.renderer.destroy()
  }
})
