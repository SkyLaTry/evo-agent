import { expect, test } from "bun:test"
import { SubagentDepth } from "@opencode/core/session/subagent-depth"

test("a session's depth overrides the configured limit within the ceiling", () => {
  expect(SubagentDepth.limit(undefined, 2)).toBe(2)
  expect(SubagentDepth.limit({ "evo.rlm.depth": 3 }, 2)).toBe(3)
  expect(SubagentDepth.limit({ "evo.rlm.depth": 0 }, 2)).toBe(0)
  expect(SubagentDepth.limit({ "evo.rlm.depth": 99 }, 2)).toBe(SubagentDepth.MAX_DEPTH)
  expect(SubagentDepth.limit({ "evo.rlm.depth": "3" }, 2)).toBe(2)
  expect(SubagentDepth.limit({ "evo.rlm.depth": -1 }, 2)).toBe(2)
  expect(SubagentDepth.limit({ "evo.rlm.depth": 2.5 }, 2)).toBe(2)
})
