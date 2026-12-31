import { describe, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect, Exit } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Harness } from "@opencode/core/harness"
import { applyProposalError, autoRefineDue, overview, parseProposal, parseReview } from "@opencode/core/plugin/harness"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const entry = (title: string, content: string) => ({ title, content })
const document = (entries: Record<string, Record<string, { title: string; content: string }>>) =>
  JSON.stringify({ schema: 1, entries })

describe("proposal parsing", () => {
  test("reads JSON from prose and forces the requested scope", () => {
    const text = [
      "Here is the proposal:",
      "```json",
      JSON.stringify({
        summary: "Remember tabs",
        rationale: "The user asked twice",
        expectedOutcome: "Tabs by default",
        edits: [{ action: "create", kind: "memory", title: "Tabs", content: "Use tabs", reason: "asked twice" }],
      }),
      "```",
    ].join("\n")
    expect(parseProposal(text, "global")).toMatchObject({
      scope: "global",
      summary: "Remember tabs",
      edits: [{ action: "create", kind: "memory", title: "Tabs" }],
    })
    expect(parseProposal("no json here", "local")).toBeUndefined()
    expect(
      parseProposal('{"summary":"s","rationale":"r","expectedOutcome":"e","edits":[]}', "local")?.edits,
    ).toEqual([])
  })

  test("auto proposals need a reason on every edit", () => {
    const unreasoned = JSON.stringify({
      summary: "s",
      rationale: "r",
      expectedOutcome: "e",
      edits: [{ action: "create", kind: "memory", title: "Tabs", content: "Use tabs" }],
    })
    expect(parseProposal(unreasoned, "local")).toBeDefined()
    expect(parseProposal(unreasoned, "local", { requireReasons: true })).toBeUndefined()
    const reasoned = unreasoned.replace('"content":"Use tabs"', '"content":"Use tabs","reason":"asked twice"')
    expect(parseProposal(reasoned, "local", { requireReasons: true })).toBeDefined()
  })
})

describe("apply re-enforcement", () => {
  const proposal = (edits: Harness.Proposal["edits"]) => ({
    summary: "s",
    rationale: "r",
    expectedOutcome: "e",
    scope: "local" as const,
    edits,
  })
  const reasoned = { action: "create" as const, kind: "memory" as const, title: "Tabs", content: "Use tabs", reason: "asked twice" }

  test("accepts reasoned proposals and empty edit lists", () => {
    expect(applyProposalError(proposal([reasoned]))).toBeUndefined()
    expect(applyProposalError(proposal([]))).toBeUndefined()
  })

  test("rejects edits without a reason and proposals over the edit limit", () => {
    expect(
      applyProposalError(proposal([{ action: "create", kind: "memory", title: "Tabs", content: "Use tabs" }])),
    ).toContain("reason")
    expect(applyProposalError(proposal([{ ...reasoned, reason: "  " }]))).toContain("reason")
    expect(applyProposalError(proposal(Array.from({ length: 13 }, () => reasoned)))).toContain("more than 12 edits")
  })
})

describe("automatic review gate", () => {
  test("fires on the configured interval or after compaction, only when enabled", () => {
    const settings = { auto: true, interval: 10 }
    expect(autoRefineDue({ steps: 9, compacted: false, settings })).toBe(false)
    expect(autoRefineDue({ steps: 10, compacted: false, settings })).toBe(true)
    expect(autoRefineDue({ steps: 0, compacted: true, settings })).toBe(true)
    expect(autoRefineDue({ steps: 10, compacted: true, settings: { auto: false, interval: 10 } })).toBe(false)
  })

  test("parses the review decision and instructions", () => {
    expect(parseReview('ok {"shouldRefine":true,"instructions":"remember tabs"}')).toMatchObject({
      shouldRefine: true,
      instructions: "remember tabs",
    })
    expect(parseReview("no json")).toBeUndefined()
  })
})

describe("harness documents", () => {
  test("a missing or corrupt document reads as empty", () => {
    for (const text of [undefined, "", "{not json", JSON.stringify({ entries: { prompt: "nope" } })]) {
      const parsed = Harness.parse(text, "global")
      expect(parsed.entries.prompt).toEqual({})
      expect(Harness.render(parsed)).toBe("")
    }
  })

  test("a local entry with the same id is kept beside the global one and marked local", () => {
    const global = Harness.parse(document({ prompt: { shared: entry("Shared", "global text") } }), "global")
    const local = Harness.parse(
      document({ prompt: { shared: entry("Shared", "local text") }, memory: { note: entry("Note", "remember") } }),
      "local",
    )
    const merged = Harness.merge(global, local)
    expect(Object.keys(merged.entries.prompt)).toEqual(["shared", "local:shared"])
    expect(merged.entries.prompt["shared"]!.scope).toBe("global")
    expect(merged.entries.prompt["local:shared"]!.scope).toBe("local")
    expect(merged.entries.memory.note!.scope).toBe("local")

    const text = Harness.render(merged)
    expect(text).toContain("### Shared [global:shared]")
    expect(text).toContain("global text")
    expect(text).toContain("### Shared [local:shared]")
    expect(text).toContain("local text")
    expect(text).toContain("## Memory")
  })

  test("the proposal overview names entries by their resolvable id", () => {
    const global = Harness.parse(document({ memory: { shared: entry("Shared", "global text") } }), "global")
    const local = Harness.parse(document({ memory: { shared: entry("Shared", "local text") } }), "local")
    const merged = Harness.merge(global, local)
    const text = overview(merged)
    // The merged key for a collision is local:shared, but edits apply against
    // the scope file's raw keys — the overview must show what resolves.
    expect(text).toContain("[shared] memory (global)")
    expect(text).toContain("[shared] memory (local)")
    expect(text).not.toContain("[local:shared]")
  })

  test("edits validate and a rollback inverts what they wrote", () => {
    const document = Harness.parse(undefined, "global")
    const created = Harness.applyEdits(
      document.entries,
      [{ action: "create", kind: "prompt", title: "Rule", content: "one" }],
      { scope: "global", now: "now" },
    )
    expect(created.entries.prompt.rule?.content).toBe("one")
    expect(created.applied[0]?.action).toBe("create")

    const refinement = {
      id: "refine_1",
      scope: "global" as const,
      trigger: "manual",
      created_at: "now",
      edits: created.applied,
    }
    const rolled = Harness.rollbackEdits(created.entries, refinement, { now: "later" })
    expect(rolled.entries.prompt.rule).toBeUndefined()

    expect(() =>
      Harness.applyEdits(document.entries, [{ action: "update", kind: "prompt", id: "missing" }], {
        scope: "global",
        now: "now",
      }),
    ).toThrow("does not exist")

    const changed = structuredClone(created.entries)
    changed.prompt.rule = { ...changed.prompt.rule!, content: "changed elsewhere" }
    expect(() => Harness.rollbackEdits(changed, refinement, { now: "later" })).toThrow("changed after refinement")
  })

  test("long entries are clipped and the whole block stays bounded", () => {
    const parsed = Harness.parse(
      document({
        prompt: Object.fromEntries(
          Array.from({ length: 20 }, (_, index) => [`entry-${index}`, entry(`Entry ${index}`, "x".repeat(3000))]),
        ),
      }),
      "global",
    )
    const text = Harness.render(parsed)
    expect(text.length).toBeLessThanOrEqual(16_400)
    expect(text).toContain("…")
    expect(text).toContain("more harness entries omitted")
  })
})

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([FSUtil.node, Global.node, Harness.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

it.effect("applies a proposal, rejects a stale baseline and rolls it back", () =>
  Effect.gen(function* () {
    const harness = yield* Harness.Service
    const baseline = Harness.digest(yield* harness.load("ses_writer"))
    const proposal = {
      summary: "Remember the preference",
      rationale: "The user said it twice",
      expectedOutcome: "Future turns follow it",
      scope: "local" as const,
      edits: [{ action: "create" as const, kind: "memory" as const, title: "Preference", content: "Use tabs" }],
    }
    const refinement = yield* harness.apply({ sessionID: "ses_writer", proposal, baseline, trigger: "auto" })
    expect(refinement.edits.map((edit) => edit.action)).toEqual(["create"])
    expect((yield* harness.load("ses_writer")).entries.memory.preference?.content).toBe("Use tabs")

    const conflict = yield* harness
      .apply({
        sessionID: "ses_writer",
        proposal: { ...proposal, edits: [{ action: "create", kind: "memory", title: "Another", content: "x" }] },
        baseline,
      })
      .pipe(Effect.flip)
    expect(conflict._tag).toBe("Harness.ConflictError")

    yield* harness.rollback({ sessionID: "ses_writer", refinementID: refinement.id })
    expect((yield* harness.load("ses_writer")).entries.memory.preference).toBeUndefined()
    expect((yield* harness.history("ses_writer")).map((item) => item.trigger)).toEqual(["auto", "rollback"])
  }),
)

it.effect("loads global and session files, with the session scope winning", () =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const harness = yield* Harness.Service
    yield* Effect.promise(() => mkdir(path.join(global.config, "harness"), { recursive: true }))
    yield* Effect.promise(() => mkdir(path.join(global.state, "harness"), { recursive: true }))
    yield* Effect.promise(() =>
      writeFile(
        path.join(global.config, "harness", "harness_state.json"),
        document({ prompt: { rule: entry("Rule", "global rule") } }),
      ),
    )
    yield* Effect.promise(() =>
      writeFile(
        path.join(global.state, "harness", "ses_test.json"),
        document({ prompt: { rule: entry("Rule", "session rule") } }),
      ),
    )

    const loaded = yield* harness.load("ses_test")
    expect(Object.keys(loaded.entries.prompt)).toEqual(["rule", "local:rule"])
    const text = yield* harness.text("ses_test")
    expect(text).toContain("global rule")
    expect(text).toContain("session rule")
    expect(text).toContain("[local:rule]")

    // The same merged state is what the system-prompt instruction source renders.
    const source = harness.instructions("ses_test")[0]!
    const value = yield* source.read
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected harness state")
    expect(source.initial(value)).toContain("global rule")
    expect(source.initial(value)).toContain("session rule")
  }),
)

it.effect("caps the refinement log, keeping the most recent", () =>
  Effect.gen(function* () {
    const harness = yield* Harness.Service
    const ids: string[] = []
    for (let index = 0; index < 101; index++) {
      const baseline = yield* harness.digest("local", "ses_cap")
      const refinement = yield* harness.apply({
        sessionID: "ses_cap",
        proposal: {
          summary: "s",
          rationale: "r",
          expectedOutcome: "e",
          scope: "local" as const,
          edits: [{ action: "create" as const, kind: "memory" as const, title: `Note ${index}`, content: `x${index}` }],
        },
        baseline,
      })
      ids.push(refinement.id)
    }
    const history = yield* harness.history("ses_cap")
    expect(history).toHaveLength(100)
    expect(history.map((item) => item.id)).toEqual(ids.slice(1))
  }),
)

it.effect("rejects traversal session ids on every entry point and accepts normal ones", () =>
  Effect.gen(function* () {
    const harness = yield* Harness.Service
    const proposal = {
      summary: "s",
      rationale: "r",
      expectedOutcome: "e",
      scope: "local" as const,
      edits: [] as Harness.Proposal["edits"],
    }
    for (const bad of ["ses_../../etc", "ses_..%2fetc", "ses/", "session", ""]) {
      expect(Exit.isFailure(yield* Effect.exit(harness.load(bad)))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(harness.history(bad)))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(harness.digest("local", bad)))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(harness.apply({ sessionID: bad, proposal, baseline: "x" })))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(harness.rollback({ sessionID: bad, refinementID: "refine_1" })))).toBe(
        true,
      )
    }
    expect((yield* harness.load("ses_abc123")).entries.prompt).toEqual({})
    expect((yield* harness.history("ses_abc123"))).toEqual([])
  }),
)
