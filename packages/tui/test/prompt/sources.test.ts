import { expect, test } from "bun:test"
import { extractSources } from "../../src/util/sources"

test("extracts deduped URLs from text and completed tool output", () => {
  expect(
    extractSources([
      { type: "text", text: "See https://example.com/a?x=1, and (https://example.com/b)." },
      { type: "tool", state: { status: "running", content: [{ type: "text", text: "https://running.example" }] } },
      {
        type: "tool",
        state: { status: "completed", content: [{ type: "text", text: "https://example.com/a?x=1 and https://tool.example" }] },
      },
      { type: "text", text: "duplicate https://tool.example" },
    ]),
  ).toEqual(["https://example.com/a?x=1", "https://example.com/b", "https://tool.example"])
})
