export * as LimitSync from "./limit-sync.js"

import path from "path"
import { parse } from "jsonc-parser"
import { Global } from "@opencode/util/global"
import { Config } from "../config.js"
import { ConfigDiscovery } from "../config/discovery.js"

// Provider context windows change underneath running sessions — a Magnitude
// reload swaps the loaded model's window — while EVO shows, compacts and
// budgets against its own config override. These checkpoints mirror the
// provider's truth back into `providers.<id>.models.<modelID>.limit.context`
// so a reload is adopted without a restart. Every sync is throttled per
// provider and model (one attempt per ten minutes), fire-and-forget, and never
// fails a step: a sync that cannot happen is simply skipped.
const TTL = 10 * 60 * 1000
const lastSync = new Map<string, number>()

const throttled = (key: string) => {
  const now = Date.now()
  const last = lastSync.get(key)
  if (last !== undefined && now - last < TTL) return true
  lastSync.set(key, now)
  return false
}

// The provider's catalog is authoritative for a model it lists. An entry whose
// config key is an alias declares the provider's real id as `modelID`, which
// is the second thing the catalog match accepts.
export const maybeSyncFromCatalog = (providerID: string, modelID: string) => {
  if (throttled(`${providerID}/${modelID}`)) return
  void syncFromCatalog(providerID, modelID).catch(() => {})
}

// Provider rejection texts name their real window ("a 524288-token context",
// "maximum context length is 128000 tokens"); this is the only source that
// works when the config model key is an alias the catalog does not list.
const LIMIT_PATTERNS = [
  /(\d{4,})\s*-\s*token\s+context/i,
  /maximum context length is\s*(\d{4,})/i,
  /context length\s*(?:is|of|:)\s*(\d{4,})/i,
  /(\d{4,})\s*tokens?\s+(?:context|window)/i,
]

export const maybeSyncFromOverflowText = (providerID: string, modelID: string, text: string) => {
  if (throttled(`${providerID}/${modelID}`)) return
  const captured = LIMIT_PATTERNS.map((pattern) => pattern.exec(text)).find((found) => found !== null)?.[1]
  const context = captured === undefined ? undefined : Number(captured)
  if (context === undefined || !Number.isSafeInteger(context) || context < 1024) return
  void Config.setProviderModelLimitContext(providerID, modelID, context).catch(() => {})
}

const syncFromCatalog = async (providerID: string, modelID: string) => {
  const entry = await providerEntry(providerID)
  const baseURL = entry?.settings?.baseURL
  if (typeof baseURL !== "string" || baseURL === "") return
  const apiKey = entry?.settings?.apiKey
  const response = await fetch(`${baseURL.replace(/\/+$/, "")}/models`, {
    signal: AbortSignal.timeout(5_000),
    ...(typeof apiKey === "string" && apiKey !== "" ? { headers: { authorization: `Bearer ${apiKey}` } } : {}),
  })
  if (!response.ok) return
  const body = (await response.json()) as { data?: { id?: string; context_length?: number }[] }
  const entries = Array.isArray(body.data) ? body.data : []
  const declared = entry?.models?.[modelID]?.modelID
  const match = entries.find((item) => item?.id === modelID || (typeof declared === "string" && item?.id === declared))
  const context = match?.context_length
  if (typeof context === "number" && Number.isSafeInteger(context) && context > 0) {
    await Config.setProviderModelLimitContext(providerID, modelID, context)
  }
}

type ProviderEntry = {
  settings?: { baseURL?: string; apiKey?: string }
  models?: Record<string, { modelID?: string }>
}

const providerEntry = async (providerID: string): Promise<ProviderEntry | undefined> => {
  const directory = process.env.OPENCODE_CONFIG_DIR ?? Global.Path.config
  const texts = await Promise.all(
    ConfigDiscovery.names.map((name) => Bun.file(path.join(directory, name)).text().catch(() => undefined)),
  )
  const text = texts.findLast((value) => value !== undefined)
  if (text === undefined) return undefined
  const config = parse(text, [], { allowTrailingComma: true }) as
    | { providers?: Record<string, ProviderEntry> }
    | undefined
  return config?.providers?.[providerID]
}