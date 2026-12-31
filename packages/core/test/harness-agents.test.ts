import { expect, test } from "bun:test"
import { startBridge } from "../src/plugin/harness-agents/bridge"
import { parseOptIn } from "../src/plugin/harness-agents/index"

test("parseOptIn accepts legacy booleans and the struct form, rejecting junk", () => {
  expect(parseOptIn(true)).toEqual({ enabled: true })
  expect(parseOptIn(false)).toEqual({ enabled: false })
  expect(parseOptIn({ enabled: true, name: " Hermes ", prompt: " Be concise. " })).toEqual({
    enabled: true,
    name: "Hermes",
    prompt: "Be concise.",
  })
  expect(parseOptIn({ enabled: false })).toEqual({ enabled: false })
  expect(parseOptIn({ enabled: true, name: "  " })).toEqual({ enabled: true })
  expect(parseOptIn({ name: "Hermes" })).toBeUndefined()
  expect(parseOptIn("yes")).toBeUndefined()
  expect(parseOptIn(undefined)).toBeUndefined()
})

test("the bridge runs one invocation per harness at a time", async () => {
  const bridge = startBridge({
    token: "test-token",
    timeoutMs: 10_000,
    resolve: () => ({ argv: ["sleep", "1"], prompt: "argv", output: "text" }),
  })
  try {
    const url = `${bridge.baseURL("demo")}/chat/completions`
    const headers = { authorization: `Bearer ${bridge.token}`, "content-type": "application/json" }
    const body = JSON.stringify({ messages: [{ role: "user", content: "hi" }] })
    const first = fetch(url, { method: "POST", headers, body })
    // The second run of the same harness is refused while the first is in flight.
    const second = await fetch(url, { method: "POST", headers, body })
    expect(second.status).toBe(409)
    const firstResponse = await first
    expect(firstResponse.status).toBe(200)
    // Once the first finishes, the harness is available again.
    const third = await fetch(url, { method: "POST", headers, body })
    expect(third.status).toBe(200)
  } finally {
    bridge.stop()
  }
})
