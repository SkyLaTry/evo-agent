import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const RemoteModel = Schema.Struct({
  type: Schema.String,
  key: Schema.String,
  display_name: Schema.String,
  architecture: Schema.NullOr(Schema.String).pipe(Schema.optional),
  loaded_instances: Schema.Array(
    Schema.Struct({
      config: Schema.Struct({ context_length: Schema.Int }),
    }),
  ),
  // Null for decision models whose context is unknown.
  max_context_length: Schema.NullOr(Schema.Int),
  capabilities: Schema.Struct({
    vision: Schema.Boolean,
    trained_for_tool_use: Schema.Boolean,
  }).pipe(Schema.optional),
  has_vision_adapter: Schema.Boolean.pipe(Schema.optional),
})

const Response = Schema.Struct({ models: Schema.Array(RemoteModel) })

export const make = createLocalProviderPlugin({
  id: "opencode.provider.lmstudio",
  providerID: "lmstudio",
  name: "LM Studio",
  origin: "http://127.0.0.1:1234",
  stripPathSuffix: /\/(?:api\/)?v1$/,
  discover: (client) =>
    Effect.gen(function* () {
      const response = yield* client.getJson("/api/v1/models", Response)
      return response.models
        .filter((model) => (model.type === "llm" || model.type === "decision") && model.key.length > 0)
        .toSorted((a, b) => a.key.localeCompare(b.key))
    }),
  model: (item) => ({
    id: item.key,
    name: item.display_name || item.key,
    family: item.architecture,
    type: item.type === "decision" ? "decision" : "chat",
    tools: item.capabilities?.trained_for_tool_use,
    vision: item.capabilities?.vision ?? item.has_vision_adapter,
    // Maximum window, not the loaded one: a model loaded at 16K still has a
    // native maximum (max_context_length), and /models shows the maximum.
    // Loaded instances only supply a value when the maximum is unknown.
    context:
      typeof item.max_context_length === "number" && item.max_context_length > 0
        ? item.max_context_length
        : item.loaded_instances.length === 0
          ? item.max_context_length
          : Math.min(...item.loaded_instances.map((instance) => instance.config.context_length)),
  }),
})

export const LMStudioPlugin = make()
