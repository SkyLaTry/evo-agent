import { Config } from "@opencode/core/config"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import {
  YodiaSmartRouterPlugin,
  make,
} from "@opencode/core/plugin/provider/yodia-smart-router"
import { Provider } from "@opencode/core/provider"
import { describe, expect } from "bun:test"
import { Duration, Effect, Layer } from "effect"
import { eventually } from "../lib/eventually"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))

const addPlugin = Effect.fn(function* (origin: string, interval: Duration.Input = "1 hour") {
  const plugin = yield* Plugin.Service
  const host = yield* PluginHost.make(plugin, "test")
  yield* make(origin, interval).effect(host)
})

const remoteModel = (id: string, owned_by = "yodia-smart-router", context_length?: number) => ({
  id,
  object: "model",
  owned_by,
  ...(context_length !== undefined ? { context_length } : {}),
})

describe("YodiaSmartRouterPlugin", () => {
  it.live("discovers Engine models and keeps foreign peers out", () =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          fetch: () =>
            Response.json({
              object: "list",
              data: [
                // Unsorted, plus entries discovery must skip: the alias, a
                // foreign peer, an empty id, and one with no owner at all.
                remoteModel("zebra/model"),
                remoteModel("engine/Qwen3.8-27B", "yodia-smart-router", 262_144),
                remoteModel("ysr/auto", "yodia-smart-router", 65_536),
                remoteModel("lmstudio-model", "lmstudio"),
                remoteModel(""),
                { id: "ownerless" },
              ],
            }),
        }),
      ),
      (server) =>
        Effect.gen(function* () {
          const providers = yield* Provider.Service
          const modelState = yield* Model.Service
          const providerID = Provider.ID.make("yodia-smart-router")
          expect(YodiaSmartRouterPlugin.id).toBe("opencode.provider.yodia-smart-router")
          expect(ProviderPlugins.map((item) => item.id)).toContain("opencode.provider.yodia-smart-router")
          yield* addPlugin(server.url.origin, "5 millis")

          const model = yield* eventually(
            modelState.get(providerID, Model.ID.make("engine/Qwen3.8-27B")),
            (item) => item !== undefined,
          )
          expect(yield* providers.get(providerID)).toEqual({
            id: providerID,
            name: "Yodia Smart Router",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: `${server.url.origin}/v1`, provider: "yodia-smart-router", apiKey: "" },
            activation: "enabled",
          })
          expect(model).toMatchObject({
            modelID: "engine/Qwen3.8-27B",
            limit: { context: 262_144, output: 32_000 },
          })
          // The router alias is hidden; foreign peers are never adopted.
          expect(yield* modelState.get(providerID, Model.ID.make("ysr/auto"))).toBeUndefined()
          expect(yield* modelState.get(providerID, Model.ID.make("lmstudio-model"))).toBeUndefined()
          expect(yield* modelState.get(providerID, Model.ID.make("ownerless"))).toBeUndefined()
          // A model with no context_length still appears (no limit set).
          const zebra = yield* modelState.get(providerID, Model.ID.make("zebra/model"))
          expect(zebra?.name).toBe("zebra/model")
        }),
      (server) => Effect.promise(() => server.stop(true)),
    ),
  )

  it.live("sorts unsorted discovery, tolerates sparse and zero-context entries, and keeps tools off", () =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          fetch: () =>
            Response.json({
              object: "list",
              data: [
                { id: "zebra/model", owned_by: "yodia-smart-router", name: "Zebra" },
                // Sparse: no object, name, or context_length.
                { id: "alpha/model", owned_by: "yodia-smart-router" },
                // Zero context is not a usable limit, so the default stands.
                remoteModel("beta/model", "yodia-smart-router", 0),
                { id: "", owned_by: "yodia-smart-router" },
                { id: "ownerless" },
                remoteModel("foreign-model", "lmstudio"),
              ],
            }),
        }),
      ),
      (server) =>
        Effect.gen(function* () {
          const modelState = yield* Model.Service
          const providerID = Provider.ID.make("yodia-smart-router")
          yield* addPlugin(server.url.origin, "5 millis")

          yield* eventually(
            Effect.gen(function* () {
              const ids = (yield* modelState.all())
                .filter((model) => model.providerID === providerID)
                .map((model) => model.id)
              return ids.length === 3 ? ids : undefined
            }),
            (ids) => ids !== undefined,
          )
          // Discovery sorted the unsorted response before inserting models.
          const ids = (yield* modelState.all())
            .filter((model) => model.providerID === providerID)
            .map((model) => String(model.id))
          expect(ids).toEqual(["alpha/model", "beta/model", "zebra/model"])
          const alpha = yield* modelState.get(providerID, Model.ID.make("alpha/model"))
          const beta = yield* modelState.get(providerID, Model.ID.make("beta/model"))
          expect(alpha).toMatchObject({
            name: "alpha/model",
            limit: { context: 200_000, output: 32_000 },
            capabilities: { tools: false },
          })
          expect(beta).toMatchObject({
            limit: { context: 200_000, output: 32_000 },
            capabilities: { tools: false },
          })
          expect(yield* modelState.get(providerID, Model.ID.make("foreign-model"))).toBeUndefined()
        }),
      (server) => Effect.promise(() => server.stop(true)),
    ),
  )
})
