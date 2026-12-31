/**
 * Long-hold detection for Ctrl. Terminals only report a lone modifier when
 * the kitty keyboard protocol asks for event types and all keys as escapes,
 * so this watches raw key events: press starts a timer, release or any other
 * key cancels it, repeats do not restart it.
 */
export type CtrlHoldEvent = { name: string; eventType?: "press" | "repeat" | "release" }

export function createCtrlHold(input: {
  delay: number
  onHold: () => void
  schedule?: (run: () => void, delay: number) => ReturnType<typeof setTimeout>
  cancel?: (timer: ReturnType<typeof setTimeout>) => void
}) {
  const schedule = input.schedule ?? setTimeout
  const cancelTimer = input.cancel ?? clearTimeout
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    if (timer === undefined) return
    cancelTimer(timer)
    timer = undefined
  }
  const handle = (event: CtrlHoldEvent) => {
    if (event.name === "leftctrl" || event.name === "rightctrl") {
      if (event.eventType === "release") return cancel()
      if (event.eventType === "repeat" || timer !== undefined) return
      timer = schedule(() => {
        timer = undefined
        input.onHold()
      }, input.delay)
      return
    }
    cancel()
  }
  return { handle, cancel }
}
