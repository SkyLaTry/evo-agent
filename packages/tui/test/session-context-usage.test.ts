import { expect, test } from "bun:test"
import type { ModelInfo, SessionMessageInfo } from "@opencode/client"
import { contextUsage, liveContextUsage } from "../src/util/session"

const messages = [
  {
    id: "a1",
    type: "assistant",
    model: { providerID: "p1", id: "small-window" },
    tokens: { input: 500_000, output: 1_000, reasoning: 0, cache: { read: 99_000, write: 0 } },
  },
] as unknown as SessionMessageInfo[]

const models = [
  { providerID: "p1", id: "small-window", limit: { context: 524_288 } },
  { providerID: "p1", id: "big-window", limit: { context: 786_432 } },
] as unknown as ModelInfo[]

test("contextUsage percent follows the last step's model by default", () => {
  const usage = contextUsage(messages, models)
  expect(usage?.tokens).toBe(600_000)
  // 600k against the producing model's 512k window.
  expect(usage?.percent).toBe(114)
})

test("contextUsage percent follows the currently selected model when given", () => {
  const usage = contextUsage(messages, models, undefined, { providerID: "p1", id: "big-window" })
  expect(usage?.tokens).toBe(600_000)
  // Same tokens against the switched-to 768k window: the readout moves at once.
  expect(usage?.percent).toBe(76)
})

test("contextUsage falls back to the producing model when current is unknown", () => {
  const usage = contextUsage(messages, models, undefined, { providerID: "p1", id: "gone" })
  expect(usage?.percent).toBe(114)
})

test("contextUsage exposes the raw window behind the percent", () => {
  expect(contextUsage(messages, models)?.contextWindow).toBe(524_288)
  expect(contextUsage(messages, models, undefined, { providerID: "p1", id: "big-window" })?.contextWindow).toBe(786_432)
})

test("liveContextUsage adds the in-flight step's estimated output to the settled total", () => {
  const settled = {
    id: "a1",
    type: "assistant",
    model: { providerID: "p1", id: "small-window" },
    tokens: { input: 500_000, output: 1_000, reasoning: 0, cache: { read: 99_000, write: 0 } },
    time: { created: 1_000, firstToken: 1_100, streamed: 2_000, completed: 2_100 },
  }
  const inFlight = {
    id: "a2",
    type: "assistant",
    model: { providerID: "p1", id: "small-window" },
    content: [{ type: "text", text: "x".repeat(400) }],
    time: { created: 3_000, firstToken: 3_100 },
  }
  const all = [settled, inFlight] as unknown as SessionMessageInfo[]

  // 100 estimated in-flight tokens (400 chars at 4/token) on top of 600,000.
  const usage = liveContextUsage(all, models)
  expect(usage?.tokens).toBe(600_100)
  expect(usage?.contextWindow).toBe(524_288)
})

test("liveContextUsage leaves settled usage alone when the last step has streamed", () => {
  const streamed = {
    id: "a1",
    type: "assistant",
    model: { providerID: "p1", id: "small-window" },
    tokens: { input: 500_000, output: 1_000, reasoning: 0, cache: { read: 99_000, write: 0 } },
    time: { created: 1_000, firstToken: 1_100, streamed: 2_000, completed: 2_100 },
  }
  expect(liveContextUsage([streamed] as unknown as SessionMessageInfo[], models)?.tokens).toBe(600_000)
})
