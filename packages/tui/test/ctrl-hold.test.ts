import { expect, test } from "bun:test"
import { createCtrlHold } from "../src/ui/ctrl-hold"

test("ctrl hold fires once and cancels on release or another key", () => {
  let scheduled: (() => void) | undefined
  let cancelled = 0
  const holds: string[] = []
  const hold = createCtrlHold({
    delay: 5000,
    onHold: () => holds.push("held"),
    schedule: (run) => {
      scheduled = run
      return 1 as unknown as ReturnType<typeof setTimeout>
    },
    cancel: () => {
      scheduled = undefined
      cancelled++
    },
  })

  hold.handle({ name: "leftctrl", eventType: "press" })
  expect(scheduled).toBeDefined()
  // Auto-repeat keeps the same timer.
  hold.handle({ name: "leftctrl", eventType: "repeat" })
  scheduled?.()
  expect(holds).toEqual(["held"])

  hold.handle({ name: "rightctrl", eventType: "press" })
  hold.handle({ name: "rightctrl", eventType: "release" })
  expect(scheduled).toBeUndefined()
  expect(cancelled).toBe(1)

  hold.handle({ name: "leftctrl", eventType: "press" })
  hold.handle({ name: "a", eventType: "press" })
  expect(scheduled).toBeUndefined()
})
