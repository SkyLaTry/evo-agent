import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { VercelPlugin } from "@opencode/core/plugin/provider/vercel"
import { Provider } from "@opencode/core/provider"
import { drain } from "../lib/clock"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make("vercel")
const providerID = Provider.ID.make("vercel")

const addPlugin = Effect.fn(function* () {
  const plugin = yield* Plugin.Service
  const host = yield* PluginHost.make(plugin, "test")
  yield* VercelPlugin.effect(host)
})

const keyCredential = Effect.fn(function* (key = "sk-vercel-test") {
  const credentials = yield* Credential.Service
  return yield* credentials.create({
    integrationID,
    value: Credential.Key.make({ type: "key", key }),
  })
})

const discovery = Effect.gen(function* () {
  const providers = yield* Provider.Service
  const models = yield* Model.Service
  const integrations = yield* Integration.Service
  yield* integrations.transform((draft) => {
    draft.method.update({ integrationID, method: { type: "key" } })
  })
  yield* providers.transform((draft) => {
    draft.update(providerID, (provider) => {
      provider.package = "@opencode/ai/providers/openai-compatible"
      provider.integrationID = integrationID
      provider.activation = "enabled"
    })
    draft.models.update(providerID, Model.ID.make("openai/gpt-5"), (model) => {
      model.name = "GPT-5"
      model.limit = { context: 400_000, output: 128_000 }
    })
    draft.models.update(providerID, Model.ID.make("anthropic/claude-sonnet-4-6"), (model) => {
      model.name = "Claude Sonnet 4.6"
      model.limit = { context: 1_000_000, output: 128_000 }
    })
  })
  const remote: { body: unknown } = { body: { data: [] } }
  const http = HttpClient.make((request) =>
    Effect.sync(() =>
      HttpClientResponse.fromWeb(request, Response.json(remote.body, { status: 200 })),
    ),
  )
  return { models, providers, remote, install: addPlugin().pipe(Effect.provideService(HttpClient.HttpClient, http)) }
})

const vercelModelIDs = Effect.gen(function* () {
  const models = yield* Model.Service
  return (yield* models.all())
    .filter((model) => model.providerID === providerID)
    .map((model) => String(model.id))
    .toSorted()
})

describe("VercelPlugin", () => {
  test("is registered", () => {
    expect(ProviderPlugins.map((item) => item.id)).toContain("opencode.provider.vercel")
  })

  it.effect("keeps every model when discovery succeeds with an empty set", () =>
    Effect.gen(function* () {
      const fixture = yield* discovery
      fixture.remote.body = { data: [] }
      yield* keyCredential()
      yield* fixture.install
      yield* drain

      expect(yield* vercelModelIDs).toEqual(["anthropic/claude-sonnet-4-6", "openai/gpt-5"])
    }),
  )

  it.effect("keeps every model when discovery returns only unparseable entries", () =>
    Effect.gen(function* () {
      const fixture = yield* discovery
      fixture.remote.body = { data: [{}, { id: 42 }, "not-a-model"] }
      yield* keyCredential()
      yield* fixture.install
      yield* drain

      expect(yield* vercelModelIDs).toEqual(["anthropic/claude-sonnet-4-6", "openai/gpt-5"])
    }),
  )

  it.effect("filters to discovered models and installs default baseURL and credential apiKey", () =>
    Effect.gen(function* () {
      const fixture = yield* discovery
      fixture.remote.body = { data: [{ id: "openai/gpt-5" }] }
      yield* keyCredential("sk-vercel-test")
      yield* fixture.install
      yield* drain

      expect(yield* vercelModelIDs).toEqual(["openai/gpt-5"])
      expect((yield* fixture.providers.get(providerID))?.settings).toMatchObject({
        baseURL: "https://ai-gateway.vercel.sh/v1",
        apiKey: "sk-vercel-test",
      })
    }),
  )
})
