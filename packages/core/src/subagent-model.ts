export * as SubagentModel from "./subagent-model.js"

import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Option, Schema } from "effect"
import path from "node:path"
import { Model } from "./model.js"

/** Session metadata key holding this session's subagent model preference. */
export const METADATA_KEY = "evo.subagent"

const TuiSettings = Schema.Struct({
  subagent: Schema.optional(Schema.Struct({ model: Schema.optional(Schema.String) })),
})
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(TuiSettings))

/** The configured reference: a session's own choice, else the global cli.json choice. */
export function preference(metadata: Readonly<Record<string, unknown>> | undefined, global: string | undefined) {
  const session = metadata?.[METADATA_KEY]
  return typeof session === "string" && session.length > 0 ? session : global
}

// Optional services keep this callable from tool contexts that do not declare
// filesystem access; without them only the session metadata preference applies.
const globalPreference = Effect.gen(function* () {
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FSUtil.Service))
  const global = Option.getOrUndefined(yield* Effect.serviceOption(Global.Service))
  if (!fs || !global) return undefined
  const directory = global.config
  const text =
    (yield* fs
      .readFileStringSafe(path.join(directory, "cli.json"))
      .pipe(Effect.orElseSucceed(() => undefined))) ?? ""
  return Option.getOrUndefined(decode(text))?.subagent?.model
})

/**
 * The default model for a session's subagents, from the session's metadata or
 * the TUI's global setting. Unknown or unavailable ids are ignored so the
 * agent's own model or the inherited one still applies.
 */
export const resolve = Effect.fn("SubagentModel.resolve")(function* (models: Model.Interface, parent: {
  readonly metadata?: Readonly<Record<string, unknown>>
}) {
  const global = yield* globalPreference
  const reference = preference(parent.metadata, global)
  if (reference === undefined) return
  return yield* Model.resolveRef(models, reference).pipe(Effect.orElseSucceed(() => undefined))
})

/**
 * An agent's configured model, kept only while it still resolves to an
 * available chat model. A stale variant is dropped (the model stays); a
 * model that no longer resolves yields undefined so the inherited parent
 * model applies instead of failing the spawn.
 */
export const agentModel = Effect.fn("SubagentModel.agentModel")(function* (
  models: Model.Interface,
  ref: Model.Ref | undefined,
) {
  if (!ref) return undefined
  const withVariant = ref.variant ? `${ref.providerID}/${ref.id}#${ref.variant}` : `${ref.providerID}/${ref.id}`
  const resolved = yield* Model.resolveRef(models, withVariant).pipe(Effect.orElseSucceed(() => undefined))
  if (resolved) return resolved
  if (!ref.variant) return undefined
  return yield* Model.resolveRef(models, `${ref.providerID}/${ref.id}`).pipe(Effect.orElseSucceed(() => undefined))
})
