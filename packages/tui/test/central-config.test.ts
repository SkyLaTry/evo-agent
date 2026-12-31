import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { centralConfigFile, readCentralConfig, updateCentralConfig } from "../src/config/central-config"

test("central config writes are jsonc-preserving, atomic and abort on malformed input", () => {
  const directory = mkdtempSync(join(tmpdir(), "evo-central-config-"))
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = directory
  try {
    updateCentralConfig("harnesses", { alpha: { description: "hi" } })
    expect(centralConfigFile()).toBe(join(directory, "opencode.json"))
    expect(statSync(centralConfigFile()).mode & 0o777).toBe(0o600)
    expect(readCentralConfig()).toEqual({ harnesses: { alpha: { description: "hi" } } })

    // An existing .jsonc wins, and comments on untouched keys survive an edit.
    writeFileSync(
      join(directory, "opencode.jsonc"),
      '// keep me\n{\n  "theme": "evo", // trailing\n  "harnesses": { "alpha": {} },\n}\n',
    )
    updateCentralConfig("harnesses", { "claude-code": true })
    const edited = readFileSync(join(directory, "opencode.jsonc"), "utf8")
    expect(edited).toContain("// keep me")
    expect(edited).toContain('"theme": "evo", // trailing')
    expect(readCentralConfig()).toMatchObject({ theme: "evo", harnesses: { "claude-code": true } })

    // A malformed file is never wiped: the write throws and the bytes stay.
    writeFileSync(join(directory, "opencode.jsonc"), "{ broken")
    expect(() => updateCentralConfig("harnesses", undefined)).toThrow()
    expect(readFileSync(join(directory, "opencode.jsonc"), "utf8")).toBe("{ broken")
    expect(readCentralConfig()).toBeUndefined()
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
  }
})
