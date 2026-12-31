import { expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { SubagentModel } from "@opencode/core/subagent-model"
import { Global } from "@opencode/util/global"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([FSUtil.node, Global.node, Model.node]), [
    Global.node.replace(tempGlobalLayer),
    Model.node.replace(
      Layer.mock(Model.Service, {
        available: () =>
          Effect.succeed([
            { providerID: "provider", id: "model", variants: [] },
            { providerID: "local", id: "model", variants: [] },
          ] as unknown as Model.Info[]),
      }),
    ),
  ]),
)

test("a session's subagent preference wins over the global one", () => {
  expect(SubagentModel.preference({ "evo.subagent": "local/model" }, "edge/model")).toBe("local/model")
  expect(SubagentModel.preference({}, "edge/model")).toBe("edge/model")
  expect(SubagentModel.preference(undefined, undefined)).toBeUndefined()
  expect(SubagentModel.preference({ "evo.subagent": "" }, "edge/model")).toBe("edge/model")
})

it.effect("resolves session, global and unavailable subagent models", () =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    yield* Effect.promise(() => mkdir(global.config, { recursive: true }))
    yield* Effect.promise(() =>
      writeFile(path.join(global.config, "cli.json"), JSON.stringify({ subagent: { model: "provider/model" } })),
    )
    const models = yield* Model.Service
    expect(yield* SubagentModel.resolve(models, {})).toEqual({
      providerID: Provider.ID.make("provider"),
      id: Model.ID.make("model"),
    })
    expect(yield* SubagentModel.resolve(models, { metadata: { "evo.subagent": "local/model" } })).toEqual({
      providerID: Provider.ID.make("local"),
      id: Model.ID.make("model"),
    })
    expect(yield* SubagentModel.resolve(models, { metadata: { "evo.subagent": "missing/model" } })).toBeUndefined()
  }),
)

it.effect("agent model resolves, drops stale variants, and yields when gone", () =>
  Effect.gen(function* () {
    const models = yield* Model.Service
    expect(
      yield* SubagentModel.agentModel(
        models,
        Model.Ref.make({ providerID: Provider.ID.make("provider"), id: Model.ID.make("model") }),
      ),
    ).toEqual({
      providerID: Provider.ID.make("provider"),
      id: Model.ID.make("model"),
    })
    // A stale pinned variant is dropped; the model itself still applies.
    expect(
      yield* SubagentModel.agentModel(
        models,
        Model.Ref.make({
          providerID: Provider.ID.make("provider"),
          id: Model.ID.make("model"),
          variant: Model.VariantID.make("nope"),
        }),
      ),
    ).toEqual({
      providerID: Provider.ID.make("provider"),
      id: Model.ID.make("model"),
    })
    // A model that no longer resolves yields undefined so inheritance applies.
    expect(
      yield* SubagentModel.agentModel(
        models,
        Model.Ref.make({ providerID: Provider.ID.make("gone"), id: Model.ID.make("model") }),
      ),
    ).toBeUndefined()
    expect(yield* SubagentModel.agentModel(models, undefined)).toBeUndefined()
  }),
)
