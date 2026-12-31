export * as SubagentDepth from "./subagent-depth.js"

import { Effect } from "effect"
import { Config } from "../config.js"
import type { SessionSchema } from "./schema.js"

/** A session may narrow or widen its own subtree depth; the hard ceiling is 10. */
export const MAX_DEPTH = 10

export function limit(metadata: Readonly<Record<string, unknown>> | undefined, configured: number) {
  const value = metadata?.["evo.rlm.depth"]
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return configured
  return Math.min(MAX_DEPTH, value)
}

/** The configured limit if another generation of children would exceed it. */
export const reached = Effect.fnUntraced(function* <E>(
  parent: SessionSchema.Info,
  sessions: { readonly get: (id: SessionSchema.ID) => Effect.Effect<SessionSchema.Info | undefined, E> },
  config: Config.Interface,
) {
  const configured = Config.latest(yield* config.entries(), "experimental")?.subagent_depth ?? 2
  const depthLimit = limit(parent.metadata, configured)
  let current = parent
  for (let depth = 0; depth < depthLimit; depth++) {
    if (!current.parentID) return undefined
    const next = yield* sessions.get(current.parentID)
    if (!next) return undefined
    current = next
  }
  return depthLimit
})
