import { test } from "bun:test"
import { createAppFixture } from "../../fixture/app"
import { agent, model } from "../../fixture/local"
import { directory, json } from "../../fixture/tui-client"

const session = {
  id: "ses_voice_command",
  title: "Voice",
  projectID: "proj_test",
  location: { directory },
  agent: "build",
  model: { providerID: "provider", id: "first" },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

test("/voice configures the TTS provider, toggle and options", async () => {
  const setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/model") return json({ location, data: [model("first")] })
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })

  const run = async (text: string) => {
    await setup.mockInput.typeText(text)
    setup.mockInput.pressEnter()
  }

  await run("/voice provider elevenlabs")
  await until(() => setup.config().voice?.provider === "elevenlabs", "provider")
  await run("/voice on")
  await until(() => setup.config().voice?.enabled === true, "enabled")
  await run("/voice key test-key")
  await until(() => setup.config().voice?.elevenlabs?.api_key === "test-key", "key")
  await run("/voice speed 1.5")
  await until(() => setup.config().voice?.edge?.speed === 1.5, "speed")
  await run("/voice volume 0.5")
  await until(() => setup.config().voice?.volume === 0.5, "volume")
  setup.renderer.destroy()
})

async function until(read: () => boolean, label: string) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (read()) return
    await Bun.sleep(50)
  }
  throw new Error(`timed out waiting for ${label}`)
}
