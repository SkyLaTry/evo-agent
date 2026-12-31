export const STALL_AFTER_MS = 3_000
export type StallLevel = "idle" | "active" | "stalled"

/** Whether a running turn has gone quiet long enough to read as stalled. */
export function stallLevel(input: { running: boolean; idleMs: number }): StallLevel {
  if (!input.running) return "idle"
  return input.idleMs >= STALL_AFTER_MS ? "stalled" : "active"
}
