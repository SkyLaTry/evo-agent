import { EOL } from "node:os"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { listSkills, skillRoot } from "./common"

export default Runtime.handler(
  Commands.commands.skill.commands.list,
  Effect.fn("cli.skill.list")(function* () {
    const global = yield* Global.Service
    const roots = [
      { scope: "global", root: skillRoot({ config: global.config, cwd: process.cwd(), project: false }) },
      { scope: "project", root: skillRoot({ config: global.config, cwd: process.cwd(), project: true }) },
    ]
    const rows = (yield* Effect.forEach(roots, (item) =>
      Effect.map(Effect.promise(() => listSkills(item.root)), (skills) =>
        skills.map((skill) => ({ ...skill, scope: item.scope })),
      ),
    )).flat()
    if (rows.length === 0) {
      process.stdout.write("No skills installed" + EOL)
      return
    }
    const width = Math.max(...rows.map((row) => row.name.length))
    process.stdout.write(
      rows
        .map((row) => `${row.name.padEnd(width)}  ${row.scope.padEnd(7)}  ${row.description ?? ""}`.trimEnd())
        .join(EOL) + EOL,
    )
  }),
)
