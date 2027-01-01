export * as CelebrateTool from "./celebrate.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { CommandExecute } from "@opencode/schema/tui-event"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Option, Schema } from "effect"
import path from "node:path"
import { Bus } from "../../bus.js"
import { Session } from "../../session.js"

export const name = "celebrate"

export const Input = Schema.Struct({
  reason: Schema.optional(Schema.String).annotate({ description: "What is worth celebrating" }),
})
export type Input = typeof Input.Type

export const Output = Schema.Struct({
  requested: Schema.Boolean,
})
export type Output = typeof Output.Type

const TuiSettings = Schema.Struct({
  attention: Schema.optional(Schema.Struct({ celebration: Schema.optional(Schema.Boolean) })),
})
const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(TuiSettings))

const DESCRIPTION = `Play the user's short celebration sound. Use it after a genuine success the user would enjoy noticing (a finished task, a fixed bug, a passing suite), not for routine steps or failures. The sound is configurable: it is silent when the user disabled celebration sounds, so do not mention silence as an error.`

export const Plugin = {
  id: "opencode.tool.celebrate",
  effect: Effect.fn("CelebrateTool.Plugin")(function* (ctx: Context) {
    const bus = yield* Bus.Service
    const sessions = yield* Session.Service
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name,
          description: DESCRIPTION,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              // The toggle is TUI-local, so the tool reads the same cli.json the
              // settings dialog writes. A missing or unparseable file means off.
              const directory = global.config
              const settings =
                (yield* fs
                  .readFileStringSafe(path.join(directory, "cli.json"))
                  .pipe(Effect.orElseSucceed(() => undefined))) ?? ""
              const enabled = Option.match(decodeSettings(settings), {
                onNone: () => false,
                onSome: (value) => value.attention?.celebration === true,
              })
              if (!enabled)
                return {
                  output: { requested: false },
                  content: "Celebration sounds are disabled by the user.",
                  metadata: {},
                }
              const session = yield* sessions
                .get(context.sessionID)
                .pipe(
                  Effect.mapError((error) => new ToolFailure({ message: "Session not found", error })),
                )
              yield* bus.publish(
                CommandExecute,
                { command: "evo.celebrate" },
                { location: session.location },
              )
              return {
                output: { requested: true },
                content: "Celebration sound requested.",
                metadata: input.reason ? { reason: input.reason } : {},
              }
            }),
        })
      })
      .pipe(Effect.orDie)
  }),
}
