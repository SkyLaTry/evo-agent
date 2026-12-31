import { readCentralConfig, updateCentralConfig } from "../config/central-config"

/**
 * Custom-agent and harness-opt-in records in the central config
 * (`agents`, `harnesses` in opencode.json), written whole-record through
 * the jsonc-preserving central-config helper. The server's config watcher
 * reloads both live.
 */

export type CustomAgentEntry = {
  description?: string
  system?: string
  mode?: "subagent" | "primary" | "all"
  model?: { providerID: string; model: string }
  hidden?: boolean
  disabled?: boolean
}

export type HarnessOptInEntry = {
  enabled: boolean
  name?: string
  prompt?: string
}

function readRecord(key: string): Record<string, unknown> {
  const value = readCentralConfig()?.[key]
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function writeRecord(key: string, next: Record<string, unknown>) {
  updateCentralConfig(key, Object.keys(next).length ? next : undefined)
}

export function readCustomAgents(): Record<string, CustomAgentEntry> {
  const out: Record<string, CustomAgentEntry> = {}
  for (const [id, value] of Object.entries(readRecord("agents")))
    if (value && typeof value === "object") out[id] = value as CustomAgentEntry
  return out
}

export function saveCustomAgent(id: string, entry: CustomAgentEntry | undefined) {
  const next = { ...readCustomAgents() }
  if (entry === undefined) delete next[id]
  else next[id] = entry
  writeRecord("agents", next)
}

export function readHarnessOptIns(): Record<string, HarnessOptInEntry | boolean> {
  return readRecord("harnesses") as Record<string, HarnessOptInEntry | boolean>
}

export function saveHarnessOptIn(id: string, entry: HarnessOptInEntry | undefined) {
  const next = readHarnessOptIns()
  if (entry === undefined) delete next[id]
  else next[id] = entry
  writeRecord("harnesses", next)
}

/** The shipped agents: never deletable, deactivatable, or editable from the UI. */
export function isBuiltinAgent(id: string) {
  return id === "build" || id === "plan"
}

export function isHarnessAgent(id: string) {
  return id.startsWith("harness-")
}

export function harnessIDFromAgent(id: string) {
  return id.slice("harness-".length)
}
