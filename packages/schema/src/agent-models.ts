export * as AgentModels from "./agent-models.js"

import { Option, Schema } from "effect"
import { Model } from "./model.js"

/**
 * Per-agent model picks for a session: `evo.agentModels` metadata holding
 * the last model the user explicitly committed for each agent in this
 * session. A session has one durable model (`session.model`, the model of
 * the current agent), so without this map the other agents' picks would
 * fall back to their configured models after a TUI restart. The map never
 * affects subagent inheritance, which reads `session.model` only.
 */
export const KEY = "evo.agentModels"

export const Picks = Schema.Record(Schema.String, Model.Ref)
export type Picks = Schema.Schema.Type<typeof Picks>

const decode = Schema.decodeUnknownOption(Picks)
export const from = (value: unknown) => Option.getOrUndefined(decode(value))

/** One agent's durable pick from a decoded map, if any. */
export const pick = (value: unknown, agentID: string) => from(value)?.[agentID]
