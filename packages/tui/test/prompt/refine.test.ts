import { expect, test } from "bun:test"
import { parseRefine } from "../../src/prompt/refine"

test("parses refine scope and instructions", () => {
  expect(parseRefine("")).toEqual({ scope: "local", instructions: "" })
  expect(parseRefine("keep the test command")).toEqual({
    scope: "local",
    instructions: "keep the test command",
  })
  expect(parseRefine("--global prefer tabs")).toEqual({ scope: "global", instructions: "prefer tabs" })
  expect(parseRefine("--local keep it")).toEqual({ scope: "local", instructions: "keep it" })
  // The harness RPC has no project scope, so --project is rejected rather
  // than silently dropped into a local refine.
  expect(parseRefine("--project mixed")).toBeUndefined()
  expect(parseRefine("-g --project mixed")).toBeUndefined()
})
