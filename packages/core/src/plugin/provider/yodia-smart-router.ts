import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const RemoteModel = Schema.Struct({
  id: Schema.String,
  object: Schema.String.pipe(Schema.optional),
  // Optional: one malformed entry must not kill discovery; the filter below
  // excludes entries whose owner is missing or is not this provider.
  owned_by: Schema.String.pipe(Schema.optional),
  name: Schema.String.pipe(Schema.optional),
  context_length: Schema.Int.pipe(Schema.optional),
})

const Response = Schema.Struct({ data: Schema.Array(RemoteModel) })

const providerID = "yodia-smart-router"

export const make = createLocalProviderPlugin({
  id: "opencode.provider.yodia-smart-router",
  providerID,
  name: "Yodia Smart Router",
  origin: "http://127.0.0.1:18765",
  discover: (client) =>
    Effect.gen(function* () {
      const response = yield* client.getJson("/v1/models", Response)
      return response.data
        // `ysr/auto` is a router alias, not a model: harnesses pick a concrete one.
        .filter((model) => model.owned_by === providerID && model.id.length > 0 && model.id !== "ysr/auto")
        .toSorted((a, b) => a.id.localeCompare(b.id))
    }),
  // Tool calling depends on the GGUF chat template and server flags, which
  // discovery does not report; keep tools off and let the engine decide.
  model: (item) => ({
    id: item.id,
    name: item.name || item.id,
    context: item.context_length,
  }),
})

export const YodiaSmartRouterPlugin = make()
