import path from "node:path"

/** The argv that runs this CLI again, with `args`, from a compiled binary or a Bun source checkout. */
export function cliCommandArgs(args: readonly string[], argv = Bun.argv, execPath = process.execPath) {
  const entry = /^bun(?:-|$)/.test(path.basename(execPath)) ? argv[1] : undefined
  return entry ? [execPath, entry, ...args] : [execPath, ...args]
}
