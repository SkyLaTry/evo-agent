import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import path from "node:path"
import { Global } from "@opencode/util/global"

/**
 * The central config file EVO TUI plugins read and write (`harnesses`).
 * Prefers an existing `opencode.jsonc`, honors
 * `OPENCODE_CONFIG_DIR` like the server, and edits in place with
 * jsonc-parser so comments and other keys survive. A malformed existing
 * file is never wiped: reads return undefined and writes throw.
 */
export function centralConfigFile(): string {
  const directory = process.env.OPENCODE_CONFIG_DIR ?? Global.Path.config
  const jsonc = path.join(directory, "opencode.jsonc")
  return existsSync(jsonc) ? jsonc : path.join(directory, "opencode.json")
}

export function readCentralConfig(): Record<string, unknown> | undefined {
  try {
    const errors: ParseError[] = []
    const parsed = parse(readFileSync(centralConfigFile(), "utf8"), errors, { allowTrailingComma: true })
    if (errors.length) return undefined
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
    return parsed as Record<string, unknown>
  } catch {
    return undefined
  }
}

export function updateCentralConfig(key: string, value: unknown) {
  const file = centralConfigFile()
  let text = ""
  try {
    text = readFileSync(file, "utf8")
  } catch {
    text = ""
  }
  if (text.trim()) {
    const errors: ParseError[] = []
    parse(text, errors, { allowTrailingComma: true })
    if (errors.length) throw new Error(`Refusing to edit malformed central config ${file}`)
  }
  const next = applyEdits(
    text,
    modify(text, [key], value, { formattingOptions: { tabSize: 2, insertSpaces: true } }),
  )
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}`
  writeFileSync(temp, next.endsWith("\n") ? next : `${next}\n`, { mode: 0o600 })
  renameSync(temp, file)
}
