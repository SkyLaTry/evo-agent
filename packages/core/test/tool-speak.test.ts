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
import { SpeakTool } from "@opencode/core/tool/plugin/speak"
import { VoiceSpeak } from "@opencode/schema/tui-event"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { TestDatabase } from "./lib/database"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const location = Location.Ref.make({ directory: AbsolutePath.make("/work/speak") })
const sessionID = Session.ID.make("ses_speak_tool_test")
const revert: Session.Interface["revert"] = {
  stage: () => Effect.die("unused"),
  clear: () => Effect.die("unused"),
  commit: () => Effect.die("unused"),
}

let childSession = false

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Tool.node, Session.node, Bus.node, Database.node, FSUtil.node, Global.node]), [
    TestDatabase.replacement,
    Session.node.replace(
      Layer.mock(Session.Service, {
        get: () =>
          Effect.succeed(
            childSession ? ({ location, parentID: Session.ID.make("ses_speak_parent") } as any) : ({ location } as any),
          ),
        revert,
      }),
    ),
    Global.node.replace(tempGlobalLayer),
    ...toolNodeReplacements(),
  ]),
)

describe("SpeakTool", () => {
  it.effect("publishes the spoken summary in short mode", () =>
    Effect.gen(function* () {
      const global = yield* Global.Service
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
        writeFile(`${global.config}/cli.json`, JSON.stringify({ voice: { enabled: true, mode: "short" } })),
      )
      const bus = yield* Bus.Service
      const events = yield* bus
        .subscribe(VoiceSpeak)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped)
      yield* Effect.yieldNow
      yield* registerToolPlugin(SpeakTool.Plugin, { event: { subscribe: () => Stream.never } })
      const registry = yield* Tool.Service
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-speak", name: SpeakTool.name, input: { text: "All done." } },
      })
      expect(result).toMatchObject({ status: "completed", output: { spoken: true } })
      const collected = yield* Fiber.join(events).pipe(Effect.timeout("2 seconds"))
      expect([...(collected as Iterable<any>)][0]?.data).toEqual({ text: "All done.", sessionID })
    }),
  )

  it.effect("does not speak from a subagent session", () =>
    Effect.gen(function* () {
      const global = yield* Global.Service
      childSession = true
      yield* Effect.addFinalizer(() => Effect.sync(() => (childSession = false)))
      yield* Effect.promise(() => mkdir(global.config, { recursive: true }))
      yield* Effect.promise(() =>
        writeFile(`${global.config}/cli.json`, JSON.stringify({ voice: { enabled: true, mode: "short" } })),
      )
      yield* registerToolPlugin(SpeakTool.Plugin, { event: { subscribe: () => Stream.never } })
      const registry = yield* Tool.Service
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-speak-child", name: SpeakTool.name, input: { text: "All done." } },
      })
      expect(result).toMatchObject({ status: "completed", output: { spoken: false } })
    }),
  )

  it.effect("reports not spoken in full mode", () =>
    Effect.gen(function* () {
      const global = yield* Global.Service
      yield* Effect.promise(() => mkdir(global.config, { recursive: true }))
      yield* Effect.promise(() =>
        writeFile(`${global.config}/cli.json`, JSON.stringify({ voice: { enabled: true, mode: "full" } })),
      )
      yield* registerToolPlugin(SpeakTool.Plugin, { event: { subscribe: () => Stream.never } })
      const registry = yield* Tool.Service
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-speak-full", name: SpeakTool.name, input: { text: "All done." } },
      })
      expect(result).toMatchObject({ status: "completed", output: { spoken: false } })
    }),
  )
})
