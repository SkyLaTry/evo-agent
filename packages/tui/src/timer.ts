import { createSignal } from "solid-js"

export type Timer = {
  id: string
  endsAt: number
  durationMs: number
  /** The instruction to run when the countdown ends; undefined rings only. */
  instruction?: string
  /** Session the command ran in, used to route the instruction when it fires. */
  sessionID?: string
}

type Fire = (timer: Timer) => void

let fire: Fire = () => {}

const [timers, setTimers] = createSignal<Timer[]>([])
const [now, setNow] = createSignal(Date.now())
let ticker: ReturnType<typeof setInterval> | undefined
/** Live timeout handles, so a running timer can be stopped or rescheduled. */
const handles = new Map<string, ReturnType<typeof setTimeout>>()

function syncTicker() {
  if (timers().length === 0) {
    if (ticker) clearInterval(ticker)
    ticker = undefined
    return
  }
  if (ticker) return
  ticker = setInterval(() => setNow(Date.now()), 500)
}

function drop(id: string) {
  const handle = handles.get(id)
  if (handle) clearTimeout(handle)
  handles.delete(id)
  setTimers((list) => list.filter((item) => item.id !== id))
  syncTicker()
}

export const timerStore = {
  timers,
  now,
  /** Wire the fire path: routing an instruction into a session, or ringing when none exists. */
  configure(input: { fire: Fire }) {
    fire = input.fire
  },
  start(durationMs: number, instruction: string | undefined, sessionID: string | undefined): Timer {
    const timer: Timer = {
      id: crypto.randomUUID(),
      endsAt: Date.now() + durationMs,
      durationMs,
      instruction,
      sessionID,
    }
    setTimers((list) => [...list, timer])
    syncTicker()
    handles.set(
      timer.id,
      setTimeout(() => {
        handles.delete(timer.id)
        setTimers((list) => list.filter((item) => item.id !== timer.id))
        syncTicker()
        fire(timer)
      }, durationMs),
    )
    return timer
  },
  /** Cancel a running timer; the fire never happens. */
  stop(id: string) {
    drop(id)
  },
  /** Replace a timer's schedule: stop the old countdown and start a fresh one. */
  reschedule(id: string, durationMs: number, instruction: string | undefined) {
    const old = timers().find((item) => item.id === id)
    drop(id)
    return this.start(durationMs, instruction, old?.sessionID)
  },
  active(): number {
    return timers().length
  },
}

/** Parse a countdown spec: `1h`, `5m`, `60s`, `1h30m`, or a bare number of seconds. `rest` is what follows. */
export function parseTimerDuration(text: string): { ms: number; rest: string } | undefined {
  let index = 0
  let total = 0
  let units = 0
  for (;;) {
    const match = /^\s*(\d+(?:\.\d+)?)(h|m|s)?/i.exec(text.slice(index))
    if (!match) break
    const value = Number(match[1])
    if (!Number.isFinite(value) || value <= 0) return undefined
    // A bare number only leads: after a unit token it starts the instruction.
    if (units > 0 && !match[2]) break
    const unit = match[2]?.toLowerCase()
    total += unit === "h" ? value * 3_600_000 : unit === "m" ? value * 60_000 : value * 1000
    index += match[0].length
    units += 1
    if (units === 1 && !match[2]) break
  }
  if (units === 0 || !Number.isFinite(total) || total <= 0) return undefined
  return { ms: total, rest: text.slice(index).trim() }
}

/** The countdown label body: hh:mm once an hour remains, mm:ss below (sidebar wraps it in `[t-:…]`). */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (value: number) => String(value).padStart(2, "0")
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}` : `${pad(minutes)}:${pad(seconds)}`
}

/** Rebuild a parseable timer spec from a duration: `1h30m`, `5m`, `60s`. */
export function formatDurationMs(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return minutes > 0 ? `${hours}h${minutes}m` : `${hours}h`
  if (minutes > 0) return seconds > 0 ? `${minutes}m${seconds}s` : `${minutes}m`
  return `${seconds}s`
}