export * as JepaInstructions from "./jepa.js"

import { Effect, Schema } from "effect"
import { Jepa } from "@opencode/schema/jepa"
import { Instructions } from "./index.js"

const JepaState = Schema.Struct({
  mode: Jepa.Mode,
  goal: Schema.optional(Schema.String),
  attachedSessionID: Schema.optional(Schema.String),
  log: Schema.optional(Schema.Array(Schema.String)),
})
type JepaState = Schema.Schema.Type<typeof JepaState>

const key = Instructions.Key.make("evo/jepa")
const codec = Schema.toCodecJson(JepaState)

/**
 * JEPA is a parallel attached sidecar to this session, never an agent or
 * subagent: a local policy model senses enabled devices and predicts
 * actions, logged (TEST) or dispatched to actuators (REAL). This source
 * tells the normal agent that loop exists, what goal it plans toward, and
 * what it most recently predicted — so the agent can reason about hardware
 * state instead of assuming it, and set expectations for the user.
 * Absent or off emits no text, so a fresh session stays upstream-exact.
 */
export const make = (state: unknown): Instructions.List => {
  const decoded = Jepa.stateOf(state)
  const active = decoded !== undefined && Jepa.modeOf(decoded.mode) !== "off"
  return Instructions.make({
    key,
    codec,
    read: Effect.succeed(
      active
        ? {
            mode: Jepa.modeOf(decoded.mode),
            ...(decoded.goal ? { goal: decoded.goal } : {}),
            ...(decoded.attachedSessionID ? { attachedSessionID: String(decoded.attachedSessionID) } : {}),
            ...(decoded.log && decoded.log.length > 0 ? { log: decoded.log.slice(-5) } : {}),
          }
        : Instructions.removed,
    ),
    render: {
      initial: (current) => text(current),
      changed: (_previous, current) => text(current),
      removed: () => undefined,
    },
  })
}

function text(state: JepaState): string {
  const parts = [
    `JEPA is ${state.mode.toUpperCase()} for this session. A local policy model runs in parallel on this session's attached sidecar (session ${state.attachedSessionID ?? "unknown"}), sensing enabled devices and predicting actions — TEST predicts and logs only; REAL writes validated actions to enabled actuators. JEPA is not an agent or subagent and does not share this conversation; its predictions arrive through this notice, and its full log lives in the attached session. Do not claim an action was applied unless a log entry below says so, and do not issue hardware commands through tools on JEPA's behalf.`,
    `Asimov's Rules of Robotics bind the JEPA loop: First, never injure a person or let one come to harm through inaction — never actuate toward harm, in either mode. Second, stay within the goal set for this session; anything outside it is a request to the user, not an action to take. Third, preserve the safety of the devices themselves only insofar as it serves those two. A prediction you would not defend as safe should be logged and surfaced, not executed.`,
    ...(state.goal ? [`JEPA goal: ${state.goal}`] : []),
    ...(state.log ? [`Recent JEPA entries:\n${state.log.map((entry) => `- ${entry}`).join("\n")}`] : []),
  ]
  return parts.join("\n")
}
