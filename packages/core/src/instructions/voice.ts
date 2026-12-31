export * as VoiceInstructions from "./voice.js"

import { Effect, Schema } from "effect"
import { Instructions } from "./index.js"

const VoiceState = Schema.Struct({
  mode: Schema.Literals(["short"]),
})
type VoiceState = Schema.Schema.Type<typeof VoiceState>

const key = Instructions.Key.make("evo/voice")
const codec = Schema.toCodecJson(VoiceState)

/**
 * Voice short mode: the user hears a brief spoken summary before the long
 * final reply, instead of the whole reply being read back once it lands.
 * This source tells the agent to call the `speak` tool as the last step
 * before its final written reply. Off (voice disabled or full mode) emits
 * a removal notice when the mode was previously active, so a session that
 * already carries the short-mode instruction is told to stop using it.
 */
export const make = (state: { readonly enabled: boolean; readonly mode: "full" | "short" }): Instructions.List =>
  Instructions.make({
    key,
    codec,
    read: Effect.succeed(
      state.enabled && state.mode === "short" ? ({ mode: "short" } as VoiceState) : Instructions.removed,
    ),
    render: {
      initial: () => text(),
      changed: () => text(),
      removed: () => "Voice short mode is now off. Do not call the speak tool; give the complete written reply as usual."
    },
  })

function text(): string {
  return [
    `Voice is on in short mode. Before your final written reply, call the speak tool once with a brief spoken summary: one to three sentences covering what was done and what the user should do next. The summary is read aloud immediately, so the user hears the outcome while the long reply is still being composed — that is the point of the mode.`,
    `Still write the complete answer as the final reply afterwards; the spoken summary replaces nothing and never appears in the transcript on its own. Keep it to plain prose: no markdown, lists, code, or file paths. Do not repeat the spoken text in the reply.`,
  ].join("\n")
}
