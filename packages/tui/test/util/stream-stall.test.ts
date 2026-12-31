import { expect, test } from "bun:test"
import { stallLevel } from "../../src/util/stream-stall"

test("a running turn stalls after three quiet seconds", () => {
  expect(stallLevel({ running: false, idleMs: 60_000 })).toBe("idle")
  expect(stallLevel({ running: true, idleMs: 0 })).toBe("active")
  expect(stallLevel({ running: true, idleMs: 2_999 })).toBe("active")
  expect(stallLevel({ running: true, idleMs: 3_000 })).toBe("stalled")
})
