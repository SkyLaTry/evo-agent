export * as SpeakTool from "./speak.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { VoiceSpeak } from "@opencode/schema/tui-event"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Option, Schema } from "effect"
import path from "node:path"
import { Bus } from "../../bus.js"
import { Session } from "../../session.js"

export const name = "speak"

export const Input = Schema.Struct({
  text: Schema.String.annotate({ description: "The short text to read aloud" }),
})
export type Input = typeof Input.Type

export const Output = Schema.Struct({
  spoken: Schema.Boolean,
})
export type Output = typeof Output.Type

const TuiSettings = Schema.Struct({
  voice: Schema.optional(
    Schema.Struct({
      enabled: Schema.optional(Schema.Boolean),
      mode: Schema.optional(Schema.Literals(["full", "short"])),
    }),
  ),
})
const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(TuiSettings))

const DESCRIPTION = `Read a short spoken summary of your answer aloud, in place of the written reply being read back in full. Use it only when the user has voice on in short mode. Call it as the last step before your final written reply — never instead of it — with one to three sentences covering what was done and what to do next. The text is spoken out loud and does not appear in the transcript on its own, so give the complete answer as your final reply as usual; do not paste the spoken text into the reply verbatim or repeat it afterwards.`

export const Plugin = {
  id: "opencode.tool.speak",
  effect: Effect.fn("SpeakTool.Plugin")(function* (ctx: Context) {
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
              // Voice settings are TUI-local, so the tool reads the same cli.json
              // the /voice command writes. A missing or unparseable file means off.
              const directory = global.config
              const settings =
                (yield* fs
                  .readFileStringSafe(path.join(directory, "cli.json"))
                  .pipe(Effect.orElseSucceed(() => undefined))) ?? ""
              const voice = Option.match(decodeSettings(settings), {
                onNone: () => undefined,
                onSome: (value) => value.voice,
              })
              if (voice?.enabled !== true || voice.mode !== "short")
                return {
                  output: { spoken: false },
                  content: "Voice short mode is not enabled; give the full written reply as usual.",
                  metadata: {},
                }
              const session = yield* sessions
                .get(context.sessionID)
                .pipe(
                  Effect.mapError((error) => new ToolFailure({ message: "Session not found", error })),
                )
              // A subagent reports back to the root session, not to the user.
              if (session.parentID !== undefined)
                return {
                  output: { spoken: false },
                  content: "Voice short mode applies only to the root session.",
                  metadata: {},
                }
              yield* bus.publish(VoiceSpeak, { text: input.text, sessionID: context.sessionID }, { location: session.location })
              return {
                output: { spoken: true },
                content: "Spoken summary requested.",
                metadata: {},
              }
            }),
        })
      })
      .pipe(Effect.orDie)
  }),
}
