import { expect, test } from "bun:test"
import { formatCountdown, parseTimerDuration, timerStore } from "../src/timer"

test("parses countdown specs: units, compound units, bare seconds, and junk", () => {
  expect(parseTimerDuration("5m")).toEqual({ ms: 300_000, rest: "" })
  expect(parseTimerDuration("60s")).toEqual({ ms: 60_000, rest: "" })
  expect(parseTimerDuration("1h")).toEqual({ ms: 3_600_000, rest: "" })
  expect(parseTimerDuration("1h30m")).toEqual({ ms: 5_400_000, rest: "" })
  expect(parseTimerDuration("90")).toEqual({ ms: 90_000, rest: "" })
  expect(parseTimerDuration(" 5m stretch later")).toEqual({ ms: 300_000, rest: "stretch later" })
  // A bare number only leads: after a unit token it starts the instruction.
  expect(parseTimerDuration("5m 30")).toEqual({ ms: 300_000, rest: "30" })
  for (const junk of ["", "abc", "0m", "-5s", "m"]) expect(parseTimerDuration(junk)).toBeUndefined()
})

test("formats the countdown label: hh:mm above an hour, mm:ss below", () => {
  expect(formatCountdown(3_661_000)).toBe("01:01")
  expect(formatCountdown(90_000)).toBe("01:30")
  expect(formatCountdown(59_999)).toBe("00:59")
  expect(formatCountdown(0)).toBe("00:00")
})

test("a fired timer leaves the rail empty and rings once", async () => {
  const fired: (string | undefined)[] = []
  timerStore.configure({
    fire: (timer) => fired.push(timer.instruction),
  })
  timerStore.start(60, undefined, undefined)
  expect(timerStore.timers().length).toBe(1)
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(timerStore.timers().length).toBe(0)
  expect(fired).toEqual([undefined])
})