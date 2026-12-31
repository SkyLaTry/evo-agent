export type RefineScope = "local" | "global"

export type RefineRequest = {
  scope: RefineScope
  instructions: string
}

/**
 * Parse `/refine [--global] [instructions]`; session-local scope is the default.
 * The harness RPC only knows `local` and `global` scopes, so `--project` is
 * rejected (undefined) instead of being silently dropped and falling back to
 * a local refine.
 */
export function parseRefine(input: string): RefineRequest | undefined {
  const words = input.trim().split(/\s+/).filter(Boolean)
  if (words.includes("--project")) return undefined
  const global = words.some((word) => word === "--global" || word === "-g")
  const instructions = words.filter((word) => !["--global", "-g", "--local"].includes(word)).join(" ")
  return { scope: global ? "global" : "local", instructions }
}
