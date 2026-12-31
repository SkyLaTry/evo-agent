import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { removeSkill, skillRoot } from "./common"

export default Runtime.handler(
  Commands.commands.skill.commands.remove,
  Effect.fn("cli.skill.remove")(function* (input) {
    const global = yield* Global.Service
    const root = skillRoot({ config: global.config, cwd: process.cwd(), project: input.project })
    const target = yield* Effect.tryPromise({
      try: () => removeSkill(root, input.name),
      catch: (cause) => cause,
    })
    process.stdout.write(`Removed ${target}` + EOL)
  }),
)
