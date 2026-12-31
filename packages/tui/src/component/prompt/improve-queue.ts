import { createSignal } from "solid-js"

/**
 * A queued "improve" refinement: created when the user picks Improve while the
 * session runs, instead of competing with the run. Entries run at a step
 * boundary or when the session goes idle — the same moments steering and
 * queued prompts reach the agent — in list order.
 */
export type ImproveEntry = {
  id: string
  sessionID: string
  /** The composer text when the improve was queued. */
  text: string
  status: "pending" | "done"
  /** The composer text right before an applied improvement; undo restores it. */
  originalText?: string
}

const [entries, setEntries] = createSignal<Record<string, ImproveEntry[]>>({})

function set(sessionID: string, update: (list: ImproveEntry[]) => ImproveEntry[]) {
  setEntries((current) => ({ ...current, [sessionID]: update(current[sessionID] ?? []) }))
}

export function improveEntries(sessionID: string | undefined): ImproveEntry[] {
  return sessionID === undefined ? [] : (entries()[sessionID] ?? [])
}

export function enqueueImprove(sessionID: string, text: string): void {
  set(sessionID, (list) => [...list, { id: `improve-${crypto.randomUUID()}`, sessionID, text, status: "pending" }])
}

export function moveImprove(sessionID: string, id: string, direction: "up" | "down"): void {
  set(sessionID, (list) => {
    const index = list.findIndex((entry) => entry.id === id)
    const target = direction === "up" ? index - 1 : index + 1
    if (index === -1 || target < 0 || target >= list.length) return list
    const next = [...list]
    const [entry] = next.splice(index, 1)
    next.splice(target, 0, entry)
    return next
  })
}

export function removeImprove(sessionID: string, id: string): void {
  set(sessionID, (list) => list.filter((entry) => entry.id !== id))
}

export function markImproveApplied(sessionID: string, id: string, originalText: string): void {
  set(sessionID, (list) => list.map((entry) => (entry.id === id ? { ...entry, status: "done", originalText } : entry)))
}