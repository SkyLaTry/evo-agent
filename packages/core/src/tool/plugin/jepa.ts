export * as JepaTool from "./jepa.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Jepa } from "@opencode/schema/jepa"
import { ToolFailure } from "@opencode/ai/effect"
import { Config } from "../../config.js"
import { Session } from "../../session.js"
import { SessionSchema } from "../../session/schema.js"

export const name = "jepa"

export const Input = Schema.Struct({
  action: Schema.Literals(["status", "enable", "disable", "goal", "mode"])
    .annotate({ description: "What to do: status, enable, disable, goal, mode." }),
  deviceID: Schema.optional(Schema.String).annotate({
    description: "Discovered device id for enable/disable, e.g. gpio-sys-class-gpio-gpio17.",
  }),
  goal: Schema.optional(Schema.String).annotate({
    description: "Goal the JEPA policy plans toward; omit to clear.",
  }),
  mode: Schema.optional(Schema.Literals(["off", "test"])).annotate({
    description: "JEPA mode. REAL is refused here: it dispatches to hardware and must be confirmed by the user in /jepa.",
  }),
})

const description = [
  "Control the JEPA world-model bridge attached to this session: read its status, tick sensors/actuators on or off, set the goal it plans toward, or switch it between off and test.",
  "REAL mode is never set from here — it dispatches to hardware and must be confirmed by the user in the /jepa menu.",
].join(" ")

const Output = Schema.String

export const Plugin = {
  id: "opencode.tool.jepa",
  effect: Effect.fn("JepaTool.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const sessions = yield* Session.Service

    const stateOf = (sessionID: SessionSchema.ID) =>
      sessions
        .get(sessionID)
        .pipe(Effect.map((session) => Jepa.stateOf(session.metadata?.[Jepa.KEY])), Effect.orElseSucceed(() => undefined))

    const writeState = (sessionID: SessionSchema.ID, state: Jepa.State) =>
      sessions
        .get(sessionID)
        .pipe(
          Effect.flatMap((session) => sessions.setMetadata({ sessionID, metadata: { ...session.metadata, [Jepa.KEY]: state } })),
          Effect.catchTags({
            "Session.NotFoundError": (error) => Effect.fail(new ToolFailure({ message: `session not found: ${String(error)}` })),
          }),
        )

    const enabledDevices = () =>
      config
        .entries()
        .pipe(
          Effect.map((entries) => {
            for (let index = entries.length - 1; index >= 0; index--) {
              const entry = entries[index]
              const devices = entry && "info" in entry ? entry.info.jepa?.devices : undefined
              if (devices) return Object.entries(devices).filter(([, enabled]) => enabled).map(([id]) => id)
            }
            return [] as string[]
          }),
          Effect.orElseSucceed(() => [] as string[]),
        )

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const sessionID = context.sessionID as SessionSchema.ID
              if (input.action === "enable" || input.action === "disable") {
                if (!input.deviceID) return yield* new ToolFailure({ message: "enable/disable needs a deviceID" })
                if (!config.update) return yield* new ToolFailure({ message: "config update unavailable" })
                yield* config
                  .update({ jepa: { devices: { [input.deviceID]: input.action === "enable" } } })
                  .pipe(
                    Effect.catchTags({
                      FileSystemError: (error) => Effect.fail(new ToolFailure({ message: `config update failed: ${error.message}` })),
                      PlatformError: (error) => Effect.fail(new ToolFailure({ message: `config update failed: ${String(error)}` })),
                    }),
                    Effect.catchDefect((defect) => Effect.fail(new ToolFailure({ message: `config update failed: ${String(defect)}` }))),
                  )
                return {
                  output: `JEPA device ${input.deviceID} ${input.action === "enable" ? "enabled" : "disabled"}. The sidebar picks it up on its next poll.`,
                }
              }
              if (input.action === "mode") {
                if (input.mode === undefined) return yield* new ToolFailure({ message: "mode needs off or test" })
                const current = (yield* stateOf(sessionID)) ?? {}
                yield* writeState(sessionID, { ...current, mode: input.mode })
                return { output: `JEPA mode is now ${input.mode.toUpperCase()}. REAL stays user-confirmed in /jepa.` }
              }
              if (input.action === "goal") {
                const current = (yield* stateOf(sessionID)) ?? {}
                yield* writeState(sessionID, { ...current, goal: input.goal })
                return { output: input.goal ? `JEPA goal set: ${input.goal}` : "JEPA goal cleared" }
              }
              const current = (yield* stateOf(sessionID)) ?? {}
              const devices = yield* enabledDevices()
              return {
                output: [
                  `JEPA mode: ${Jepa.modeOf(current.mode).toUpperCase()}`,
                  `goal: ${current.goal ?? "none"}`,
                  `enabled devices: ${devices.length ? devices.join(", ") : "none"}`,
                  current.attachedSessionID ? `attached sidecar session: ${current.attachedSessionID}` : "no attached sidecar yet",
                ].join("\n"),
              }
            }),
        }),
      )
  }),
}


