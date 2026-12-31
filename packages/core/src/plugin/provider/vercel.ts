import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { App } from "../../app.js"
import { Config } from "../../config.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import type { PluginInternal } from "../internal.js"
import { configuredAPIKey, foldSettings } from "./configured.js"
import { activeCredential } from "./credential-settings.js"
import { ProviderRefresh } from "./refresh.js"

const integrationID = Integration.ID.make("vercel")
const vercelPackage = "@opencode/ai/providers/openai-compatible"
const defaultBaseURL = "https://ai-gateway.vercel.sh/v1"

const ModelsResponse = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
const decodeModel = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.NonEmptyString }))

/**
 * Vercel AI Gateway: one hosted OpenAI-compatible endpoint (ai-gateway.vercel.sh) routing to
 * many providers with budgets, fallbacks and cost tracking. Models carry `provider/model` ids.
 * Discovery lists the gateway catalog whenever a key is present; narrowing stays a config concern.
 */
export const VercelPlugin = define({
  id: "opencode.provider.vercel",
  effect: Effect.fn(function* (ctx) {
    const providers = yield* Provider.Service
    const config = yield* Effect.serviceOption(Config.Service)
    const cache = yield* SharedCache.Service
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const readSettings = Effect.fnUntraced(function* () {
      const current = (yield* providers.get(Provider.ID.make("vercel")))?.settings
      const entries = Option.isSome(config) ? yield* config.value.entries() : []
      return foldSettings(entries, Provider.ID.make("vercel"), current)
    })
    // Defaults resolved by the last load, installed into provider.settings by the
    // transform below when the user has not set their own. Config applies after
    // provider plugins, so the load's folded settings are the source of truth.
    const defaults = { baseURL: defaultBaseURL as string | undefined, apiKey: undefined as string | undefined }
    const discovered = yield* ProviderRefresh.start({
      integrationID,
      initial: undefined as ReadonlySet<string> | undefined,
      active: ctx.integration.connection.active(integrationID),
      reload: Effect.all([ctx.provider.reload(), ctx.model.reload()], { discard: true }),
      load: Effect.fn("VercelPlugin.load")(function* (_, options) {
        const { connection, credential } = yield* activeCredential(ctx, integrationID)
        const settings = yield* readSettings()
        const apiKey = credential?.type === "key" ? credential.key : configuredAPIKey(settings)
        defaults.baseURL = resolveBaseURL(settings?.baseURL)
        defaults.apiKey = apiKey
        if (!apiKey) return { connection, value: undefined, poll: false }
        if (!defaults.baseURL) return { connection, value: undefined, poll: false }
        const allowed = yield* cache
          .get({
            key: modelsKey(connection, apiKey, defaults.baseURL),
            ...options,
            load: fetchModels(http, defaults.baseURL, apiKey, ctx.app),
          })
          .pipe(Effect.orElseSucceed(() => undefined))
        // An empty/unparseable discovery is not evidence the catalog is empty:
        // keep the previous (or unfiltered) set instead of wiping every model.
        return { connection, value: allowed?.size ? allowed : undefined, poll: true }
      }),
    })

    const configState = { key: configKey(yield* readSettings()) }
    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const next = configKey(yield* readSettings())
          if (next === configState.key) return
          configState.key = next
          yield* discovered.refresh
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    // /connect offers the gateway key, like every other gateway provider.
    yield* ctx.integration.transform((editor) => {
      editor.method.update({
        integrationID,
        method: { type: "key", label: "Gateway API token" },
      })
    })

    yield* ctx.provider.transform((providers) => {
      providers.update(Provider.ID.make("vercel"), (provider) => {
        if (!provider.name) provider.name = "Vercel AI Gateway"
        provider.package = vercelPackage
        if (typeof provider.settings?.baseURL !== "string" || provider.settings.baseURL.trim() === "")
          provider.settings = { ...provider.settings, baseURL: defaults.baseURL ?? defaultBaseURL }
        if (configuredAPIKey(provider.settings) === undefined && defaults.apiKey)
          provider.settings = { ...provider.settings, apiKey: defaults.apiKey }
      })
    })

    yield* ctx.model.transform((models) => {
      const allowed = discovered.current
      if (!allowed || allowed.size === 0) return
      for (const model of models.provider.get(Provider.ID.make("vercel"))?.models.values() ?? []) {
        if (!allowed.has(model.modelID ?? model.id)) models.remove(Provider.ID.make("vercel"), model.id)
      }
    })
  }),
} satisfies PluginInternal.InternalPlugin)

function fetchModels(http: HttpClient.HttpClient, baseURL: string, apiKey: string, app: App.Info) {
  return http
    .execute(
      HttpClientRequest.get(`${baseURL}/models`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(apiKey),
        HttpClientRequest.setHeaders({ "User-Agent": App.useragent(app) }),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ModelsResponse)),
      Effect.map(
        (response): ReadonlySet<string> =>
          new Set(
            response.data.flatMap((raw) => {
              const model = Option.getOrUndefined(decodeModel(raw))
              return model ? [model.id] : []
            }),
          ),
      ),
      Effect.timeout("10 seconds"),
    )
}

function modelsKey(
  connection: Parameters<typeof IntegrationConnection.key>[0],
  apiKey: string,
  baseURL: string,
) {
  const access = IntegrationConnection.key(connection) ?? "settings"
  return `vercel:${access}:${SharedCache.fingerprint(apiKey)}:${baseURL}`
}

function resolveBaseURL(input: unknown) {
  if (typeof input !== "string" || input.trim() === "") return defaultBaseURL
  return input.trim().replace(/\/$/, "")
}

function configKey(settings: Record<string, unknown> | undefined) {
  return JSON.stringify([settings?.baseURL, settings?.apiKey ? "key" : ""])
}
