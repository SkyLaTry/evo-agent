import { describe, expect } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { Effect, Fiber, Layer, Stream } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { CelebrateTool } from "@opencode/core/tool/plugin/celebrate"
import { CommandExecute } from "@opencode/schema/tui-event"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { TestDatabase } from "./lib/database"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const location = Location.Ref.make({ directory: AbsolutePath.make("/work/celebrate") })
const sessionID = Session.ID.make("ses_celebrate_tool_test")
const revert: Session.Interface["revert"] = {
  stage: () => Effect.die("unused"),
  clear: () => Effect.die("unused"),
  commit: () => Effect.die("unused"),
}

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Tool.node, Session.node, Bus.node, Database.node, FSUtil.node, Global.node]), [
    TestDatabase.replacement,
    Session.node.replace(Layer.mock(Session.Service, { get: () => Effect.succeed({ location } as any), revert })),
    Global.node.replace(tempGlobalLayer),
    ...toolNodeReplacements(),
  ]),
)

describe("CelebrateTool", () => {
  it.effect("publishes the celebration TUI command for the session's location", () =>
    Effect.gen(function* () {
      const global = yield* Global.Service
      // The tool runs in its own service context in this harness; pin the config
      // directory the same way a launched EVO process sees it.
      const previous = process.env.OPENCODE_CONFIG_DIR
      process.env.OPENCODE_CONFIG_DIR = global.config
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
          else process.env.OPENCODE_CONFIG_DIR = previous
        }),
      )
      yield* Effect.promise(() => mkdir(global.config, { recursive: true }))
      yield* Effect.promise(() =>
        writeFile(`${global.config}/cli.json`, JSON.stringify({ attention: { celebration: true } })),
      )
      const bus = yield* Bus.Service
      const events = yield* bus
        .subscribe(CommandExecute)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped)
      yield* Effect.yieldNow
      yield* registerToolPlugin(CelebrateTool.Plugin, { event: { subscribe: () => Stream.never } })
      const registry = yield* Tool.Service
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-celebrate", name: CelebrateTool.name, input: { reason: "tests pass" } },
      })
      expect(result).toMatchObject({
        status: "completed",
        output: { requested: true },
        metadata: { reason: "tests pass" },
      })
      const collected = yield* Fiber.join(events).pipe(Effect.timeout("2 seconds"))
      expect([...(collected as Iterable<any>)][0]?.data).toEqual({ command: "evo.celebrate" })
    }),
  )
})
