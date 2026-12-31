import { EOL } from "node:os"
import { Effect, Option } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { installSkill, skillRoot } from "./common"

export default Runtime.handler(
  Commands.commands.skill.commands.add,
  Effect.fn("cli.skill.add")(function* (input) {
    const global = yield* Global.Service
    const root = skillRoot({ config: global.config, cwd: process.cwd(), project: input.project })
    const { target, skill } = yield* Effect.tryPromise({
      try: () => installSkill({ source: input.source, root, name: Option.getOrUndefined(input.name) }),
      catch: (cause) => cause,
    })
    process.stdout.write(`Installed ${skill.name} at ${target}` + EOL)
  }),
)
