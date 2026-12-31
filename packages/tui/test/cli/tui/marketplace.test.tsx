/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import { DialogMarketplace, type MarketplacePackage } from "../../../src/component/dialog-marketplace"
import { ConfigProvider } from "../../../src/config"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider } from "../../../src/context/data"
import { Keymap } from "../../../src/context/keymap"
import { LocationProvider } from "../../../src/context/location"
import { ThemeProvider } from "../../../src/context/theme"
import { DialogProvider, useDialog } from "../../../src/ui/dialog"
import { Toast, ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource } from "../../fixture/fixture"
import { createApi, createFetch } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

async function render(input: {
  search: (query: string) => Promise<MarketplacePackage[]>
  installPlugin: (name: string) => Promise<void>
  installSkill: (source: string) => Promise<void>
}) {
  const calls = createFetch()
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ToastProvider>
              <ClientProvider api={createApi(calls.fetch)}>
                <DataProvider directory={process.cwd()}>
                  <LocationProvider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <DialogProvider>
                        <Probe {...input} />
                      </DialogProvider>
                      <Toast />
                    </ThemeProvider>
                  </LocationProvider>
                </DataProvider>
              </ClientProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 30, kittyKeyboard: true },
  )
  await until(app, (frame) => frame.includes("Marketplace") && frame.includes("Search npm for plugins"))
  return app
}

function Probe(props: {
  search: (query: string) => Promise<MarketplacePackage[]>
  installPlugin: (name: string) => Promise<void>
  installSkill: (source: string) => Promise<void>
}) {
  const dialog = useDialog()
  onMount(() => {
    setTimeout(() => dialog.replace(() => <DialogMarketplace {...props} />), 1)
  })
  return null
}

test("searches npm and installs the selected plugin", async () => {
  const searched: string[] = []
  const installed: string[] = []
  const app = await render({
    search: async (query) => {
      searched.push(query)
      return [
        { name: "pkg-a", description: "First package", version: "1.0.0" },
        { name: "pkg-b", description: "Second package", version: "2.0.0" },
      ]
    },
    installPlugin: async (name) => void installed.push(name),
    installSkill: async () => {},
  })
  try {
    app.mockInput.pressEnter()
    await until(app, (frame) => frame.includes("Search npm plugins"))
    await app.waitFor(() => Boolean(app.renderer.currentFocusedEditor))
    await app.mockInput.typeText("skills")
    app.mockInput.pressEnter()
    await until(app, (frame) => frame.includes("pkg-a") && frame.includes("pkg-b"))
    expect(searched).toEqual(["skills"])
    app.mockInput.pressEnter()
    // Selecting a result now confirms through a trust-signals alert first.
    await until(app, (frame) => frame.includes("Install from npm?"))
    app.mockInput.pressEnter()
    await app.waitFor(() => installed.length === 1)
    expect(installed).toEqual(["pkg-a"])
  } finally {
    app.renderer.destroy()
  }
})

test("installs a skill from a pasted source", async () => {
  const skills: string[] = []
  const app = await render({
    search: async () => [],
    installPlugin: async () => {},
    installSkill: async (source) => void skills.push(source),
  })
  try {
    app.mockInput.pressArrow("down")
    app.mockInput.pressEnter()
    await until(app, (frame) => frame.includes("Install a skill"))
    await app.waitFor(() => Boolean(app.renderer.currentFocusedEditor))
    await app.mockInput.typeText("https://example.com/skill")
    app.mockInput.pressEnter()
    await app.waitFor(() => skills.length === 1)
    expect(skills).toEqual(["https://example.com/skill"])
  } finally {
    app.renderer.destroy()
  }
})

async function until(app: Awaited<ReturnType<typeof testRender>>, predicate: (frame: string) => boolean) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate(app.captureCharFrame())) return
    await Bun.sleep(10)
  }
  throw new Error("timed out waiting for the marketplace frame")
}
