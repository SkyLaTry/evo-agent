export type CommandUsage = Readonly<Record<string, number>>

const MAX_COUNT = 20

/** A capped usage count, so one heavily used command cannot drown out everything else. */
export function commandScore(name: string, usage: CommandUsage) {
  return Math.min(usage[name] ?? 0, MAX_COUNT)
}

/** Stable order: more-used commands first, everything else keeps its current (alphabetical) order. */
export function orderCommands<T extends { command?: string }>(items: readonly T[], usage: CommandUsage): T[] {
  return items.toSorted(
    (a, b) => commandScore(b.command ?? "", usage) - commandScore(a.command ?? "", usage),
  )
}
