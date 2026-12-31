import { expect, test } from "bun:test"
import type { SessionMessageAssistant } from "@opencode/client"
import { providerUsageRows, totalCost, totalTokens } from "../src/util/provider-usage"

function assistant(input: {
  id: string
  providerID: string
  modelID: string
  input: number
  output: number
  cost: number
}): SessionMessageAssistant {
  return {
    id: input.id as SessionMessageAssistant["id"],
    time: { created: 0 },
    type: "assistant",
    agent: "build",
    model: { id: input.modelID, providerID: input.providerID as SessionMessageAssistant["model"]["providerID"] },
    content: [],
    tokens: { input: input.input, output: input.output, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: input.cost,
  }
}

test("aggregates local receipts per provider, cost first", () => {
  const messages = new Map<string, SessionMessageAssistant[]>([
    ["s1", [assistant({ id: "m1", providerID: "anthropic", modelID: "claude", input: 100, output: 50, cost: 2 })]],
    [
      "s2",
      [
        assistant({ id: "m2", providerID: "openai", modelID: "gpt", input: 10, output: 5, cost: 9 }),
        assistant({ id: "m3", providerID: "anthropic", modelID: "claude", input: 10, output: 5, cost: 1 }),
        assistant({ id: "m4", providerID: "openai", modelID: "gpt", input: 10, output: 5, cost: 0 }),
      ],
    ],
    ["s3", []],
  ])
  const rows = providerUsageRows({
    sessions: [{ id: "s1" }, { id: "s2" }, { id: "s3" }],
    messages: (id) => messages.get(id) ?? [],
  })
  expect(rows.map((row) => row.providerID)).toEqual(["openai", "anthropic"])
  expect(rows[0]).toMatchObject({ inputTokens: 20, outputTokens: 10, costUsd: 9, messages: 2, models: ["gpt"] })
  expect(rows[1]).toMatchObject({ inputTokens: 110, outputTokens: 55, costUsd: 3, messages: 2, models: ["claude"] })
  expect(totalTokens(rows)).toBe(195)
  expect(totalCost(rows)).toBe(12)
})

test("no sessions means no rows", () => {
  expect(providerUsageRows({ sessions: [], messages: () => [] })).toEqual([])
})