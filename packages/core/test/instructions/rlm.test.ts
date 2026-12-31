import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { RlmInstructions } from "@opencode/core/instructions/rlm"
import { readInitial, readUpdate, type State } from "../lib/instructions"

describe("RlmInstructions", () => {
  test("on renders the recursive decomposition guidance", async () => {
    const initial = await Effect.runPromise(readInitial(RlmInstructions.make(true)))
    expect(initial.values["evo/rlm"]).toEqual({ enabled: true })
    expect(initial.text).toContain("RLM is on for this session")
    expect(initial.text).toContain("Decompose programmatically")
    expect(initial.text).toContain("llm()")
    expect(initial.text).toContain("agent()")
  })

  test("off renders nothing on a fresh session", async () => {
    const initial = await Effect.runPromise(readInitial(RlmInstructions.make(false)))
    expect(initial.values).toEqual({})
    expect(initial.text).toBe("")
  })

  test("switching off emits a removed delta and announces stateless mode", async () => {
    const initial = await Effect.runPromise(readInitial(RlmInstructions.make(true)))
    const previous: State = { values: initial.values }
    const update = await Effect.runPromise(readUpdate(RlmInstructions.make(false), previous))
    expect(update.changed).toBe(true)
    expect(update.values).toEqual({})
    expect(update.text).toContain("RLM is off")
    expect(update.text).toContain("stateless")
  })

  test("switching back on re-renders the guidance", async () => {
    const initial = await Effect.runPromise(readInitial(RlmInstructions.make(true)))
    const off = await Effect.runPromise(readUpdate(RlmInstructions.make(false), { values: initial.values }))
    const on = await Effect.runPromise(readUpdate(RlmInstructions.make(true), { values: off.values }))
    expect(on.changed).toBe(true)
    expect(on.values["evo/rlm"]).toEqual({ enabled: true })
    expect(on.text).toContain("RLM is on for this session")
  })
})
