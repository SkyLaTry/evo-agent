export * as Jepa from "./jepa.js"

import { Option, Schema } from "effect"
import { SessionID } from "./session-id.js"
import { optional } from "./schema.js"

/**
 * JEPA (Joint Embedding Predictive Architecture, Meta's V-JEPA 2 line,
 * Assran et al.) is a latent world model: it predicts future embeddings
 * instead of pixels, so a planner can reason about actions before acting.
 * EVO runs a JEPA policy bridge as a parallel, attached sidecar to a
 * normal session — never an agent or subagent. The bridge senses enabled
 * devices, asks a local model for a predicted action, and either logs it
 * (TEST, the default) or dispatches it through a safe adapter (REAL).
 */

export const KEY = "evo.jepa"
export const ATTACHED_KEY = "evo.jepa.attached"

export const Mode = Schema.Literals(["off", "test", "real"])
export type Mode = Schema.Schema.Type<typeof Mode>

/** Where a mode value comes from: absent or invalid means off. */
export function modeOf(value: unknown): Mode {
  return value === "test" || value === "real" ? value : "off"
}

export const DeviceKind = Schema.Literals(["sensor", "actuator", "interface"])
export type DeviceKind = Schema.Schema.Type<typeof DeviceKind>

export const DeviceSource = Schema.Literals(["gpio", "serial", "i2c", "usb", "camera", "input"])
export type DeviceSource = Schema.Schema.Type<typeof DeviceSource>

/** One discovered device, as reported by the host's sysfs/dev tree. */
export interface Device extends Schema.Schema.Type<typeof Device> {}
export const Device = Schema.Struct({
  /** Stable discovery id, e.g. `serial-dev-ttyusb0`. */
  id: Schema.String,
  name: Schema.String,
  kind: DeviceKind,
  source: DeviceSource,
  /** Host path or endpoint, e.g. `/dev/ttyUSB0`, `/sys/class/gpio/gpio17`. */
  path: Schema.String,
  /** Physical position when the host reports one; absent means unknown, never guessed. */
  position: optional(
    Schema.Struct({ x: Schema.Number, y: Schema.Number, z: Schema.Number }),
  ),
  /** Free-form host facts (direction, vendor, unit) for display and adapters. */
  details: optional(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "Jepa.Device" })

export interface Config extends Schema.Schema.Type<typeof Config> {}
export const Config = Schema.Struct({
  /** Local policy provider/model; JEPA runs locally only. */
  providerID: optional(Schema.String),
  modelID: optional(Schema.String),
  /** Per-device enablement keyed by discovery id; absent means disabled. */
  devices: optional(Schema.Record(Schema.String, Schema.Boolean)),
  /** Sensing/prediction loop interval in milliseconds. */
  pollMs: optional(Schema.Int.check(Schema.isGreaterThan(0))),
}).annotate({ identifier: "Jepa.Config" })
/** Activation state stamped on the session JEPA was switched on from. */
export interface State extends Schema.Schema.Type<typeof State> {}
export const State = Schema.Struct({
  mode: optional(Mode),
  /**
   * Goal the local policy should plan toward, set in the JEPA menu and
   * injected into both the policy prompt and the agent's instructions —
   * the high-level LLM/human goal paired with the world-model loop.
   */
  goal: optional(Schema.String),
  /** The parallel attached session holding the action log; no parentID, never a child. */
  attachedSessionID: optional(SessionID),
  /** Bounded action log mirrored into the attached session's metadata. */
  log: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Jepa.State" })


/** One predicted action, as the sidebar chat view renders it. */
export interface Action extends Schema.Schema.Type<typeof Action> {}
export const Action = Schema.Struct({
  id: Schema.String,
  /** Epoch millis. */
  time: Schema.Number,
  kind: Schema.Literals(["sense", "predict", "act", "blocked", "error"]),
  deviceID: optional(Schema.String),
  text: Schema.String,
  mode: Schema.Literals(["test", "real"]),
  /** Whether a REAL action was actually dispatched (never true in test). */
  applied: optional(Schema.Boolean),
  confidence: optional(Schema.Number),
}).annotate({ identifier: "Jepa.Action" })


const decodeConfig = Schema.decodeUnknownOption(Config)
export const configOf = (value: unknown) => Option.getOrUndefined(decodeConfig(value))

const decodeState = Schema.decodeUnknownOption(State)
export const stateOf = (value: unknown) => Option.getOrUndefined(decodeState(value))
