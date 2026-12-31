import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  isBuiltinAgent,
  isHarnessAgent,
  harnessIDFromAgent,
  readCustomAgents,
  readHarnessOptIns,
  saveCustomAgent,
  saveHarnessOptIn,
} from "../src/component/agent-config"

test("custom agents and harness opt-ins round-trip through the central config", () => {
  const directory = mkdtempSync(join(tmpdir(), "evo-agent-config-"))
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = directory
  try {
    saveCustomAgent("health", { description: "Health specialist", mode: "all", system: "You answer health questions." })
    expect(readCustomAgents().health).toEqual({
      description: "Health specialist",
      mode: "all",
      system: "You answer health questions.",
    })

    // Deactivating keeps the entry (it moves to Disabled); deleting removes it.
    saveCustomAgent("health", { description: "Health specialist", mode: "all", disabled: true })
    expect(readCustomAgents().health?.disabled).toBe(true)
    saveCustomAgent("health", undefined)
    expect(readCustomAgents().health).toBeUndefined()

    saveHarnessOptIn("hermes", { enabled: true, name: "Hermes", prompt: "Be concise." })
    expect(readHarnessOptIns().hermes).toEqual({ enabled: true, name: "Hermes", prompt: "Be concise." })
    saveHarnessOptIn("hermes", { enabled: false, name: "Hermes", prompt: "Be concise." })
    expect(readHarnessOptIns().hermes).toMatchObject({ enabled: false, name: "Hermes" })
    saveHarnessOptIn("hermes", undefined)
    expect(readHarnessOptIns().hermes).toBeUndefined()
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
  }
})

test("built-in and harness agent ids classify correctly", () => {
  expect(isBuiltinAgent("build")).toBe(true)
  expect(isBuiltinAgent("plan")).toBe(true)
  expect(isBuiltinAgent("health")).toBe(false)
  expect(isHarnessAgent("harness-hermes")).toBe(true)
  expect(isHarnessAgent("hermes")).toBe(false)
  expect(harnessIDFromAgent("harness-agent-0")).toBe("agent-0")
})
