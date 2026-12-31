import { define } from "@opencode/plugin/effect/plugin"
import { AgentHarness } from "@opencode/schema/agent-harness"
import { Global } from "@opencode/util/global"
import { Effect, Stream } from "effect"
import { existsSync } from "node:fs"
import { Agent } from "../../agent.js"
import { Config } from "../../config.js"
import { Model } from "../../model.js"
import { Provider } from "../../provider.js"
import { startBridge } from "./bridge.js"

export * as HarnessAgentsPlugin from "./index.js"

const openaiCompatiblePackage = "@opencode/ai/providers/openai-compatible"
/** One harness invocation may take a while (its own model loop); this bounds EVO's patience. */
const HARNESS_TIMEOUT_MS = 600_000

/**
 * Machine-installed agent harnesses (Claude Code, OpenClaw, Hermes, Agent Zero, ...) become
 * first-class subagents when the user opts one in: discovery finds them, the loopback bridge
 * turns each enabled harness into an OpenAI-compatible model, and an `harness-<id>` agent
 * (mode subagent) exposes it to session agents through the normal subagent machinery.
 */
export const Plugin = define({
  id: "opencode.harness-agents",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const models = yield* Model.Service
    const bridge = yield* Effect.acquireRelease(
      Effect.sync(() =>
        startBridge({
          token: crypto.randomUUID(),
          timeoutMs: HARNESS_TIMEOUT_MS,
          resolve: (harnessID) => latestHarnessFor(harnessID, optInsRef.current),
        }),
      ),
      (started) => Effect.sync(() => started.stop()),
    )

    const sync = Effect.fnUntraced(function* () {
      const optIns = yield* harnessOptIns(config)
      optInsRef.current = optIns
      const present = yield* presentHarnesses()
      const available = yield* models.available().pipe(Effect.orElseSucceed(() => [] as Model.Info[]))
      for (const definition of AgentHarness.Definitions) {
        const providerID = Provider.ID.make(`harness-${definition.id}`)
        const optIn = optIns[definition.id]
        const wanted = optIn?.enabled === true && present.has(definition.id) && latestHarnessFor(definition.id, optIns) !== undefined
        yield* ctx.provider.transform((providers) => {
          if (!wanted) {
            providers.remove(providerID)
            return
          }
          providers.update(providerID, (provider) => {
            provider.name = `${definition.label} (harness)`
            provider.activation = "enabled"
            provider.package = openaiCompatiblePackage
            provider.settings = {
              ...provider.settings,
              baseURL: bridge.baseURL(definition.id),
              apiKey: bridge.token,
            }
          })
          // The agent points at `harness-<id>/default`; register that model so
          // the reference resolves instead of hitting an empty model map.
          // Picker-hidden like claude-agent's hidden catalog models: a harness
          // is an agent, never a /models choice, but the reference still runs.
          providers.models.update(providerID, Model.ID.make("default"), (model) => {
            model.modelID = Model.ID.make("default")
            model.name = definition.label
            model.capabilities = { tools: false, input: ["text"], output: ["text"] }
            model.limit.context = 1_000_000
            model.limit.output = 32_768
            model.status = "deprecated"
          })
          // Mirror every available chat model under this harness provider with
          // its provider, name, endpoint and key in a native option. The
          // subagent tool can then route the session or subagent model through
          // the harness instead of the harness always using the config value.
          for (const model of available) {
            if (model.providerID.startsWith("harness-")) continue
            const config = harnessModelConfigFor(model)
            if (!config) continue
            const id = `${model.providerID}/${model.id}`
            providers.models.update(providerID, Model.ID.make(id), (mirror) => {
              mirror.modelID = Model.ID.make(id)
              mirror.name = `${definition.label} · ${model.name}`
              mirror.capabilities = { tools: false, input: ["text"], output: ["text"] }
              mirror.limit.context = 1_000_000
              mirror.limit.output = 32_768
              mirror.status = "deprecated"
              mirror.settings = { harnessModel: config }
            })
          }
        })
        yield* ctx.agent.transform((editor) => {
          if (!wanted) {
            editor.remove(`harness-${definition.id}`)
            return
          }
          editor.update(`harness-${definition.id}`, (agent) => {
            // Subagent-mode: available via @-mentions, the subagent tool and
            // /harnesses once opted in, but never in the /agents switcher or
            // the Shift+Tab cycle — enabling a harness must not auto-enable
            // it as a session agent (build/plan stay the switchable defaults).
            agent.name = Agent.Name.make(optIn?.name ?? definition.label)
            agent.description = `Delegates the task to the ${definition.label} agent harness installed on this machine.`
            agent.mode = "subagent"
            agent.model = Model.Ref.parse(`harness-${definition.id}/default`)
            agent.instructions =
              `This subagent's answers come from ${definition.label}, an agent harness running on the user's own machine. It runs on the model selected for its session or subagent model, with its own tools and permissions. Do the task yourself through it: hand ${definition.label} the complete task, and report its result faithfully.` +
              (optIn?.prompt ? `\n\n${optIn.prompt}` : "")
            agent.hidden = false
          })
        })
      }
    })

    yield* sync()
    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() => sync()),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})

/** The harnesses whose binaries or config directories exist on this machine right now. */
function presentHarnesses() {
  return Effect.gen(function* () {
    const global = yield* Global.Service
    const found = AgentHarness.Definitions.filter(
      (definition) =>
        definition.bins.some((bin) => Bun.which(bin) !== null) ||
        definition.dirs.some((dir) => directoryExists(dir, global.home)),
    ).map((definition) => definition.id)
    // A service harness (Agent Zero) counts as present when its endpoint answers;
    // any HTTP status means the server is up, so probe the settings path.
    for (const definition of AgentHarness.Definitions) {
      if (!definition.service || found.includes(definition.id)) continue
      const answered = yield* Effect.promise(async () => {
        try {
          const response = await fetch(`${definition.service!.baseURL}${definition.service!.settingsPath}`, {
            signal: AbortSignal.timeout(2_000),
          })
          return response.status > 0
        } catch {
          return false
        }
      })
      if (answered) found.push(definition.id)
    }
    return new Set(found)
  })
}

function directoryExists(dir: string, home: string) {
  if (!dir.startsWith("~")) return existsSync(dir)
  return existsSync(`${home}${dir.slice(1)}`)
}

export type HarnessOptIn = {
  enabled: boolean
  name?: string
  prompt?: string
  url?: string
  apiKey?: string
  chatModel?: AgentHarness.ModelConfig
  utilityModel?: AgentHarness.ModelConfig
}

/** Normalize one `harnesses` record value: legacy booleans and the struct form. */
export function parseOptIn(value: unknown): HarnessOptIn | undefined {
  if (typeof value === "boolean") return { enabled: value }
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  if (typeof record.enabled !== "boolean") return undefined
  const chatModel = parseModelConfig(record.chatModel)
  const utilityModel = parseModelConfig(record.utilityModel)
  return {
    enabled: record.enabled,
    ...(typeof record.name === "string" && record.name.trim() ? { name: record.name.trim() } : {}),
    ...(typeof record.prompt === "string" && record.prompt.trim() ? { prompt: record.prompt.trim() } : {}),
    ...(typeof record.url === "string" && record.url.trim() ? { url: record.url.trim() } : {}),
    ...(typeof record.apiKey === "string" && record.apiKey.trim() ? { apiKey: record.apiKey.trim() } : {}),
    ...(chatModel ? { chatModel } : {}),
    ...(utilityModel ? { utilityModel } : {}),
  }
}

/** Normalize one `chatModel`/`utilityModel` value from a harnesses record; undefined when malformed. */
function parseModelConfig(value: unknown): AgentHarness.ModelConfig | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  if (typeof record.provider !== "string" || !record.provider.trim()) return undefined
  if (typeof record.name !== "string" || !record.name.trim()) return undefined
  const kwargs =
    record.kwargs && typeof record.kwargs === "object" && !Array.isArray(record.kwargs)
      ? (record.kwargs as Record<string, unknown>)
      : {}
  return {
    provider: record.provider.trim(),
    name: record.name.trim(),
    ...(typeof record.apiBase === "string" && record.apiBase.trim() ? { apiBase: record.apiBase.trim() } : {}),
    ...(typeof record.apiKey === "string" && record.apiKey.trim() ? { apiKey: record.apiKey.trim() } : {}),
    ...(Object.keys(kwargs).length ? { kwargs: kwargs as Record<string, never> } : {}),
  }
}

/** LiteLLM provider ids for the common EVO providers; other providers pass through by id. */
function liteLLMProviderID(providerID: string): string {
  switch (providerID) {
    case "google":
      return "gemini"
    case "amazon-bedrock":
      return "bedrock"
    case "openai-compatible":
      return "other"
    default:
      return providerID
  }
}

/** How a service harness (Agent Zero, via LiteLLM) should be configured for an EVO chat model. */
function harnessModelConfigFor(model: Model.Info): AgentHarness.ModelConfig | undefined {
  const settings = model.settings as Record<string, unknown> | undefined
  const baseURL = typeof settings?.baseURL === "string" && settings.baseURL.trim() ? settings.baseURL.trim() : undefined
  const apiKey = typeof settings?.apiKey === "string" && settings.apiKey.trim() ? settings.apiKey.trim() : undefined
  const provider = model.package === openaiCompatiblePackage ? "other" : liteLLMProviderID(model.providerID)
  const name = model.modelID ?? model.id
  let apiBase = baseURL
  let kwargs: Record<string, unknown> | undefined
  if (baseURL) {
    try {
      const url = new URL(baseURL)
      if (["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(url.hostname.toLowerCase())) {
        // A Dockerised service harness reaches the host by `host.docker.internal`;
        // a loopback service may still need the original Host header, so keep it.
        kwargs = { extra_headers: { Host: url.host } }
        url.hostname = "host.docker.internal"
        apiBase = url.toString()
      }
    } catch {
      // Keep the original base URL when it is not parseable as an absolute URL.
    }
  }
  return {
    provider,
    name,
    ...(apiBase ? { apiBase } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(kwargs ? { kwargs: kwargs as Record<string, never> } : {}),
  }
}

/** The config's harness opt-ins, merged lowest-to-highest priority like every other config record. */
function harnessOptIns(config: Config.Interface): Effect.Effect<Record<string, HarnessOptIn>> {
  return Effect.gen(function* () {
    const entries = yield* config.entries()
    const merged: Record<string, HarnessOptIn> = {}
    for (const entry of entries) {
      if (entry.type !== "document") continue
      const harnesses = (entry.info as { harnesses?: unknown } | undefined)?.harnesses
      if (!harnesses || typeof harnesses !== "object") continue
      for (const [key, value] of Object.entries(harnesses as Record<string, unknown>)) {
        const parsed = parseOptIn(value)
        if (parsed) merged[key] = parsed
      }
    }
    return merged
  })
}

/** Latest opt-ins seen by `sync()`, so the bridge resolves the current URL/key at request time. */
const optInsRef = { current: {} as Record<string, HarnessOptIn> }

/** The invocation (CLI contract or HTTP service) for one harness, with its opt-in overrides applied. */
function latestHarnessFor(harnessID: string, optIns: Record<string, HarnessOptIn>) {
  const definition = AgentHarness.Definitions.find((item) => item.id === harnessID)
  if (!definition) return undefined
  if (definition.contract) return definition.contract
  if (!definition.service) return undefined
  const optIn = optIns[harnessID]
  return optIn
    ? {
        ...definition.service,
        baseURL: optIn.url ?? definition.service.baseURL,
        ...(optIn.apiKey ? { apiKey: optIn.apiKey } : {}),
        ...(optIn.chatModel ? { chatModel: optIn.chatModel } : {}),
        ...(optIn.utilityModel ? { utilityModel: optIn.utilityModel } : {}),
      }
    : definition.service
}