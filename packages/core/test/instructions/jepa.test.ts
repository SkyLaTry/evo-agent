import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { JepaInstructions } from "@opencode/core/instructions/jepa"
import { readInitial, readUpdate, type State } from "../lib/instructions"

describe("JepaInstructions", () => {
  test("off or absent renders nothing on a fresh session", async () => {
    for (const state of [undefined, { mode: "off" }, { mode: "bogus" }]) {
      const initial = await Effect.runPromise(readInitial(JepaInstructions.make(state)))
      expect(initial.values).toEqual({})
      expect(initial.text).toBe("")
    }
  })

  test("TEST renders mode, goal and recent predictions for the agent", async () => {
    const initial = await Effect.runPromise(
      readInitial(
        JepaInstructions.make({
          mode: "test",
          goal: "keep the fan on while the sensor reads high",
          attachedSessionID: "ses_sidecar",
          log: ["heuristic: GPIO 17 is high — predict toggle GPIO 27"],
        }),
      ),
    )
    expect(initial.values["evo/jepa"]).toMatchObject({ mode: "test" })
    expect(initial.text).toContain("JEPA is TEST")
    expect(initial.text).toContain("keep the fan on")
    expect(initial.text).toContain("GPIO 17 is high")
    expect(initial.text).toContain("not an agent or subagent")
  })

  test("switching to off emits a removed delta", async () => {
    const initial = await Effect.runPromise(readInitial(JepaInstructions.make({ mode: "real" })))
    const previous: State = { values: initial.values }
    const update = await Effect.runPromise(readUpdate(JepaInstructions.make(undefined), previous))
    expect(update.changed).toBe(true)
    expect(update.values).toEqual({})
  })
})
