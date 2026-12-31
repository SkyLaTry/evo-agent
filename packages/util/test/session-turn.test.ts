import { expect, test } from "bun:test"
import { SessionTurn } from "../src/session-turn.js"

function turn(streamed: number | undefined) {
  const user = { id: "user-1", type: "user", time: { created: 0 } }
  const step = {
    id: "step-1",
    type: "assistant",
    time: { created: 0, firstToken: 200, ...(streamed === undefined ? {} : { streamed }) },
    tokens: { input: 100, output: 500, reasoning: 0, cache: { read: 0, write: 0 } },
    content: [{ type: "text", text: "hello" }],
  }
  return { messages: [user, step], step }
}

test("tokensPerSecond measures a completed step from first token to streamed", () => {
  const { messages, step } = turn(1_200)
  // 500 output tokens over the 1s decode window.
  expect(SessionTurn.tokensPerSecond(messages, step)).toBe(500)
})

test("tokensPerSecond is undefined while the step is still streaming", () => {
  const { messages, step } = turn(undefined)
  expect(SessionTurn.tokensPerSecond(messages, step)).toBeUndefined()
})

test("tokensPerSecond stays undefined for a streaming step; live rate is the rolling tracker", () => {
  const { messages, step } = turn(undefined)
  expect(SessionTurn.tokensPerSecond(messages, step)).toBeUndefined()
  const tracker = SessionTurn.createLiveRateTracker()
  tracker.note(250, 1_200)
  tracker.note(500, 2_200)
  expect(tracker.rate(2_200)).toBe(250)
})
