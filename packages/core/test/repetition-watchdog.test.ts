import { expect, test } from "bun:test"
import { createRepetitionWatchdog } from "@opencode/core/session/runner/step"

test("triggers on a looping reasoning stream", () => {
  const watchdog = createRepetitionWatchdog()
  const cycle = ["OK.", "I'll run the command.", "Let me do it.", "Executing."]
  let line: string | undefined
  for (let round = 0; round < 400 && line === undefined; round++) {
    for (const text of cycle) line = watchdog.feed(`${text}\n`) ?? line
  }
  expect(line).toBeDefined()
  expect(line !== undefined && cycle.includes(line)).toBe(true)
})

test("stays quiet on varied prose", () => {
  const watchdog = createRepetitionWatchdog()
  let line: string | undefined
  for (let index = 0; index < 300; index++) {
    line = watchdog.feed(`Step ${index}: examining module ${index} and its unique callers in detail.\n`) ?? line
  }
  expect(line).toBeUndefined()
})

test("ignores punctuation-only and overlong lines", () => {
  const watchdog = createRepetitionWatchdog()
  let line: string | undefined
  for (let index = 0; index < 200; index++) {
    line = watchdog.feed("}\n") ?? line
    line = watchdog.feed(`${"x".repeat(200)}\n`) ?? line
  }
  expect(line).toBeUndefined()
})

test("stays quiet below the evidence thresholds", () => {
  const watchdog = createRepetitionWatchdog()
  let line: string | undefined
  for (let index = 0; index < 10; index++) line = watchdog.feed("OK.\n") ?? line
  expect(line).toBeUndefined()
})

test("requires the evidence to sustain before triggering", () => {
  const watchdog = createRepetitionWatchdog()
  // One big burst crosses the char/line thresholds but must not trigger yet.
  expect(watchdog.feed("OK.\n".repeat(2100))).toBeUndefined()
  // Still looping 2000 chars later: now it fires.
  expect(watchdog.feed("OK.\n".repeat(500))).toBe("OK.")
})

test("tool-call progress clears accumulated evidence", () => {
  const watchdog = createRepetitionWatchdog()
  expect(watchdog.feed("OK.\n".repeat(2100))).toBeUndefined()
  watchdog.reset()
  let line: string | undefined
  for (let index = 0; index < 100; index++) line = watchdog.feed(`Real work step ${index} proceeds.\n`) ?? line
  expect(line).toBeUndefined()
})

test("stays quiet on repetitive-but-real structured output", () => {
  const watchdog = createRepetitionWatchdog()
  let line: string | undefined
  for (let index = 0; index < 200; index++) {
    line = watchdog.feed(`expect(case${index}).toEqual(${index})\n`) ?? line
  }
  expect(line).toBeUndefined()
})

test("stays quiet when the repeated line is long structured data", () => {
  const watchdog = createRepetitionWatchdog()
  const long = `{"key":"${"x".repeat(80)}","value":0}`
  let line: string | undefined
  for (let index = 0; index < 120; index++) line = watchdog.feed(`${long}\n`) ?? line
  expect(line).toBeUndefined()
})
